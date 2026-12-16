const { v4: uuidv4 } = require("uuid");
const { Orders, OrderPhotoLinks } = require("../models/index").models;
const { deleteFileFromS3 } = require("./photoService");
const { handleOrderMaterials } = require("../services/materialService");
const { sendOrderUpdateMessage } = require("../services/notificationService");
const { orderTotals } = require("../utils/orderTotals");
const { syncPaid } = require("./payments");
const {
  handleOrderDeads,
  handleOrderServices,
  handleOrderWorks,
  deleteRelatedData,
} = require("./otherInfoOrder");

// Фото пишутся в транзакции заказа. Возвращает убранные фото — их файлы удаляются из S3 после коммита.
async function savePhotos(id, rowsPhotos, transaction) {
  const newPhotos = [...(rowsPhotos.carvings || []), ...(rowsPhotos.artistic || []), ...(rowsPhotos.mockups || []), ...(rowsPhotos.installed || [])];
  const existing = await OrderPhotoLinks.findAll({ where: { parentId: id }, transaction });
  // Принимаем id только фото этого заказа: чужой id иначе перенёс бы фото другого заказа сюда.
  const ownIds = new Set(existing.map((p) => p.id));
  const keepIds = new Set(newPhotos.map((p) => p.id).filter((pid) => ownIds.has(pid)));
  const removed = existing.filter((p) => !keepIds.has(p.id));

  await OrderPhotoLinks.destroy({ where: { parentId: id, id: removed.map((p) => p.id) }, transaction });

  for (const photo of newPhotos) {
    if (!photo.key) {
      console.warn("⚠️ Пропущено фото без key:", photo);
      continue;
    }
    await OrderPhotoLinks.upsert(
      {
        id: keepIds.has(photo.id) ? photo.id : uuidv4(),
        parentId: id,
        url: photo.url,
        fileKey: photo.key,
        description: photo.description || null,
        type: photo.type,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      { transaction }
    );
  }
  return removed;
}

async function updateOrder(
  id,
  orderData,
  orderDeads,
  orderMaterials,
  orderWorks,
  orderServices,
  rowsPhotos
) {
  const transaction = await Orders.sequelize.transaction();
  let removedPhotos = [];
  let order;
  try {
    // Параллельная отмена или архивация ждут завершения правки.
    order = await Orders.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!order) {
      await transaction.rollback();
      return { success: false, error: "Заказ не найден" };
    }
    // Отмена окончательная: правка вернула бы камень на склад второй раз.
    if (order.archivedAt || order.status === "cancelled") {
      await transaction.rollback();
      return { success: false, status: 409, error: order.archivedAt ? "Восстановите заказ из архива, чтобы изменить его" : "Отменённый заказ не меняется" };
    }

    // Статус меняется только через change-status-order; номер, магазин и связь с просчётом не правятся.
    // Оплаченное меняют только оплаты (services/payments): prepayment из формы не берём.
    const { id: _id, order_number, createdAt, updatedAt, status, preOrderId, variants, archivedAt, managerId, paidAt, statusChangedAt, publicToken, clientOpenedAt, stuckNotifiedAt, readyNotifiedFor, installNotifiedFor, storeAddress, ...fields } = orderData;
    await order.update({ ...fields, ...orderTotals(orderData, orderMaterials, orderServices, orderWorks) }, { transaction });
    transaction.stockReason = `Заказ №${order.order_number.toUpperCase()}: правка`;
    await syncPaid(order, transaction);
    const previous = await deleteRelatedData(id, transaction);

    await handleOrderDeads(orderDeads, id, transaction);
    await handleOrderMaterials(orderMaterials, id, transaction, { previous, note: `Убрано из заказа №${order.order_number.toUpperCase()}` });
    await handleOrderWorks(orderWorks, id, transaction);
    await handleOrderServices(orderServices, id, transaction);
    if (rowsPhotos) removedPhotos = await savePhotos(id, rowsPhotos, transaction);

    await transaction.commit();
  } catch (error) {
    console.error("❌ Помилка при оновленні замовлення:", error);
    await transaction.rollback();
    // Файлы не трогаем: сохранённые фото остаются целы, новые загрузки нужны для повторного сохранения.
    if (error.name === "SequelizeValidationError") return { success: false, error: error.errors.map((e) => e.message).join("; ") };
    return { success: false, error: "Помилка при оновленні замовлення" };
  }

  // Файлы удаляем только после коммита: откат БД не должен терять фото.
  await Promise.all(removedPhotos.filter((p) => p.fileKey).map((p) => deleteFileFromS3(p.fileKey)));
  sendOrderUpdateMessage(`✏️ Заказ #${order.name} оновлено`, "orders");
  return { success: true, order };
}

module.exports = {
  updateOrder,
};
