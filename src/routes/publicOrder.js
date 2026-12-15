const express = require("express");
const { models } = require("../models");
const { wrap } = require("../middleware/auth");
const { statusOptions } = require("../services/statusService");
const { getSetting } = require("../services/settings");
const { clientBotName } = require("../services/clientBot");
const { notify, safe } = require("../services/notifications");
const { logOrder } = require("../services/orderLog");

const SITE = "https://art-monolit.com.ua";

// Страница клиента по ссылке /status/<token>: номер, этапы, макет, контакты. Без цен и личных данных.
const router = express.Router();
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;

router.get("/:token", wrap(async (req, res) => {
  const token = String(req.params.token);
  const order = /^[0-9a-f]{32}$/.test(token) && (await models.Orders.findOne({
    where: { publicToken: token },
    include: [models.OrderStatuses, models.OrderPhotoLinks],
  }));
  if (!order) return res.status(404).json({ message: "Заказ не найден" });

  // Первое открытие клиентом — в журнал и колокольчик менеджеру.
  if (!order.clientOpenedAt) {
    await order.update({ clientOpenedAt: new Date() });
    logOrder(order.id, null, "Клиент открыл ссылку");
    safe(notify(order.managerId, { type: "opened", title: `Клиент открыл ссылку: заказ №${order.order_number.toUpperCase()}`, link: `/read-order?id=${order.id}` }));
  }

  const done = order.OrderStatuses?.[0] ?? {};
  const images = (type) => order.OrderPhotoLinks.filter((p) => p.type === type && IMAGE.test(p.url ?? "")).map((p) => p.url);
  res.json({
    orderNumber: order.order_number,
    name: order.name,
    createdAt: order.createdAt,
    status: order.status,
    statusLabel: statusOptions[order.status] ?? "Новый",
    stages: Object.entries(statusOptions)
      .filter(([key]) => key !== "cancelled")
      .map(([key, label]) => ({ key, label, done: Boolean(done[key]) || key === order.status })),
    mockups: images("mockups"),
    installed: images("installed"),
    storeAddress: order.storeAddress && order.storeAddress !== "Все магазины" ? order.storeAddress : null,
    productUrl: order.siteUrl,
    // Телефон магазина заказа, иначе общий из «Настроек».
    phone: (order.storeAddress && (await models.Stores.findOne({ where: { name: order.storeAddress } }))?.phone) || getSetting("client.phone") || null,
    site: getSetting("client.site") || SITE,
    telegramBot: clientBotName(), // null — бот для клиентов не подключён
  });
}));

module.exports = router;
