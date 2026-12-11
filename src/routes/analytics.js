const express = require("express");
const { QueryTypes } = require("sequelize");
const { sequelize, models } = require("../models");
const { findStuckOrders, stuckDays } = require("../services/stuckOrders");
const { wrap } = require("../middleware/auth");
const { statusOptions } = require("../services/statusService");

// Аналитика владельца за период: выручка (сумма заказа минус скидка, без отменённых), магазины, источники, статусы,
// просчёты отдельно, менеджеры (продажи засчитаны автору просчёта или тому, кто создал заказ), расход на ИИ-фото.
const router = express.Router();
const DAY = /^\d{4}-\d{2}-\d{2}$/;

router.get("/", wrap(async (req, res) => {
  const { from, to } = req.query;
  if (!DAY.test(String(from)) || !DAY.test(String(to))) return res.status(400).json({ message: "Период: from и to в формате ГГГГ-ММ-ДД" });
  const period = { from: `${from} 00:00:00`, to: `${to} 23:59:59.999` };
  const q = (sql) => sequelize.query(sql, { replacements: period, type: QueryTypes.SELECT });

  const PERIOD = "FROM Orders o WHERE o.createdAt BETWEEN :from AND :to";
  const ORDERS = `${PERIOD} AND (o.status IS NULL OR o.status <> 'cancelled')`;
  const CALCS = "FROM PreOrders p LEFT JOIN Orders o ON o.preOrderId = p.id WHERE p.createdAt BETWEEN :from AND :to";
  const CALC_SUM = "COALESCE(SUM(p.totalPrice), 0)";
  const REVENUE = "COALESCE(SUM(o.totalPrice - COALESCE(o.sale, 0)), 0)";
  // Получено = сумма оплат заказа (её держит Orders.prepayment, см. services/payments).
  const RECEIVED = "COALESCE(SUM(o.prepayment), 0)";
  // Себестоимость — закупка камня со склада (строка склада хранит свою цену); ручные материалы без закупки.
  const COST = `FROM Orders o JOIN OrderMaterials om ON om.parentId = o.id LEFT JOIN Warehouses w ON w.id = om.warehouseId
    WHERE o.createdAt BETWEEN :from AND :to AND (o.status IS NULL OR o.status <> 'cancelled')`;
  const TEXT = ["name", "id", "month", "status"];
  const num = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TEXT.includes(k) ? v : Number(v)])));

  const [[totals], byMonth, byStore, bySource, statuses, [calcTotals], calcByStore, calcBySource, orders, calculations, ai, users, costs, byReason, stuck] = await Promise.all([
    q(`SELECT COUNT(*) AS orders, ${REVENUE} AS revenue, ${RECEIVED} AS received, SUM(o.paidAt IS NOT NULL) AS paid ${ORDERS}`),
    q(`SELECT DATE_FORMAT(o.createdAt, '%Y-%m') AS month, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY 1 ORDER BY 1`),
    q(`SELECT COALESCE(NULLIF(o.storeAddress, ''), 'Не указан') AS name, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY 1 ORDER BY revenue DESC`),
    q(`SELECT COALESCE(NULLIF(o.source, ''), 'Не указан') AS name, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY 1 ORDER BY orders DESC`),
    // По статусам — все заказы периода, отменённые тоже.
    q(`SELECT o.status AS status, COUNT(*) AS orders, ${REVENUE} AS revenue ${PERIOD} GROUP BY o.status`),
    q(`SELECT COUNT(*) AS count, ${CALC_SUM} AS sum, COUNT(o.id) AS converted,
       COALESCE(SUM(CASE WHEN o.id IS NULL THEN 0 ELSE p.totalPrice END), 0) AS convertedSum,
       SUM(p.rejectedAt IS NOT NULL AND o.id IS NULL) AS rejected ${CALCS}`),
    q(`SELECT COALESCE(NULLIF(p.storeAddress, ''), 'Не указан') AS name, COUNT(*) AS orders, ${CALC_SUM} AS revenue ${CALCS} GROUP BY 1 ORDER BY revenue DESC`),
    q(`SELECT COALESCE(NULLIF(p.source, ''), 'Не указан') AS name, COUNT(*) AS orders, ${CALC_SUM} AS revenue ${CALCS} GROUP BY 1 ORDER BY orders DESC`),
    q(`SELECT o.managerId AS id, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY o.managerId`),
    q(`SELECT p.managerId AS id, COUNT(*) AS calculations, ${CALC_SUM} AS calculationsSum, COUNT(o.id) AS converted ${CALCS} GROUP BY p.managerId`),
    q("SELECT a.userId AS id, COUNT(*) AS aiGenerations, COALESCE(SUM(a.costUsd), 0) AS aiCost FROM AiUsages a WHERE a.createdAt BETWEEN :from AND :to GROUP BY a.userId"),
    q("SELECT id, name, isOwner FROM Users ORDER BY isOwner DESC, name"),
    q(`SELECT o.managerId AS id, COALESCE(SUM(om.quantity * w.price), 0) AS cost, SUM(w.id IS NULL) AS uncosted ${COST} GROUP BY o.managerId`),
    q(`SELECT p.rejectReason AS name, COUNT(*) AS orders, ${CALC_SUM} AS revenue ${CALCS} AND p.rejectedAt IS NOT NULL AND o.id IS NULL
       GROUP BY 1 ORDER BY orders DESC`),
    findStuckOrders(), // не зависит от периода: что застряло сейчас
  ]);

  // Строка на каждого пользователя (владелец тоже) + «Не указан» для заказов/просчётов без менеджера.
  const rows = new Map([...users.map((u) => [u.id, { id: u.id, name: u.isOwner ? `${u.name} (владелец)` : u.name }])]);
  const row = (id) => rows.get(id) ?? rows.set(id ?? null, { id: id ?? null, name: id ? "Удалённый пользователь" : "Не указан" }).get(id ?? null);
  for (const list of [orders, calculations, ai, costs]) for (const { id, ...rest } of num(list)) Object.assign(row(id), rest);
  const managers = [...rows.values()].map((m) => ({
    orders: 0, revenue: 0, calculations: 0, calculationsSum: 0, converted: 0, aiGenerations: 0, aiCost: 0, cost: 0, uncosted: 0, ...m,
  })).map((m) => ({ ...m, margin: m.revenue - m.cost }));
  const order = Object.keys(statusOptions);
  const byStatus = num(statuses)
    .map(({ status, ...rest }) => ({ status, name: statusOptions[status] ?? "Без статуса", ...rest }))
    .sort((a, b) => (order.indexOf(a.status) + 1 || 99) - (order.indexOf(b.status) + 1 || 99));

  const sum = (key) => managers.reduce((s, m) => s + m[key], 0);
  res.json({
    totals: {
      revenue: Number(totals.revenue),
      orders: Number(totals.orders),
      avgCheck: Number(totals.orders) ? Number(totals.revenue) / Number(totals.orders) : 0,
      received: Number(totals.received),
      awaiting: Number(totals.revenue) - Number(totals.received),
      paid: Number(totals.paid ?? 0),
      cost: sum("cost"),
      margin: Number(totals.revenue) - sum("cost"),
      uncosted: sum("uncosted"), // строк материалов без закупочной цены (ручные или удалённые со склада)
      aiGenerations: sum("aiGenerations"),
      aiCost: sum("aiCost"),
    },
    byMonth: num(byMonth),
    byStore: num(byStore),
    bySource: num(bySource),
    byStatus,
    calculations: {
      count: Number(calcTotals.count),
      sum: Number(calcTotals.sum),
      converted: Number(calcTotals.converted),
      convertedSum: Number(calcTotals.convertedSum),
      rejected: Number(calcTotals.rejected ?? 0),
      byReason: num(byReason),
      byStore: num(calcByStore),
      bySource: num(calcBySource),
    },
    managers,
    stuck,
    stuckDays: stuckDays(),
  });
}));

// План продаж на месяц менеджерам и магазинам; факт — сумма заказов месяца (без отменённых).
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthRange = (month) => {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01 00:00:00`, to: `${month}-${last} 23:59:59.999` };
};

router.get("/plan", wrap(async (req, res) => {
  const month = String(req.query.month);
  if (!MONTH.test(month)) return res.status(400).json({ message: "Месяц в формате ГГГГ-ММ" });
  const q = (sql) => sequelize.query(sql, { replacements: monthRange(month), type: QueryTypes.SELECT });
  const FACT = "COALESCE(SUM(o.totalPrice - COALESCE(o.sale, 0)), 0) AS fact FROM Orders o WHERE o.createdAt BETWEEN :from AND :to AND (o.status IS NULL OR o.status <> 'cancelled')";
  const [users, stores, plans, byManager, byStore] = await Promise.all([
    q("SELECT id, name, isOwner FROM Users ORDER BY isOwner DESC, name"),
    models.Stores.findAll({ attributes: ["name"], order: [["name", "ASC"]] }),
    models.SalesPlan.findAll({ where: { month } }),
    q(`SELECT o.managerId AS id, ${FACT} GROUP BY o.managerId`),
    q(`SELECT o.storeAddress AS id, ${FACT} GROUP BY o.storeAddress`),
  ]);
  const plan = (kind, key) => Number(plans.find((p) => p.kind === kind && p.targetKey === key)?.amount ?? 0);
  const fact = (rows, key) => Number(rows.find((r) => r.id === key)?.fact ?? 0);
  res.json({
    month,
    managers: users.map((u) => ({ key: u.id, name: u.isOwner ? `${u.name} (владелец)` : u.name, plan: plan("manager", u.id), fact: fact(byManager, u.id) })),
    stores: stores.map(({ name }) => ({ key: name, name, plan: plan("store", name), fact: fact(byStore, name) })),
  });
}));

// Пустая или нулевая сумма — убрать план.
router.put("/plan", wrap(async (req, res) => {
  const { month, kind, key } = req.body ?? {};
  const amount = Number(String(req.body?.amount ?? "").replace(/\s/g, "").replace(",", "."));
  if (!MONTH.test(String(month)) || !["manager", "store"].includes(kind) || !key || !Number.isFinite(amount) || amount < 0) {
    return res.status(400).json({ message: "Нужны month (ГГГГ-ММ), kind (manager|store), key и сумма ≥ 0" });
  }
  const where = { month, kind, targetKey: String(key).slice(0, 255) };
  if (amount > 0) {
    const [row] = await models.SalesPlan.findOrCreate({ where, defaults: { ...where, amount } });
    await row.update({ amount });
  } else await models.SalesPlan.destroy({ where });
  res.json({ message: "План сохранён" });
}));

// Выгрузка для бухгалтерии: CSV для Excel (BOM, «;», десятичная запятая). type=orders — заказы за период, payments — оплаты.
const cell = (v) => {
  const text = v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : String(v);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csv = (rows) => "\uFEFF" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
const date = (d) => (d ? new Date(d).toLocaleDateString("ru-RU", { timeZone: "Europe/Kyiv" }) : "");
const METHOD = { cash: "Наличные", card: "Карта", invoice: "Счёт" };

router.get("/export", wrap(async (req, res) => {
  const { from, to, type } = req.query;
  if (!DAY.test(String(from)) || !DAY.test(String(to))) return res.status(400).json({ message: "Период: from и to в формате ГГГГ-ММ-ДД" });
  if (!["orders", "payments"].includes(type)) return res.status(400).json({ message: "type: orders или payments" });
  const replacements = { from: `${from} 00:00:00`, to: `${to} 23:59:59.999` };
  const q = (sql) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  let rows;
  if (type === "orders") {
    const data = await q(`SELECT o.order_number, o.createdAt, o.storeAddress, u.name AS manager, o.name, o.status,
        o.totalPrice, COALESCE(o.sale, 0) AS sale, o.prepayment, o.pay, o.paidAt, o.archivedAt
      FROM Orders o LEFT JOIN Users u ON u.id = o.managerId
      WHERE o.createdAt BETWEEN :from AND :to ORDER BY o.createdAt`);
    rows = [
      ["Номер", "Дата", "Магазин", "Менеджер", "Название", "Статус", "Сумма", "Скидка", "К оплате", "Оплачено", "Остаток", "Оплачен полностью", "В архиве"],
      ...data.map((o) => [
        o.order_number?.toUpperCase(), date(o.createdAt), o.storeAddress, o.manager, o.name,
        o.status ? statusOptions[o.status] ?? o.status : "", Number(o.totalPrice), Number(o.sale),
        Number(o.totalPrice) - Number(o.sale), Number(o.prepayment), Number(o.pay), date(o.paidAt), date(o.archivedAt),
      ]),
    ];
  } else {
    const data = await q(`SELECT p.paidAt, p.amount, p.method, o.order_number, o.storeAddress, o.name
      FROM OrderPayments p JOIN Orders o ON o.id = p.orderId
      WHERE p.paidAt BETWEEN :from AND :to ORDER BY p.paidAt`);
    rows = [
      ["Дата оплаты", "Сумма", "Способ", "Заказ", "Магазин", "Название"],
      ...data.map((p) => [date(p.paidAt), Number(p.amount), METHOD[p.method] ?? "", p.order_number?.toUpperCase(), p.storeAddress, p.name]),
    ];
  }
  res.set({
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${type}-${from}_${to}.csv"`,
  });
  res.send(csv(rows));
}));

module.exports = router;
