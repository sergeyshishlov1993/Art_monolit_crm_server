const express = require("express");
const { models } = require("../models");
const { wrap } = require("../middleware/auth");
const { statusOptions } = require("../services/statusService");

// Страница клиента по ссылке /status/<token>: номер, этапы, макет. Без цен и личных данных.
const router = express.Router();
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;

router.get("/:token", wrap(async (req, res) => {
  const token = String(req.params.token);
  const order = /^[0-9a-f]{32}$/.test(token) && (await models.Orders.findOne({
    where: { publicToken: token },
    include: [models.OrderStatuses, models.OrderPhotoLinks],
  }));
  if (!order) return res.status(404).json({ message: "Заказ не найден" });

  const done = order.OrderStatuses?.[0] ?? {};
  res.json({
    orderNumber: order.order_number,
    name: order.name,
    createdAt: order.createdAt,
    status: order.status,
    statusLabel: statusOptions[order.status] ?? "Новый",
    stages: Object.entries(statusOptions)
      .filter(([key]) => key !== "cancelled")
      .map(([key, label]) => ({ key, label, done: Boolean(done[key]) || key === order.status })),
    mockups: order.OrderPhotoLinks.filter((p) => p.type === "mockups" && IMAGE.test(p.url ?? "")).map((p) => p.url),
  });
}));

module.exports = router;
