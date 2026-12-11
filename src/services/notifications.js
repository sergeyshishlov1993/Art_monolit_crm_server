const { Op } = require("sequelize");
const { models } = require("../models");

// Колокольчик в CRM. Без адресата (null — заказ без менеджера) уведомление не создаётся.
async function notify(userIds, { type, title, link = null }) {
  const ids = [...new Set([userIds].flat().filter(Boolean))];
  if (ids.length) await models.Notification.bulkCreate(ids.map((userId) => ({ userId, type, title: title.slice(0, 300), link })));
}

// Новый заказ — сотрудникам этого магазина (кроме автора). Пользователи «Все магазины» и владелец не получают.
async function notifyStore(storeAddress, exceptUserId, payload) {
  if (!storeAddress) return;
  const users = await models.User.findAll({ where: { address: storeAddress, id: { [Op.ne]: exceptUserId ?? "" } }, attributes: ["id"] });
  await notify(users.map((u) => u.id), payload);
}

// Ошибка уведомления не должна ломать основное действие.
const safe = (promise) => promise.catch((error) => console.error("Уведомление не создано:", error.message));

module.exports = { notify, notifyStore, safe };
