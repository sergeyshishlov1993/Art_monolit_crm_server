const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { PreOrders, PreOrderMaterials, PreOrderServices, PreOrderWorks } =
  models;
const { Op } = require("sequelize");
const { kyivDayRange } = require("../utils/kyivDate");
const { searchWhere } = require("../utils/search");
const { wrap, storeOf, can } = require("../middleware/auth");
const { rejectReasons } = require("../services/settings");
const { siteApi } = require("../services/siteApi");
const offers = require("../services/offers");
const { fileUrl } = require("../s3Config");
const { variantOf, variantList, variantNames } = require("../utils/variants");
// Своим запросом каждая: при общем JOIN строки таблиц перемножаются
const PARTS = [PreOrderMaterials, PreOrderWorks, PreOrderServices].map((model) => ({ model, separate: true }));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function siteLead(id) {
  const base = (process.env.SITE_API_URL || "https://art-monolit.com.ua/api").replace(/\/$/, "");
  if (!process.env.CRM_INTEGRATION_TOKEN) throw Object.assign(new Error("Не настроен токен CRM-интеграции"), { status: 503 });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${base}/leads/crm/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${process.env.CRM_INTEGRATION_TOKEN || ""}` },
      signal: controller.signal,
    });
    if (!response.ok) throw Object.assign(new Error("Не удалось получить заявку с сайта"), { status: response.status === 404 ? 404 : 502 });
    const raw = await response.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || typeof raw.name !== "string" || typeof raw.phone !== "string") {
      throw Object.assign(new Error("Сайт вернул некорректную заявку"), { status: 502 });
    }
    const productUrl = raw.productUrl == null || raw.productUrl === "" ? "" : raw.productUrl;
    if (typeof productUrl !== "string") throw Object.assign(new Error("Сайт вернул некорректную ссылку на товар"), { status: 502 });
    if (productUrl) {
      try { if (!["http:", "https:"].includes(new URL(productUrl).protocol)) throw new Error(); }
      catch { throw Object.assign(new Error("Сайт вернул некорректную ссылку на товар"), { status: 502 }); }
    }
    for (const key of ["comment", "productTitle", "productId", "productImageUrl"]) if (raw[key] != null && typeof raw[key] !== "string") {
      throw Object.assign(new Error("Сайт вернул некорректную заявку"), { status: 502 });
    }
    const attribution = {};
    for (const key of ["utmSource", "utmMedium", "utmCampaign", "utmContent", "entryPath"]) {
      if (raw[key] != null && typeof raw[key] !== "string") throw Object.assign(new Error("Сайт вернул некорректную атрибуцию"), { status: 502 });
      attribution[key] = raw[key] ?? null;
    }
    if (raw.city != null && typeof raw.city !== "string") throw Object.assign(new Error("Сайт вернул некорректную атрибуцию"), { status: 502 });
    const [firstName = "", ...rest] = raw.name.trim().split(/\s+/);
    const city = raw.city ?? null;
    // Товар с картинкой — его сразу открываем в конструкторе макета.
    const product = raw.productId && raw.productImageUrl?.startsWith("https://")
      ? { id: raw.productId, name: raw.productTitle ?? "", imageUrl: raw.productImageUrl }
      : null;
    const status = typeof raw.status === "string" ? raw.status : null;
    return { firstName, lastName: rest.join(" "), phone: raw.phone, comment: raw.comment ?? "", productTitle: raw.productTitle ?? "", productUrl, city, ...attribution, product, status };
  } catch (error) {
    if (error.name === "AbortError") throw Object.assign(new Error("Сайт не ответил вовремя"), { status: 504 });
    if (!error.status) throw Object.assign(new Error("Не удалось связаться с сайтом"), { status: 502 });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Памятник просчёта: с сайта или загруженный в CRM. null — не выбран, undefined — прислали не то.
const productOf = (p) => {
  if (p == null) return null;
  const { id, name, imageUrl } = p;
  if (![id, name, imageUrl].every((v) => typeof v === "string" && v.length <= 500)) return undefined;
  return id && (imageUrl.startsWith("https://") || imageUrl.startsWith(fileUrl("mockups/resources/"))) ? { id, name, imageUrl } : undefined;
};
const badProduct = (res) => res.status(400).json({ message: "Неверный памятник" });

// Пользователь с магазином работает только с просчётами своего магазина; чужой — как несуществующий.
const scoped = (req) => storeOf(req.currentUser);
const inStore = (req, record) => record && (!scoped(req) || record.storeAddress === scoped(req));
const notFound = (res) => res.status(404).json({ message: "Просчёт не найден" });

async function handlePreOrderItems(items, parentId, transaction, Model) {
  if (!items?.length) return;
  for (const { quantity, variant, ...rest } of items) {
    await Model.create({ ...rest, quantity: quantity ?? 1, variant: variantOf(variant), parentId }, { transaction });
  }
}

router.get("/", wrap(async (req, res) => {
  const {
    status,
    startDate,
    endDate,
    search,
    storeAddress,
    page = 1,
    per_page = 10,
  } = req.query;

  const where = {};
  const limit = parseInt(per_page) || 10;
  const currentPage = Math.max(1, parseInt(page) || 1);
  const offset = (currentPage - 1) * limit;

  if (startDate && endDate) {
    where.createdAt = { [Op.between]: kyivDayRange(startDate, endDate) };
  } else if (startDate || endDate) {
    return res.status(400).json({ message: "Необходимо указать обе даты" });
  }

  if (status) {
    if (!["isDraft", "isPublic"].includes(status)) return res.status(400).json({ message: "Неизвестный статус" });
    where[status] = true;
  }

  if (search) {
    where[Op.or] = [
      ...(/^\d+$/.test(search) ? [{ number: Number(search) }] : []),
      ...searchWhere(PreOrders, search, ["phone", "first_name", "second_name"]),
    ];
  }

  if (scoped(req)) {
    where.storeAddress = scoped(req);
  } else if (storeAddress) {
    where.storeAddress = { [Op.like]: `%${storeAddress}%` };
  }

  const totalOrders = await PreOrders.count({ where });

  if (totalOrders === 0) {
    return res.status(200).json({
      message: "Успешно (Заказы)",
      orders: [],
      totalOrders: 0,
      currentPage,
      perPage: limit,
      totalPages: 1,
    });
  }

  const orders = await PreOrders.findAll({
    where,
    include: PARTS,
    order: [["createdAt", "DESC"]],
    limit,
    offset,
  });

  res.status(200).json({
    message: "Успешно (Заказы)",
    orders,
    totalOrders,
    currentPage,
    perPage: limit,
    totalPages: Math.ceil(totalOrders / limit),
  });
}));

// Список причин для кнопки «Отказ» (правится владельцем в «Настройках»).
router.get("/reject-reasons", (req, res) => res.json({ reasons: rejectReasons() }));

router.get("/site-lead/:id", can("calculation"), wrap(async (req, res) => {
  const { id } = req.params;
  if (!UUID.test(id)) return res.status(400).json({ message: "Неверный ID заявки" });
  const saved = await PreOrders.findOne({ where: { siteLeadId: id } });
  if (saved) {
    if (!inStore(req, saved)) return notFound(res);
    return res.json({ preOrderId: saved.id, lead: null });
  }
  try {
    return res.json({ preOrderId: null, lead: await siteLead(id) });
  } catch (error) {
    return res.status(error.status || 502).json({ message: error.message || "Не удалось получить заявку с сайта" });
  }
}));

// «Отказ» по просчёту: причина + комментарий; пустая причина снимает отказ. Переведённый в заказ — не отказ.
router.put("/reject/:id", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!inStore(req, preOrder)) return notFound(res);
  if (await models.Orders.count({ where: { preOrderId: preOrder.id } })) {
    return res.status(409).json({ message: "Просчёт уже стал заказом" });
  }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 100);
  const comment = String(req.body?.comment ?? "").trim().slice(0, 500);
  await preOrder.update(reason
    ? { rejectedAt: preOrder.rejectedAt ?? new Date(), rejectReason: reason, rejectComment: comment || null }
    : { rejectedAt: null, rejectReason: null, rejectComment: null });
  res.json({ rejectedAt: preOrder.rejectedAt, rejectReason: preOrder.rejectReason, rejectComment: preOrder.rejectComment });
}));

// «Перезвонить»: дата напоминания в колокольчик тому, кто поставил; null — убрать.
router.put("/callback/:id", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!inStore(req, preOrder)) return notFound(res);
  const at = req.body?.at ? new Date(req.body.at) : null;
  if (at && Number.isNaN(at.getTime())) return res.status(400).json({ message: "Неверная дата" });
  await preOrder.update({ callbackAt: at, callbackNotifiedAt: null, callbackUserId: at ? req.currentUser.id : null });
  res.json({ callbackAt: preOrder.callbackAt });
}));

// Предложение клиенту: ИИ-фото добавляет менеджер, отправка фиксирует сохранённый просчёт.
router.get("/:id/offer", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!inStore(req, preOrder)) return notFound(res);
  res.json(await offers.offerState(preOrder));
}));

router.put("/:id/offer", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!inStore(req, preOrder)) return notFound(res);
  const { product, mockups = [], mockupVariants, photos = [], hidden = [] } = req.body ?? {};
  const accessories = offers.accessoriesOf(req.body?.accessories);
  if (!offers.isKeys(mockups) || !offers.isKeys(photos) || !offers.isIds(hidden)) return res.status(400).json({ message: "Неверные картинки предложения" });
  if (!accessories) return res.status(400).json({ message: "Аксессуары — только из каталога сайта" });
  await offers.publish(preOrder, { product: !!product, mockups, mockupVariants, photos, accessories: req.body?.accessories && accessories, hidden });
  res.json(await offers.offerState(preOrder));
}));

router.post("/:id/offer/photos", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!inStore(req, preOrder)) return notFound(res);
  if (!offers.isKeys([req.body?.key])) return res.status(400).json({ message: "Неверная картинка" });
  const accessories = offers.accessoriesOf(req.body.accessories);
  if (!accessories) return res.status(400).json({ message: "Аксессуары — только из каталога сайта" });
  if (!(await offers.addPhoto(preOrder.id, req.body.key, accessories, variantOf(req.body.variant)))) return res.status(409).json({ message: "В предложении уже 30 фото: удалите лишние" });
  res.json(await offers.offerState(preOrder));
}));

router.delete("/:id/offer/photos", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!inStore(req, preOrder)) return notFound(res);
  await offers.removePhoto(preOrder.id, String(req.query.key ?? ""));
  res.json(await offers.offerState(preOrder));
}));

router.get("/:id", wrap(async (req, res) => {
  const { id } = req.params;
  const order = await PreOrders.findOne({
    where: { id },
    include: PARTS,
  });
  if (!inStore(req, order)) return notFound(res);
  res.status(200).json({ message: `Успешно (Просчет, ${id})`, order });
}));

router.post("/create-preorder", wrap(async (req, res) => {
  const { preOrderMaterials, preOrderServices, preOrderWorks } = req.body;
  // Отказ ставится только кнопкой «Отказ».
  const { rejectedAt, rejectReason, rejectComment, callbackAt, callbackNotifiedAt, callbackUserId, siteLeadId, siteLeadAttribution, product: chosen, ...data } = req.body.preOrderData ?? {};
  // Старая вкладка памятник не присылает — остаётся тот, что в заявке.
  const own = chosen === undefined ? undefined : productOf(chosen);
  if (chosen !== undefined && own === undefined) return badProduct(res);
  if (siteLeadId != null && (typeof siteLeadId !== "string" || !UUID.test(siteLeadId))) return res.status(400).json({ message: "Неверный ID заявки" });
  let verifiedLead;
  if (siteLeadId) {
    const saved = await PreOrders.findOne({ where: { siteLeadId } });
    if (saved) return inStore(req, saved) ? res.json({ message: "Успішно створено передзамовлення", preOrder: saved }) : notFound(res);
    try { verifiedLead = await siteLead(siteLeadId); }
    catch (error) { return res.status(error.status || 502).json({ message: error.message || "Не удалось проверить заявку с сайта" }); }
  }
  const { city, utmSource, utmMedium, utmCampaign, utmContent, entryPath } = verifiedLead ?? {};
  const product = own === undefined ? verifiedLead?.product : own;
  const preOrderData = { ...data, ...(siteLeadId && { siteLeadId, siteLeadAttribution: { city, utmSource, utmMedium, utmCampaign, utmContent, entryPath, product } }), ...(!siteLeadId && product && { siteLeadAttribution: { product } }), managerId: req.currentUser.id, ...(scoped(req) && { storeAddress: scoped(req) }) };

  let preOrder;
  try {
    preOrder = await sequelize.transaction(async (transaction) => {
      const { number, ...fields } = preOrderData; // номер ставит БД
      fields.variants = variantList(fields.variants);
      fields.variantNames = variantNames(fields.variantNames, fields.variants);
      const created = await PreOrders.create(fields, { transaction });
      await created.reload({ transaction });
      await handlePreOrderItems(preOrderMaterials, created.id, transaction, PreOrderMaterials);
      await handlePreOrderItems(preOrderServices, created.id, transaction, PreOrderServices);
      await handlePreOrderItems(preOrderWorks, created.id, transaction, PreOrderWorks);
      return created;
    });
  } catch (error) {
    if (siteLeadId && error.name === "SequelizeUniqueConstraintError") {
      const saved = await PreOrders.findOne({ where: { siteLeadId } });
      if (saved && inStore(req, saved)) return res.json({ message: "Успішно створено передзамовлення", preOrder: saved });
      if (saved) return notFound(res);
    }
    throw error;
  }

  // Заявку с сайта, по которой сделали просчёт, переводим в «Прорахунок». Сбой сайта просчёт не отменяет.
  if (verifiedLead?.status === "NEW" || verifiedLead?.status === "IN_PROGRESS") {
    siteApi(`/leads/crm/${siteLeadId}`, { method: "PUT", body: { status: "CALCULATION" } })
      .catch((error) => console.error("Не удалось сменить статус заявки сайта:", error.message));
  }
  res.status(200).json({ message: "Успішно створено передзамовлення", preOrder });
}));

router.put("/update-preorder/:id", wrap(async (req, res) => {
  const { id } = req.params;
  const { preOrderMaterials, preOrderServices, preOrderWorks } = req.body;
  // Менеджер и магазин просчёта при правке не меняются.
  const { managerId, number, rejectedAt, rejectReason, rejectComment, callbackAt, callbackNotifiedAt, callbackUserId, siteLeadId, siteLeadAttribution, storeAddress, product: chosen, ...preOrderData } = req.body.preOrderData ?? {};
  const product = productOf(chosen);
  if (product === undefined) return badProduct(res);

  const preOrder = await PreOrders.findByPk(id);
  if (!inStore(req, preOrder)) return notFound(res);

  // Памятник сменили или убрали; остальное из заявки сайта остаётся.
  if (chosen !== undefined && (product || preOrder.siteLeadAttribution)) preOrderData.siteLeadAttribution = { ...preOrder.siteLeadAttribution, product };

  // Позиции пересоздаются целиком.
  await sequelize.transaction(async (transaction) => {
    // Старая вкладка вариантов не присылает — остаются прежние.
    const variants = variantList(preOrderData.variants) ?? preOrder.variants;
    const names = variantNames("variantNames" in preOrderData ? preOrderData.variantNames : preOrder.variantNames, variants);
    await preOrder.update({ ...preOrderData, variants, variantNames: names }, { transaction });
    await PreOrderMaterials.destroy({ where: { parentId: id }, transaction });
    await PreOrderServices.destroy({ where: { parentId: id }, transaction });
    await PreOrderWorks.destroy({ where: { parentId: id }, transaction });
    await handlePreOrderItems(preOrderMaterials, id, transaction, PreOrderMaterials);
    await handlePreOrderItems(preOrderServices, id, transaction, PreOrderServices);
    await handlePreOrderItems(preOrderWorks, id, transaction, PreOrderWorks);
  });

  await offers.keepVariants(preOrder);

  res.status(200).json({ message: "Передзамовлення успішно оновлено", preOrder });
}));

router.delete("/remove-order/:orderId", wrap(async (req, res) => {
  const { orderId } = req.params;
  if (!inStore(req, await PreOrders.findByPk(orderId))) return notFound(res);

  await sequelize.transaction(async (transaction) => {
    await PreOrderMaterials.destroy({ where: { parentId: orderId }, transaction });
    await PreOrderServices.destroy({ where: { parentId: orderId }, transaction });
    await PreOrderWorks.destroy({ where: { parentId: orderId }, transaction });
    await PreOrders.destroy({ where: { id: orderId }, transaction });
  });
  await offers.removeOffer(orderId);

  res.status(200).json({ message: "Замовлення успішно видалено" });
}));

module.exports = router;
