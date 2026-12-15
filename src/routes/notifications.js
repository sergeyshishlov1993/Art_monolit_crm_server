const express = require("express");
const { Op } = require("sequelize");
const { models } = require("../models");
const { wrap } = require("../middleware/auth");

// Колокольчик текущего пользователя: последние 30 и число непрочитанных.
const router = express.Router();

router.get("/", wrap(async (req, res) => {
  const where = { userId: req.user.id };
  const [items, unread] = await Promise.all([
    models.Notification.findAll({ where, order: [["createdAt", "DESC"]], limit: 30 }),
    models.Notification.count({ where: { ...where, readAt: null } }),
  ]);
  res.json({ items, unread });
}));

// ids — прочитать эти; без ids — все.
router.put("/read", wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  await models.Notification.update(
    { readAt: new Date() },
    { where: { userId: req.user.id, readAt: null, ...(ids && { id: { [Op.in]: ids } }) } },
  );
  res.json({ message: "Прочитано" });
}));

// ids — удалить эти; без ids — все. Повторно не придут: отметка «уже напомнили» хранится в заказе и просчёте.
router.delete("/", wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  await models.Notification.destroy({ where: { userId: req.user.id, ...(ids && { id: { [Op.in]: ids } }) } });
  res.json({ message: "Удалено" });
}));

module.exports = router;
