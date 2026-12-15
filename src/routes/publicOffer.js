const { Router } = require("express");
const { models } = require("../models");
const { wrap } = require("../middleware/auth");
const { fileUrl } = require("../s3Config");
const { sentVariants } = require("../services/offers");
const storeContacts = require("../services/storeContacts");
const { notify, safe } = require("../services/notifications");

// Предложение клиенту по ссылке /offer/<token>: памятник, макет, ИИ-фото, таблица цен, контакты. Без имени и телефона клиента.
const router = Router();
const FRONTEND = process.env.FRONTEND_URL || "https://www.art-monolit-crm.vn.ua";
const html = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const findOffer = async (token) => {
  const offer = /^[0-9a-f]{32}$/.test(token) && (await models.Offer.findOne({ where: { token } }));
  return { offer, preOrder: offer && (await models.PreOrders.findByPk(offer.preOrderId)) };
};

// Предпросмотр ссылки в мессенджерах: они не запускают скрипты страницы, поэтому vercel.json фронта отправляет их сюда.
// Открытием клиента не считается. Человека (встроенный браузер мессенджера) скрипт переводит на саму страницу: ?v=1 сюда уже не попадает.
router.get("/:token/preview", wrap(async (req, res) => {
  const token = String(req.params.token);
  const { offer, preOrder } = await findOffer(token);
  if (!preOrder) return res.status(404).json({ message: "Предложение не найдено" });

  const { name, product, photos = [], mockups = [] } = offer.data;
  const key = photos[0] ?? mockups[0];
  const image = key ? fileUrl(key) : product?.imageUrl ?? `${FRONTEND}/img/offer-banner.webp`;
  const title = `Пропозиція №${preOrder.number} — ART Monolit`;
  res.type("html").send(`<!DOCTYPE html>
<html lang="uk"><head><meta charset="UTF-8"><title>${title}</title>
<meta property="og:type" content="website">
<meta property="og:site_name" content="ART Monolit">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${html(name?.trim() || "Ваша пропозиція")}">
<meta property="og:image" content="${html(image)}">
<meta name="twitter:card" content="summary_large_image">
</head><body><a href="/offer/${token}?v=1">${title}</a><script>location.replace("/offer/${token}?v=1")</script></body></html>`);
}));

router.get("/:token", wrap(async (req, res) => {
  const { offer, preOrder } = await findOffer(String(req.params.token));
  if (!preOrder) return res.status(404).json({ message: "Предложение не найдено" });

  // Первое открытие — в колокольчик менеджеру; два одновременных запроса уведомят один раз.
  const [first] = await models.Offer.update({ openedAt: new Date() }, { where: { id: offer.id, openedAt: null } });
  if (first) {
    safe(notify(preOrder.managerId, {
      type: "opened", title: `Клиент открыл предложение: просчёт №${preOrder.number} — ${preOrder.name ?? ""}`, link: `/order-estimation?id=${preOrder.id}&isCreated=false`,
    }));
  }

  const { name, product, accessories = [] } = offer.data; // в предложениях, отправленных до появления аксессуаров, их нет
  const variants = sentVariants(offer.data).map((v) => ({ ...v, mockups: v.mockups.map(fileUrl), photos: v.photos.map(fileUrl) }));
  res.json({
    ...variants[0], // для вкладок со старой версией CRM
    variants,
    name,
    product,
    accessories,
    number: preOrder.number,
    publishedAt: offer.publishedAt,
    ...(await storeContacts(preOrder.storeAddress)),
  });
}));

module.exports = router;
