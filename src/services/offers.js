const { randomBytes } = require("crypto");
const { models, sequelize } = require("../models");
const { fileUrl } = require("../s3Config");
const { deleteFileFromS3 } = require("./photoService");
const { siteAccessories } = require("./visualize");
const { orderTotals, round2 } = require("../utils/orderTotals");

// Картинки предложения загружает конструктор (mockup-drafts/upload-url).
const IMAGE_KEY = /^mockups\/[0-9a-f-]{36}\.(png|jpe?g|webp)$/;
const MAX_IMAGES = 10;
const MAX_ACCESSORIES = 20;
const isKeys = (keys) => Array.isArray(keys) && keys.length <= MAX_IMAGES && keys.every((key) => typeof key === "string" && IMAGE_KEY.test(key));
const isIds = (ids) => Array.isArray(ids) && ids.length <= 100 && ids.every((id) => typeof id === "string" && id.length <= 64);
const accessoriesOf = (list) => siteAccessories(list, MAX_ACCESSORIES); // null — не с сайта
const removeFiles = (keys) => Promise.all(keys.map(deleteFileFromS3));

// Строки таблицы для клиента; незаполненные «Выбрать» не показываем.
async function offerRows(preOrderId) {
  const load = (Model) => Model.findAll({ where: { parentId: preOrderId }, order: [["createdAt", "ASC"]] })
    .then((rows) => rows.map((r) => r.toJSON()).filter((r) => r.name && r.name !== "Выбрать"));
  const [materials, works, services] = await Promise.all([models.PreOrderMaterials, models.PreOrderWorks, models.PreOrderServices].map(load));
  const priced = materials.map((m) => ({ ...m, quantity: m.quantity ?? 1 }));
  return {
    materials: priced.map(({ name, price, quantity }) => ({ name, price: Number(price), quantity, sum: round2(Number(price) * quantity) })),
    works: works.map(({ name, price, parentTitle }) => ({ name: [parentTitle, name].filter(Boolean).join(": "), sum: Number(price) })),
    services: services.map(({ name, price }) => ({ name, sum: Number(price) })),
    total: orderTotals({}, priced, services, works).totalPrice,
  };
}

async function offerState(preOrder) {
  const [offer, rows] = await Promise.all([models.Offer.findOne({ where: { preOrderId: preOrder.id } }), offerRows(preOrder.id)]);
  return {
    token: offer?.token ?? null,
    photos: (offer?.photos ?? []).map((key) => ({ key, url: fileUrl(key) })),
    accessories: offer?.accessories ?? [],
    product: preOrder.siteLeadAttribution?.product ?? null,
    total: rows.total, // сумма просчёта сейчас
    publishedTotal: offer?.data?.total ?? null, // сумма, которую видит клиент
    // что сейчас видит клиент: форма сравнивает с отмеченным
    published: offer?.data ? { product: !!offer.data.product, mockups: offer.data.mockups.length, photos: offer.data.photos, accessories: offer.data.accessories ?? [], hidden: offer.data.hidden ?? [] } : null,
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
const addPhoto = (preOrderId, key, accessories) => withOffer(preOrderId, async (offer, transaction) => {
  if (offer.photos.length >= MAX_IMAGES) return false;
  const chosen = offer.accessories ?? [];
  const added = accessories.filter((a) => !chosen.some((c) => c.url === a.url));
  await offer.update({ photos: [...new Set([...offer.photos, key])], accessories: [...chosen, ...added].slice(0, MAX_ACCESSORIES) }, { transaction });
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

// Отправить или обновить: ссылка остаётся прежней, содержимое — текущий сохранённый просчёт.
// hidden — id картинок со снятой галочкой: форма при открытии снимет их снова, клиенту не отдаём.
// accessories не прислали (вкладка со старой версией CRM) — остаются выбранные раньше.
async function publish(preOrder, { product, mockups, photos, accessories: chosen, hidden }) {
  const rows = await offerRows(preOrder.id);
  const old = await withOffer(preOrder.id, async (offer, transaction) => {
    const previous = offer.data;
    const accessories = chosen ?? offer.accessories ?? [];
    const shown = offer.photos.filter((key) => photos.includes(key));
    const siteProduct = preOrder.siteLeadAttribution?.product;
    await offer.update({
      token: offer.token ?? randomBytes(16).toString("hex"),
      publishedAt: new Date(),
      accessories,
      data: { name: preOrder.name, product: product && siteProduct ? { name: siteProduct.name, imageUrl: siteProduct.imageUrl } : null, mockups, photos: shown, accessories, hidden, ...rows },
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

module.exports = { isKeys, isIds, accessoriesOf, offerState, addPhoto, removePhoto, publish, removeOffer };
