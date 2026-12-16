const { models } = require("../models/index");
const {
  Orders,
  OrderDeads,
  OrderMaterials,
  OrderWorks,
  OrderServices,
  OrderStatuses,
  OrderPhotoLinks,
  PreOrders,
  OrderPayment,
} = models;
const { searchWhere } = require("../utils/search");
const {
  handleOrderMaterials,
  reverseMaterialDeficit,
  returnMaterialsToWarehouse,
  reverseCustomMaterial
} = require("./materialService");
const {
  handleOrderDeads,
  handleOrderServices,
  handleOrderWorks,
} = require("./otherInfoOrder");
const { sendOrderUpdateMessage } = require("./notificationService");
const { handleOrderPhotos } = require("./photoService");
const { selectStatus } = require("./statusService");
const { Op, literal } = require("sequelize");
const { kyivDayRange } = require("../utils/kyivDate");
const { orderTotals } = require("../utils/orderTotals");
const { variantList } = require("../utils/variants");
const { syncPaid } = require("./payments");

async function createOrder(
  orderData,
  orderDeads,
  orderMaterials,
  orderWorks,
  orderServices,
  rowsPhotos,
  preOrderId
) {
  const transaction = await Orders.sequelize.transaction();
  try {
    // Перевод просчёта: блокируем строку просчёта, чтобы параллельный повтор ждал и получил тот же заказ.
    if (preOrderId) {
      const preOrder = await PreOrders.findByPk(preOrderId, { transaction, lock: transaction.LOCK.UPDATE });
      const existing = preOrder && (await Orders.findOne({ where: { preOrderId }, transaction }));
      if (!preOrder || existing || !preOrder.isDraft) {
        await transaction.rollback();
        if (existing) return { success: true, order: existing };
        return preOrder
          ? { success: false, status: 409, message: "Просчёт уже переведён в заказ" }
          : { success: false, status: 404, message: "Просчёт не найден" };
      }
      await preOrder.update({ isDraft: false, isPublic: true }, { transaction });
      // Продажа засчитывается автору просчёта.
      if (preOrder.managerId) orderData = { ...orderData, managerId: preOrder.managerId };
      // Заказ остаётся в магазине просчёта, даже если переводит владелец.
      if (preOrder.storeAddress) orderData = { ...orderData, storeAddress: preOrder.storeAddress };
    }

    const prefix = orderData.storeAddress ? orderData.storeAddress.slice(0, 2).toLowerCase() : "xx";
    // Атомарный счётчик на префикс: параллельные заказы ждут блокировку строки и получают разные номера.
    await Orders.sequelize.query(
      "INSERT INTO OrderCounters (prefix, last) VALUES (?, 1) ON DUPLICATE KEY UPDATE last = last + 1",
      { replacements: [prefix], transaction }
    );
    const [[{ last }]] = await Orders.sequelize.query("SELECT last FROM OrderCounters WHERE prefix = ?", {
      replacements: [prefix],
      transaction,
    });
    const { id, createdAt, updatedAt, ...fields } = orderData;

    const order = await Orders.create(
      {
        ...fields,
        ...orderTotals(orderData, orderMaterials, orderServices, orderWorks),
        status: "new",
        statusChangedAt: new Date(),
        publicToken: null,
        archivedAt: null,
        preOrderId: preOrderId || null,
        variants: preOrderId ? variantList(orderData.variants) : null,
        order_number: `${prefix}-${last}`,
      },
      { transaction }
    );
    transaction.stockReason = `Заказ №${order.order_number.toUpperCase()}: создан`;
    await OrderStatuses.create(
      { parentId: order.id, new: true },
      { transaction }
    );
    // Предоплата при создании — первая оплата заказа.
    if (Number(order.prepayment) > 0) {
      await OrderPayment.create({ orderId: order.id, amount: order.prepayment, paidAt: new Date() }, { transaction });
    }
    await syncPaid(order, transaction);

    await Promise.all([
      handleOrderDeads(orderDeads, order.id, transaction),
      handleOrderMaterials(orderMaterials, order.id, transaction),
      handleOrderWorks(orderWorks, order.id, transaction),
      handleOrderServices(orderServices, order.id, transaction),
      handleOrderPhotos(
        [...(rowsPhotos?.carvings || []), ...(rowsPhotos?.artistic || []), ...(rowsPhotos?.mockups || []), ...(rowsPhotos?.installed || [])],
        order.id,
        transaction
      ),
    ]);

    await transaction.commit();

    const message = `
    📦 <b>Добавлен новый заказ</b>\n
    📝 <b>Название заказа:</b> ${order.name}\n
    👤 <b>Заказчик:</b> ${order.first_name} ${order.second_name}\n
    📞 <b>Телефон:</b> ${order.phone}\n
    🕒 <b>Дата изменения:</b> ${new Date().toLocaleString("ru-RU", {
  year: "numeric", month: "long", day: "numeric",
  hour: "2-digit", minute: "2-digit",
})}\n
    🔄 <b>Новый статус:</b> ${selectStatus(order.status)}\n
    💳 <b>Предоплата:</b> ${Number(order.prepayment)}₴\n
    💵 <b>К оплате:</b> ${Number(order.totalPrice)}₴\n
    💻 <b>Источник:</b> ${order.source}\n
    `;
    sendOrderUpdateMessage(message, "orders");
    return { success: true, order };
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при создании заказа:", error);
    // Загруженные фото не удаляем: форма остаётся с ними, и повторное сохранение должно их найти.
    throw error;
  }
}

function orderFilters({ status, startDate, endDate, search, storeAddress, source, archived }) {
  const where = { archivedAt: archived === "true" ? { [Op.ne]: null } : null };
  if (startDate && endDate) where.createdAt = { [Op.between]: kyivDayRange(startDate, endDate) };
  if (status && status !== "all") where.status = status;
  if (source && source !== "all") where.source = source;
  if (search) {
    where[Op.or] = searchWhere(Orders, search, ["order_number", "phone", "first_name", "second_name"]);
  }
  if (storeAddress && storeAddress !== "Все магазины") where.storeAddress = storeAddress;
  return where;
}

// Каждая таблица — своим запросом: при общем JOIN строки таблиц перемножаются, и большой заказ вешает сервер.
const ORDER_PARTS = [OrderMaterials, OrderWorks, OrderServices, OrderStatuses, OrderDeads, OrderPhotoLinks].map((model) => ({ model, separate: true }));

async function getOrders(query) {
  const { page = 1, per_page = 10 } = query;
  const where = orderFilters(query);
  const limit = parseInt(per_page) || 10;
  const currentPage = Math.max(1, parseInt(page) || 1);
  const offset = (currentPage - 1) * limit;

  const totalOrders = await Orders.count({ where });
  const orders = await Orders.findAll({
    where,
    include: ORDER_PARTS,
    order: query.archived === "true" ? [["archivedAt", "DESC"], ["createdAt", "DESC"]] : [["createdAt", "DESC"]],
    limit,
    offset,
  });

  return {
    orders,
    totalOrders,
    currentPage,
    perPage: limit,
    totalPages: Math.ceil(totalOrders / limit),
  };
}

async function getOrderById(orderId) {
  try {
    return await Orders.findOne({
      where: { id: orderId },
      include: [...ORDER_PARTS, { model: OrderPayment, separate: true, order: [["paidAt", "ASC"]] }],
    });
  } catch (error) {
    throw error;
  }
}

async function getOrdersWithTotal(query) {
  try {
    const where = orderFilters(query);
    const totalSum = await Orders.sum("totalPrice", { where });
    const totalOrders = await Orders.count({ where });
    return { totalOrders, totalSum: totalSum || 0 };
  } catch (error) {
    console.error("Ошибка в getOrdersWithTotal:", error);
    throw error;
  }
}

async function setOrderArchived(id, archived, storeAddress) {
  return Orders.sequelize.transaction(async (transaction) => {
    const order = await Orders.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!order || (storeAddress && order.storeAddress !== storeAddress)) return null;
    if (Boolean(order.archivedAt) === archived) return order;

    // Завершённый заказ израсходовал материалы, отменённый вернул резерв при отмене.
    if (!["completed", "cancelled"].includes(order.status)) {
      transaction.stockReason = `Заказ №${order.order_number.toUpperCase()}: ${archived ? "в архив" : "из архива"}`;
      const materials = await OrderMaterials.findAll({ where: { parentId: id }, transaction });
      if (archived) {
        await returnMaterialsToWarehouse(materials, transaction);
        await reverseMaterialDeficit(materials, transaction);
        await reverseCustomMaterial(materials, `Из архивного заказа №${order.order_number.toUpperCase()}`, transaction);
      } else {
        await handleOrderMaterials(materials, id, transaction, { restoring: true });
      }
    }
    return order.update({ archivedAt: archived ? new Date() : null }, { transaction });
  });
}

const CALENDAR_FIELDS = ["id", "order_number", "name", "first_name", "second_name", "phone", "address", "storeAddress", "status", "installDate", "installTime"];

// Календарь установок: заказы с датой установки за период, без отменённых. Завершённые видны и из архива.
async function getInstallations({ from, to, storeAddress }) {
  return Orders.findAll({
    where: {
      installDate: { [Op.between]: [from, to] },
      [Op.and]: [
        { [Op.or]: [{ status: null }, { status: { [Op.ne]: "cancelled" } }] },
        { [Op.or]: [{ archivedAt: null }, { status: "completed" }] },
      ],
      ...(storeAddress && { storeAddress }),
    },
    attributes: CALENDAR_FIELDS,
    order: [["installDate", "ASC"], ["installTime", "ASC"], ["createdAt", "ASC"]],
  });
}

// Кого можно поставить на день: активные заказы, сначала без даты установки. Больше 50 — уточняют поиском.
async function getInstallCandidates({ search, storeAddress }) {
  return Orders.findAll({
    where: { ...orderFilters({ search, storeAddress }), status: { [Op.notIn]: ["completed", "cancelled"] } },
    attributes: CALENDAR_FIELDS,
    order: [[literal("installDate IS NOT NULL"), "ASC"], ["createdAt", "DESC"]],
    limit: 50,
  });
}

module.exports = {
  createOrder,
  getInstallations,
  getInstallCandidates,
  getOrders,
  getOrderById,
  getOrdersWithTotal,
  setOrderArchived,
};

