// services/statusService.js
const { models } = require("../models/index");
const { OrderStatuses, Orders } = models;
const { sendOrderUpdateMessage } = require("./notificationService");

const statusOptions = {
  new: "Новый",
  layout: "Макет",
  layout_accepted: "Принят Макет",
  engraving_front: "Гравировка(Фронт)",
  engraving_reverse: "Гравировка(Реверс)",
  engraving_plate: "Гравировка(Плита)",
  engraving_stand: "Гравировка(Тумба)",
  milling: "Фрезеровка",
  concreting: "Бетонирование",
  laying_tiles: "Укладка плитки",
  installation: "Установка",
  completed: "Завершен",
};

function selectStatus(key) {
  return statusOptions[key] || "Неизвестный статус";
}

const isValidStatuses = (statuses) => Array.isArray(statuses) && statuses.every((s) => s in statusOptions);

// Главный статус — последний в присланном массиве (так же красит строку фронт).
async function updateOrderStatus(orderId, statuses, name) {
  const updateData = Object.fromEntries(Object.keys(statusOptions).map((s) => [s, statuses.includes(s)]));
  const mainStatus = statuses.at(-1) ?? null;

  await OrderStatuses.sequelize.transaction(async (transaction) => {
    await OrderStatuses.update(updateData, { where: { parentId: orderId }, transaction });
    await Orders.update({ status: mainStatus }, { where: { id: orderId }, transaction });
  });

  sendOrderUpdateMessage(`🔄 Статус заказа ${name} изменен: ${selectStatus(mainStatus)}`, "status");
  return selectStatus(mainStatus);
}

module.exports = { selectStatus, updateOrderStatus, isValidStatuses };
