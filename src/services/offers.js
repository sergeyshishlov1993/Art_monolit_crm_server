const { randomBytes } = require("crypto");
const { Op } = require("sequelize");
const { models, sequelize } = require("../models");
const { fileUrl } = require("../s3Config");
const { deleteFileFromS3 } = require("./photoService");
const { removeMockup } = require("./mockups");
const { siteAccessories } = require("./visualize");
const { variantOf } = require("../utils/variants");
const { orderTotals, round2 } = require("../utils/orderTotals");

// Картинки предложения загружает конструктор (mockup-drafts/upload-url).
const IMAGE_KEY = /^mockups\/[0-9a-f-]{36}\.(png|jpe?g|webp)$/;
const MAX_IMAGES = 30; // на все варианты просчёта
const MAX_ACCESSORIES = 20;
const CITIES = ["cherkasy", "zaporizhzhia"]; // баннер предложения; коды как в заявках сайта
const cityOf = (city) => (CITIES.includes(city) ? city : null);
const isKeys = (keys) => Array.isArray(keys) && keys.length <= MAX_IMAGES && keys.every((key) => typeof key === "string" && IMAGE_KEY.test(key));
const isIds = (ids) => Array.isArray(ids) && ids.length <= 100 && ids.every((id) => typeof id === "string" && id.length <= 64);
const accessoriesOf = (list) => siteAccessories(list, MAX_ACCESSORIES); // null — не с сайта
const removeFiles = (keys) => Promise.all(keys.map(deleteFileFromS3));

// Варианты просчёта по порядку: строки таблицы для клиента и итог каждого; незаполненные «Выбрать» не показываем.
async function offerVariants(preOrder) {
  const load = (Model) => Model.findAll({ where: { parentId: preOrder.id }, order: [["createdAt", "ASC"]] })
    .then((rows) => rows.map((r) => r.toJSON()).filter((r) => r.name && r.name !== "Выбрать"));
  const [materials, works, services] = await Promise.all([models.PreOrderMaterials, models.PreOrderWorks, models.PreOrderServices].map(load));
  return (preOrder.variants ?? [1]).map((variant) => {
    const own = (rows) => rows.filter((r) => r.variant === variant);
    const priced = own(materials).map((m) => ({ ...m, quantity: m.quantity ?? 1 }));
    return {
      variant,
      materials: priced.map(({ name, price, quantity }) => ({ name, price: Number(price), quantity, sum: round2(Number(price) * quantity) })),
      works: own(works).map(({ name, price, parentTitle }) => ({ name: [parentTitle, name].filter(Boolean).join(": "), sum: Number(price) })),
      services: own(services).map(({ name, price }) => ({ name, sum: Number(price) })),
      total: orderTotals({}, priced, own(services), own(works)).totalPrice,
    };
  });
}

// Варианты отправленного предложения; отправленные до появления вариантов хранят один — полями самого снимка.
const sentVariants = ({ mockups, photos, materials, works, services, total, variants }) =>
  variants ?? [{ variant: 1, mockups, photos, materials, works, services, total }];

async function offerState(preOrder) {
  const [offer, variants] = await Promise.all([models.Offer.findOne({ where: { preOrderId: preOrder.id } }), offerVariants(preOrder)]);
  const sent = offer?.data && sentVariants(offer.data);
  return {
    token: offer?.token ?? null,
    photos: (offer?.photos ?? []).map((key) => ({ key, url: fileUrl(key), variant: variantOf(offer.photoVariants?.[key]) })),
    accessories: offer?.accessories ?? [],
    city: offer?.data?.city ?? cityOf(preOrder.siteLeadAttribution?.city), // null — менеджер ещё не выбрал
    product: preOrder.siteLeadAttribution?.product ?? null,
    variants: variants.map(({ variant, total }) => ({ variant, total })), // суммы просчёта сейчас
    publishedVariants: sent?.map(({ variant, total }) => ({ variant, total })) ?? null, // суммы, которые видит клиент
    total: variants[0].total, // для вкладок со старой версией CRM
    publishedTotal: offer?.data?.total ?? null,
    // что сейчас видит клиент: форма сравнивает с отмеченным
    published: offer?.data ? { product: !!offer.data.product, mockups: offer.data.mockups.length, photos: offer.data.photos, accessories: offer.data.accessories ?? [], hidden: offer.data.hidden ?? [], city: offer.data.city ?? null } : null,
    publishedAt: offer?.publishedAt ?? null,
    openedAt: offer?.openedAt ?? null,
  };
}

// Строку предложения блокируем: два добавления фото подряд не затирают друг друга.
const withOffer = async (preOrderId, job) => {
  await models.Offer.bulkCreate([{ preOrderId, photos: [] }], { ignoreDuplicates: true }); // INSERT IGNORE: два первых фото разом — одна строка
  return sequelize.transaction(async (transaction) => {
    const offer = await models.Offer.findOne({ where: { preOrderId }, transaction, lock: transaction.LOCK.UPDATE });
    return job(offer, transaction);
  });
};

// Аксессуары с ИИ-фото попадают и в предложение.
const addPhoto = (preOrderId, key, accessories, variant) => withOffer(preOrderId, async (offer, transaction) => {
  if (offer.photos.length >= MAX_IMAGES) return false;
  const chosen = offer.accessories ?? [];
  const added = accessories.filter((a) => !chosen.some((c) => c.url === a.url));
  await offer.update({ photos: [...new Set([...offer.photos, key])], photoVariants: { ...offer.photoVariants, [key]: variant }, accessories: [...chosen, ...added].slice(0, MAX_ACCESSORIES) }, { transaction });
  return true;
});

// Фото из уже отправленного предложения остаётся у клиента до «Обновить» — файл удалит публикация.
async function removePhoto(preOrderId, key) {
  const orphan = await withOffer(preOrderId, async (offer, transaction) => {
    if (!offer.photos.includes(key)) return false;
    await offer.update({ photos: offer.photos.filter((k) => k !== key) }, { transaction });
    return !offer.data?.photos.includes(key);
  });
  if (orphan) await removeFiles([key]);
}

// Вариант убрали из просчёта: его макеты и ИИ-фото удаляем.
// Макеты варианта, вошедшего в заказ, не трогаем: по ним работает дизайнер.
async function keepVariants({ id, variants }) {
  if (!variants) return;
  const orders = await models.Orders.findAll({ where: { preOrderId: id }, attributes: ["variants"] });
  const ordered = (n) => orders.some((o) => !o.variants || o.variants.includes(n));
  const drafts = await models.MockupDrafts.findAll({ where: { preOrderId: id, variant: { [Op.notIn]: variants } } });
  for (const draft of drafts) if (!ordered(draft.variant)) await removeMockup(draft);
  const offer = await models.Offer.findOne({ where: { preOrderId: id } });
  for (const key of offer?.photos ?? []) {
    if (!variants.includes(variantOf(offer.photoVariants?.[key]))) await removePhoto(id, key);
  }
}

// Отправить или обновить: ссылка остаётся прежней, содержимое — текущий сохранённый просчёт.
// hidden — id картинок со снятой галочкой: форма при открытии снимет их снова, клиенту не отдаём.
// mockupVariants — { ключ картинки: номер варианта }. Пустой вариант (ни строк, ни картинок) клиенту не показываем.
// accessories и city не прислали (вкладка со старой версией CRM) — остаются выбранные раньше.
async function publish(preOrder, { product, mockups, mockupVariants, photos, accessories: chosen, hidden, city }) {
  const rows = await offerVariants(preOrder);
  const old = await withOffer(preOrder.id, async (offer, transaction) => {
    const previous = offer.data;
    const accessories = chosen ?? offer.accessories ?? [];
    const shown = offer.photos.filter((key) => photos.includes(key));
    const all = rows.map((v) => ({
      ...v,
      mockups: mockups.filter((key) => variantOf(mockupVariants?.[key]) === v.variant),
      photos: shown.filter((key) => variantOf(offer.photoVariants?.[key]) === v.variant),
    }));
    const filled = all.filter((v) => [v.materials, v.works, v.services, v.mockups, v.photos].some((list) => list.length));
    const variants = filled.length ? filled : all.slice(0, 1);
    const siteProduct = preOrder.siteLeadAttribution?.product;
    await offer.update({
      token: offer.token ?? randomBytes(16).toString("hex"),
      publishedAt: new Date(),
      accessories,
      data: { name: preOrder.name, product: product && siteProduct ? { name: siteProduct.name, imageUrl: siteProduct.imageUrl } : null, mockups, photos: shown, accessories, hidden, city: cityOf(city) ?? previous?.city ?? null, total: rows[0].total, variants },
    }, { transaction });
    return previous && [...previous.mockups, ...previous.photos].filter((key) => ![...mockups, ...offer.photos].includes(key));
  });
  if (old) await removeFiles(old);
}

async function removeOffer(preOrderId) {
  const offer = await models.Offer.findOne({ where: { preOrderId } });
  if (!offer) return;
  await offer.destroy();
  await removeFiles([...new Set([...offer.photos, ...(offer.data?.mockups ?? []), ...(offer.data?.photos ?? [])])]);
}

module.exports = { isKeys, isIds, accessoriesOf, offerState, addPhoto, removePhoto, publish, keepVariants, sentVariants, removeOffer };
