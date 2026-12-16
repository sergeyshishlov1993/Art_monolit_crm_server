// services/statusService.js
const { models } = require("../models/index");
const { OrderStatuses, Orders, OrderMaterials } = models;
const { sendOrderUpdateMessage } = require("./notificationService");
const { returnMaterialsToWarehouse, reverseMaterialDeficit, reverseCustomMaterial } = require("./materialService");
const { notifyClients } = require("./clientBot");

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
  cancelled: "Отменён",
};

function selectStatus(key) {
  return statusOptions[key] || "Неизвестный статус";
}

const isValidStatuses = (statuses) => Array.isArray(statuses) && statuses.every((s) => s in statusOptions);

// Главный статус — последний в присланном массиве (так же красит строку фронт).
// Отмена окончательная: главный статус «Отменён», камень возвращается на склад (кроме завершённого заказа),
// дефицит снимается. Отменённый заказ больше не меняется — тогда возвращает null.
async function updateOrderStatus(orderId, statuses, name) {
  const updateData = Object.fromEntries(Object.keys(statusOptions).map((s) => [s, statuses.includes(s)]));
  const cancel = statuses.includes("cancelled");
  const mainStatus = cancel ? "cancelled" : statuses.at(-1) ?? null;

  const updated = await Orders.sequelize.transaction(async (transaction) => {
    const order = await Orders.findByPk(orderId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!order || order.archivedAt || order.status === "cancelled") return false;
    if (cancel && order.status !== "completed") {
      transaction.stockReason = `Заказ №${order.order_number.toUpperCase()}: отменён`;
      const materials = await OrderMaterials.findAll({ where: { parentId: orderId }, transaction });
      await returnMaterialsToWarehouse(materials, transaction);
      await reverseMaterialDeficit(materials, transaction);
      await reverseCustomMaterial(materials, `Из отменённого заказа №${order.order_number.toUpperCase()}`, transaction);
    }
    await OrderStatuses.update(updateData, { where: { parentId: orderId }, transaction });
    const changed = mainStatus !== order.status;
    // Новый статус — снова можно «застрять» и снова сообщить менеджеру.
    await order.update({ status: mainStatus, ...(changed && { statusChangedAt: new Date(), stuckNotifiedAt: null }) }, { transaction });
    return { order, changed };
  });
  if (!updated) return null;
  if (updated.changed) notifyClients(updated.order, selectStatus(mainStatus)).catch((e) => console.error("Бот клиентов:", e.message));

  sendOrderUpdateMessage(`🔄 Статус заказа ${name} изменен: ${selectStatus(mainStatus)}`, "status");
  return selectStatus(mainStatus);
}

module.exports = { selectStatus, updateOrderStatus, isValidStatuses, statusOptions };
