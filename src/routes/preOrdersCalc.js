const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { PreOrders, PreOrderMaterials, PreOrderServices, PreOrderWorks } =
  models;
const { Op } = require("sequelize");
const { kyivDayRange } = require("../utils/kyivDate");
const { wrap, storeOf } = require("../middleware/auth");
const { rejectReasons } = require("../services/settings");

// Пользователь с магазином работает только с просчётами своего магазина; чужой — как несуществующий.
const scoped = (req) => storeOf(req.currentUser);
const inStore = (req, record) => record && (!scoped(req) || record.storeAddress === scoped(req));
const notFound = (res) => res.status(404).json({ message: "Просчёт не найден" });

async function handlePreOrderItems(items, parentId, transaction, Model) {
  if (!items?.length) return;
  for (const { quantity, ...rest } of items) {
    await Model.create({ ...rest, quantity: quantity ?? 1, parentId }, { transaction });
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
      { phone: { [Op.like]: `%${search}%` } },
      { first_name: { [Op.like]: `%${search}%` } },
      { second_name: { [Op.like]: `%${search}%` } },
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
    include: [PreOrderMaterials, PreOrderWorks, PreOrderServices],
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

router.get("/:id", wrap(async (req, res) => {
  const { id } = req.params;
  const order = await PreOrders.findOne({
    where: { id },
    include: [PreOrderMaterials, PreOrderWorks, PreOrderServices],
  });
  if (!inStore(req, order)) return notFound(res);
  res.status(200).json({ message: `Успешно (Просчет, ${id})`, order });
}));

router.post("/create-preorder", wrap(async (req, res) => {
  const { preOrderMaterials, preOrderServices, preOrderWorks } = req.body;
  // Отказ ставится только кнопкой «Отказ».
  const { rejectedAt, rejectReason, rejectComment, callbackAt, callbackNotifiedAt, callbackUserId, ...data } = req.body.preOrderData ?? {};
  const preOrderData = { ...data, managerId: req.currentUser.id, ...(scoped(req) && { storeAddress: scoped(req) }) };

  const preOrder = await sequelize.transaction(async (transaction) => {
    const preOrder = await PreOrders.create(preOrderData, { transaction });
    await handlePreOrderItems(preOrderMaterials, preOrder.id, transaction, PreOrderMaterials);
    await handlePreOrderItems(preOrderServices, preOrder.id, transaction, PreOrderServices);
    await handlePreOrderItems(preOrderWorks, preOrder.id, transaction, PreOrderWorks);
    return preOrder;
  });

  res.status(200).json({ message: "Успішно створено передзамовлення", preOrder });
}));

router.put("/update-preorder/:id", wrap(async (req, res) => {
  const { id } = req.params;
  const { preOrderMaterials, preOrderServices, preOrderWorks } = req.body;
  // Менеджер просчёта при правке не меняется.
  const { managerId, rejectedAt, rejectReason, rejectComment, callbackAt, callbackNotifiedAt, callbackUserId, ...body } = req.body.preOrderData ?? {};
  const preOrderData = scoped(req) ? { ...body, storeAddress: scoped(req) } : body;

  const preOrder = await PreOrders.findByPk(id);
  if (!inStore(req, preOrder)) return notFound(res);

  // Позиции пересоздаются целиком.
  await sequelize.transaction(async (transaction) => {
    await preOrder.update(preOrderData, { transaction });
    await PreOrderMaterials.destroy({ where: { parentId: id }, transaction });
    await PreOrderServices.destroy({ where: { parentId: id }, transaction });
    await PreOrderWorks.destroy({ where: { parentId: id }, transaction });
    await handlePreOrderItems(preOrderMaterials, id, transaction, PreOrderMaterials);
    await handlePreOrderItems(preOrderServices, id, transaction, PreOrderServices);
    await handlePreOrderItems(preOrderWorks, id, transaction, PreOrderWorks);
  });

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

  res.status(200).json({ message: "Замовлення успішно видалено" });
}));

module.exports = router;
