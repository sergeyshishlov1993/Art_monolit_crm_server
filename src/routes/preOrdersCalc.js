const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { PreOrders, PreOrderMaterials, PreOrderServices, PreOrderWorks } =
  models;
const { Op } = require("sequelize");
const { kyivDayRange } = require("../utils/kyivDate");
const { wrap } = require("../middleware/auth");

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

  if (storeAddress) {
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

router.get("/:id", wrap(async (req, res) => {
  const { id } = req.params;
  const order = await PreOrders.findOne({
    where: { id },
    include: [PreOrderMaterials, PreOrderWorks, PreOrderServices],
  });
  if (!order) return res.status(404).json({ message: `Просчет с ID ${id} не найден` });
  res.status(200).json({ message: `Успешно (Просчет, ${id})`, order });
}));

router.post("/create-preorder", wrap(async (req, res) => {
  const { preOrderData, preOrderMaterials, preOrderServices, preOrderWorks } = req.body;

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
  const { preOrderData, preOrderMaterials, preOrderServices, preOrderWorks } = req.body;

  const preOrder = await PreOrders.findByPk(id);
  if (!preOrder) return res.status(404).json({ message: "Передзамовлення не знайдено" });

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

router.put("/update-preorder-status/:id", wrap(async (req, res) => {
  const preOrder = await PreOrders.findByPk(req.params.id);
  if (!preOrder) return res.status(404).json({ message: "Передзамовлення не знайдено" });
  await preOrder.update({ isDraft: false, isPublic: true });
  res.status(200).json({ message: "Статус передзамовлення успішно оновлено", preOrder });
}));

router.delete("/remove-order/:orderId", wrap(async (req, res) => {
  const { orderId } = req.params;

  await sequelize.transaction(async (transaction) => {
    await PreOrderMaterials.destroy({ where: { parentId: orderId }, transaction });
    await PreOrderServices.destroy({ where: { parentId: orderId }, transaction });
    await PreOrderWorks.destroy({ where: { parentId: orderId }, transaction });
    await PreOrders.destroy({ where: { id: orderId }, transaction });
  });

  res.status(200).json({ message: "Замовлення успішно видалено" });
}));

module.exports = router;
