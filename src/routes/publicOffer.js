const { Router } = require("express");
const { models } = require("../models");
const { wrap } = require("../middleware/auth");
const { fileUrl } = require("../s3Config");
const { sentVariants } = require("../services/offers");
const storeContacts = require("../services/storeContacts");
const { notify, safe } = require("../services/notifications");

// Предложение клиенту по ссылке /offer/<token>: памятник, макет, ИИ-фото, таблица цен, контакты. Без имени и телефона клиента.
const router = Router();

router.get("/:token", wrap(async (req, res) => {
  const token = String(req.params.token);
  const offer = /^[0-9a-f]{32}$/.test(token) && (await models.Offer.findOne({ where: { token } }));
  const preOrder = offer && (await models.PreOrders.findByPk(offer.preOrderId));
  if (!preOrder) return res.status(404).json({ message: "Предложение не найдено" });

  // Первое открытие — в колокольчик менеджеру; два одновременных запроса уведомят один раз.
  const [first] = await models.Offer.update({ openedAt: new Date() }, { where: { id: offer.id, openedAt: null } });
  if (first) {
    safe(notify(preOrder.managerId, {
      type: "opened", title: `Клиент открыл предложение: просчёт №${preOrder.number} — ${preOrder.name ?? ""}`, link: `/order-estimation?id=${preOrder.id}&isCreated=false`,
    }));
  }

  const { name, product, accessories = [], city = null } = offer.data; // в предложениях, отправленных до появления аксессуаров, их нет
  const variants = sentVariants(offer.data).map((v) => ({ ...v, mockups: v.mockups.map(fileUrl), photos: v.photos.map(fileUrl) }));
  res.json({
    ...variants[0], // для вкладок со старой версией CRM
    variants,
    name,
    product,
    accessories,
    city,
    number: preOrder.number,
    publishedAt: offer.publishedAt,
    ...(await storeContacts(preOrder.storeAddress)),
  });
}));

module.exports = router;
