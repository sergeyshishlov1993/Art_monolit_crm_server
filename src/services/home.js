const { Op, col, fn, literal, where } = require("sequelize");
const { models } = require("../models");
const { hasPermission, storeOf } = require("../middleware/auth");
const { kyivToday } = require("../utils/kyivDate");
const { findStuckOrders, stuckDays, dueCallbacks, overdueReady } = require("./stuckOrders");
const { getInstallations } = require("./orderService");
const { LOW_STOCK } = require("./materialService");

// Главная: блоки по правам сотрудника. Заказы и просчёты — только его магазина; склад, приход и брак общие.
const ORDER = ["id", "order_number", "name", "first_name", "second_name", "storeAddress"];
const CLOSED = ["completed", "cancelled"];
const STONE = ["id", "name", "length", "width", "thickness", "quantity"];
const notClosed = { [Op.or]: [{ status: null }, { status: { [Op.notIn]: CLOSED } }] };

const BLOCKS = {
  callbacks: ["calculation", (inStore) =>
    models.PreOrders.findAll({
      where: { ...dueCallbacks(new Date()), ...inStore },
      attributes: ["id", "number", "name", "first_name", "second_name", "phone", "callbackAt"],
      order: [["callbackAt", "ASC"]],
    })],
  stuck: ["orders", async (inStore) => {
    const list = (await findStuckOrders()).filter((o) => !inStore.storeAddress || o.storeAddress === inStore.storeAddress);
    return list.map(({ id, orderNumber, name, status, days, storeAddress }) => ({ id, order_number: orderNumber, name, status, days, storeAddress }));
  }],
  overdue: ["orders", (inStore) =>
    models.Orders.findAll({ where: { ...overdueReady(kyivToday()), ...inStore }, attributes: [...ORDER, "readyDate"], order: [["readyDate", "ASC"]] })],
  installations: ["orders", async (inStore) => {
    const list = await getInstallations({ from: kyivToday(), to: kyivToday(6), ...inStore });
    return list.filter((o) => o.status !== "completed");
  }],
  // Сколько клиенты ещё должны: заказы в работе и завершённые (доплата бывает и после архива), без отменённых.
  debt: ["orders", async (inStore) => {
    const left = literal("GREATEST(COALESCE(totalPrice, 0) - COALESCE(sale, 0) - COALESCE(prepayment, 0), 0)");
    const row = await models.Orders.findOne({
      where: {
        ...inStore,
        [Op.and]: [
          { [Op.or]: [{ status: null }, { status: { [Op.ne]: "cancelled" } }] },
          { [Op.or]: [{ archivedAt: null }, { status: "completed" }] },
          where(left, { [Op.gt]: 0 }),
        ],
      },
      attributes: [[fn("COUNT", col("id")), "orders"], [fn("SUM", left), "sum"]],
      raw: true,
    });
    return { orders: Number(row.orders), sum: Number(row.sum) || 0 };
  }],
  shortage: ["materials", async (inStore) => {
    const orders = await models.Orders.findAll({
      where: { archivedAt: null, ...notClosed, ...inStore },
      attributes: ORDER,
      include: { model: models.OrderMaterials, attributes: ["name", "deficit"], where: { deficit: { [Op.gt]: 0 } } },
      order: [["createdAt", "ASC"]],
    });
    return orders.map((o) => {
      const { OrderMaterials, ...order } = o.toJSON();
      return { ...order, missing: OrderMaterials.map(({ name, deficit }) => ({ name, deficit })) };
    });
  }],
  lowStock: ["warehouse", () => models.Warehouse.findAll({ where: { quantity: { [Op.lt]: LOW_STOCK } }, attributes: STONE, order: [["quantity", "ASC"], ["name", "ASC"]] })],
  arrival: ["arrival", () => models.Arrival.findAll({ attributes: STONE, order: [["createdAt", "ASC"]] })],
  defective: ["defective", () => models.Defective.findAll({ where: { quantity: { [Op.gt]: 0 } }, attributes: STONE, order: [["createdAt", "ASC"]] })],
};

async function homeFor(user) {
  const store = storeOf(user);
  const allowed = Object.entries(BLOCKS).filter(([, [permission]]) => hasPermission(user, permission));
  const blocks = await Promise.all(allowed.map(async ([name, [, load]]) => [name, await load(store ? { storeAddress: store } : {})]));
  return { stuckDays: stuckDays(), ...Object.fromEntries(blocks) };
}

module.exports = { homeFor };
