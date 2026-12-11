const express = require("express");
const { QueryTypes } = require("sequelize");
const { sequelize } = require("../models");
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
  // Получено: у оплаченных — вся сумма, у остальных — предоплата. Остаток считаем заново: сохранённый pay бывал устаревшим.
  const RECEIVED = "COALESCE(SUM(CASE WHEN o.paidAt IS NULL THEN COALESCE(o.prepayment, 0) ELSE o.totalPrice - COALESCE(o.sale, 0) END), 0)";
  const TEXT = ["name", "id", "month", "status"];
  const num = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TEXT.includes(k) ? v : Number(v)])));

  const [[totals], byMonth, byStore, bySource, statuses, [calcTotals], calcByStore, calcBySource, orders, calculations, ai, users] = await Promise.all([
    q(`SELECT COUNT(*) AS orders, ${REVENUE} AS revenue, ${RECEIVED} AS received, SUM(o.paidAt IS NOT NULL) AS paid ${ORDERS}`),
    q(`SELECT DATE_FORMAT(o.createdAt, '%Y-%m') AS month, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY 1 ORDER BY 1`),
    q(`SELECT COALESCE(NULLIF(o.storeAddress, ''), 'Не указан') AS name, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY 1 ORDER BY revenue DESC`),
    q(`SELECT COALESCE(NULLIF(o.source, ''), 'Не указан') AS name, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY 1 ORDER BY orders DESC`),
    // По статусам — все заказы периода, отменённые тоже.
    q(`SELECT o.status AS status, COUNT(*) AS orders, ${REVENUE} AS revenue ${PERIOD} GROUP BY o.status`),
    q(`SELECT COUNT(*) AS count, ${CALC_SUM} AS sum, COUNT(o.id) AS converted,
       COALESCE(SUM(CASE WHEN o.id IS NULL THEN 0 ELSE p.totalPrice END), 0) AS convertedSum ${CALCS}`),
    q(`SELECT COALESCE(NULLIF(p.storeAddress, ''), 'Не указан') AS name, COUNT(*) AS orders, ${CALC_SUM} AS revenue ${CALCS} GROUP BY 1 ORDER BY revenue DESC`),
    q(`SELECT COALESCE(NULLIF(p.source, ''), 'Не указан') AS name, COUNT(*) AS orders, ${CALC_SUM} AS revenue ${CALCS} GROUP BY 1 ORDER BY orders DESC`),
    q(`SELECT o.managerId AS id, COUNT(*) AS orders, ${REVENUE} AS revenue ${ORDERS} GROUP BY o.managerId`),
    q(`SELECT p.managerId AS id, COUNT(*) AS calculations, ${CALC_SUM} AS calculationsSum, COUNT(o.id) AS converted ${CALCS} GROUP BY p.managerId`),
    q("SELECT a.userId AS id, COUNT(*) AS aiGenerations, COALESCE(SUM(a.costUsd), 0) AS aiCost FROM AiUsages a WHERE a.createdAt BETWEEN :from AND :to GROUP BY a.userId"),
    q("SELECT id, name, isOwner FROM Users ORDER BY isOwner DESC, name"),
  ]);

  // Строка на каждого пользователя (владелец тоже) + «Не указан» для заказов/просчётов без менеджера.
  const rows = new Map([...users.map((u) => [u.id, { id: u.id, name: u.isOwner ? `${u.name} (владелец)` : u.name }])]);
  const row = (id) => rows.get(id) ?? rows.set(id ?? null, { id: id ?? null, name: id ? "Удалённый пользователь" : "Не указан" }).get(id ?? null);
  for (const list of [orders, calculations, ai]) for (const { id, ...rest } of num(list)) Object.assign(row(id), rest);
  const managers = [...rows.values()].map((m) => ({
    orders: 0, revenue: 0, calculations: 0, calculationsSum: 0, converted: 0, aiGenerations: 0, aiCost: 0, ...m,
  }));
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
      byStore: num(calcByStore),
      bySource: num(calcBySource),
    },
    managers,
  });
}));

module.exports = router;
