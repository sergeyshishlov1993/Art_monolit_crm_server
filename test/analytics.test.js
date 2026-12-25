const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");
const { buildPrompt, costOf, BASE_PROMPT } = require("../src/services/visualize");

let api, owner, manager, managerId;
const day = (shift) => new Date(Date.now() + shift * 864e5).toISOString().slice(0, 10);
const period = `from=${day(-1)}&to=${day(1)}`;
const items = { orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [] };

before(async () => {
  api = await startServer();
  owner = await api.login();
  const name = `менеджер ${Date.now()}`;
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name, permissionIds: ["calculation", "can_write_orders"] } });
  await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id } });
  manager = await api.login(name, "pass-123");
  managerId = (await models.User.findOne({ where: { name } })).id;
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "PreOrders", "AiUsage", "Setting", "SalesPlan"]) await models[m].destroy({ where: {} });
});

test("продажа из просчёта засчитана автору просчёта; менеджера нельзя подменить", async () => {
  const preOrder = (await api.request("POST", "/pre-orders/create-preorder", {
    token: manager,
    body: { preOrderData: { name: "Просчёт", isDraft: true, isPublic: false, managerId: "hack" }, preOrderMaterials: [], preOrderServices: [], preOrderWorks: [] },
  })).body.preOrder;
  assert.equal(preOrder.managerId, managerId);

  await api.request("PUT", `/pre-orders/update-preorder/${preOrder.id}`, { token: owner, body: { preOrderData: { name: "Просчёт 2", managerId: "hack" } } });
  assert.equal((await models.PreOrders.findByPk(preOrder.id)).managerId, managerId);

  const order = (await api.request("POST", "/orders/create", { token: owner, body: { orderData: { name: "Заказ", managerId: "hack" }, preOrderId: preOrder.id, ...items } })).body.order;
  assert.equal(order.managerId, managerId); // оформил владелец, продажа — автору просчёта

  await api.request("PUT", `/orders/update/${order.id}`, { token: owner, body: { orderData: { name: "Заказ", managerId: "hack" }, ...items } });
  assert.equal((await models.Orders.findByPk(order.id)).managerId, managerId);
});

test("аналитика: выручка без скидки и отменённых, магазины, источники, менеджеры, расход ИИ", async () => {
  const create = async (token, orderData, totals) => {
    const { id } = (await api.request("POST", "/orders/create", { token, body: { orderData, ...items } })).body.order;
    await models.Orders.update(totals, { where: { id } });
  };
  await create(manager, { name: "A", storeAddress: "Космическая", source: "Google" }, { totalPrice: 1000, sale: 100 });
  await create(owner, { name: "B", storeAddress: "Космическая", source: "Instagram" }, { totalPrice: 500 });
  await create(owner, { name: "C", storeAddress: "Центр", source: "Google" }, { totalPrice: 9999, status: "cancelled" });
  await models.AiUsage.create({ userId: managerId, inputTokens: 1, outputTokens: 1, costUsd: 0.05 });
  await models.PreOrders.create({ name: "П", totalPrice: 2000, storeAddress: "Центр", source: "Google", managerId, isDraft: true });

  assert.equal((await api.request("GET", `/owner/analytics?${period}`, { token: manager })).status, 403);
  assert.equal((await api.request("GET", "/owner/analytics?from=x&to=y", { token: owner })).status, 400);
  const { totals, byStore, bySource, byStatus, calculations, managers } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body;

  assert.deepEqual([totals.revenue, totals.orders, totals.avgCheck, totals.aiGenerations, totals.aiCost], [1400, 2, 700, 1, 0.05]);
  assert.deepEqual([totals.received, totals.awaiting, totals.paid], [0, 1400, 0]);
  assert.deepEqual(byStore.map((s) => [s.name, s.revenue]), [["Космическая", 1400]]);
  assert.deepEqual(bySource.map((s) => [s.name, s.orders]), [["Google", 1], ["Instagram", 1]]);
  assert.deepEqual(byStatus.map((s) => [s.name, s.orders, s.revenue]), [["Новый", 2, 1400], ["Отменён", 1, 9999]]);
  assert.deepEqual([calculations.count, calculations.sum, calculations.converted], [1, 2000, 0]);
  assert.deepEqual(calculations.bySource.map((s) => [s.name, s.orders, s.revenue]), [["Google", 1, 2000]]);
  const me = managers.find((m) => m.id === managerId);
  assert.deepEqual([me.orders, me.revenue, me.calculations, me.calculationsSum, me.aiGenerations, me.aiCost], [1, 900, 1, 2000, 1, 0.05]);
  assert.ok(managers.some((m) => m.name.endsWith("(владелец)") && m.revenue === 500));
});

test("настройки: только владелец, мастер-промт меняется и сбрасывается, токен и чаты проверяются", async () => {
  assert.equal((await api.request("PUT", "/owner/settings", { token: manager, body: { masterPrompt: "x" } })).status, 403);

  await api.request("PUT", "/owner/settings", { token: owner, body: { masterPrompt: "Своя сцена" } });
  assert.match(buildPrompt({ hasPlot: false, accessories: [], prompt: "" }), /^Своя сцена/);
  await api.request("PUT", "/owner/settings", { token: owner, body: { masterPrompt: "" } });
  assert.equal((await api.request("GET", "/owner/settings", { token: owner })).body.masterPrompt, BASE_PROMPT);

  assert.equal((await api.request("PUT", "/owner/settings", { token: owner, body: { tokens: { status: "не токен" } } })).status, 400);
  assert.equal((await api.request("PUT", "/owner/settings", { token: owner, body: { allowedChatIds: "abc" } })).status, 400);
  await api.request("PUT", "/owner/settings", { token: owner, body: { allowedChatIds: "123  -456," } });
  assert.equal((await api.request("GET", "/owner/settings", { token: owner })).body.allowedChatIds, "123, -456");
});

test("расход ИИ: цена по токенам gpt-image-2.6", () => {
  assert.equal(costOf({ input_tokens_details: { text_tokens: 1000, image_tokens: 2000 }, output_tokens: 3000 }).toFixed(3), "0.111");
});

test("оплаты: предоплата — первая оплата, «Оплачен полностью» ставится и снимается сам, остаток не превысить", async () => {
  const create = async (orderData, price) => (await api.request("POST", "/orders/create", {
    token: owner, body: { ...items, orderData: { ...orderData, paidAt: "2020-01-01" }, orderServices: [{ name: "Установка", price }] },
  })).body.order;
  const pay = (id, body) => api.request("POST", `/orders/${id}/payments`, { token: owner, body });
  const a = await create({ name: "A", sale: 100, prepayment: 200 }, 1000);
  await create({ name: "B", prepayment: 50 }, 500);
  const c = await create({ name: "C" }, 300);
  await models.Orders.update({ status: "cancelled" }, { where: { id: c.id } });
  assert.deepEqual([a.prepayment, a.pay, a.paidAt], ["200", "700", null]);

  assert.equal((await pay(a.id, { amount: 800 })).status, 409); // больше остатка 700
  assert.equal((await pay(a.id, { amount: 0 })).status, 400);
  assert.equal((await pay(a.id, { amount: 10, method: "btc" })).status, 400);
  assert.equal((await pay(c.id, { amount: 10 })).status, 409);
  assert.equal((await api.request("POST", `/orders/${a.id}/payments`, { token: manager, body: { amount: 1 } })).status, 200); // право писать заказы
  const paid = (await pay(a.id, { amount: "699", method: "card" })).body;
  assert.deepEqual([paid.prepayment, paid.pay, Boolean(paid.paidAt), paid.OrderPayments.length], ["900", "0", true, 3]);

  let { totals } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body;
  assert.deepEqual([totals.revenue, totals.received, totals.awaiting, totals.paid], [1400, 950, 450, 1]);

  // Правка формы не трогает оплаты; выросла сумма — «Оплачен полностью» снимается.
  const update = (price) => api.request("PUT", `/orders/update/${a.id}`, { token: owner, body: { ...items, orderData: { name: "A", sale: 100, prepayment: 0 }, orderServices: [{ name: "Установка", price }] } });
  await update(1000);
  assert.deepEqual([(await models.Orders.findByPk(a.id)).prepayment, Boolean((await models.Orders.findByPk(a.id)).paidAt)], ["900", true]);
  await update(2000);
  const order = await models.Orders.findByPk(a.id);
  assert.deepEqual([order.prepayment, order.pay, order.paidAt], ["900", "1000", null]);

  const first = paid.OrderPayments.find((p) => p.amount === "200"); // перенесённая предоплата
  const after = (await api.request("DELETE", `/orders/${a.id}/payments/${first.id}`, { token: owner })).body;
  assert.deepEqual([after.prepayment, after.OrderPayments.length], ["700", 2]);
  assert.equal((await api.request("DELETE", `/orders/${a.id}/payments/${first.id}`, { token: owner })).status, 404);
  ({ totals } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body);
  assert.deepEqual([totals.received, totals.paid], [750, 0]);
});

test("маржа: сумма заказа минус закупка камня со склада", async () => {
  const stone = await models.Warehouse.create({ name: "Гранит", length: 100, width: 50, thickness: 8, price: 300, quantity: 10, earnings: 0 });
  await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { name: "M" },
    orderMaterials: [{ name: "Гранит", warehouseId: stone.id, price: 500, quantity: 2 }, { name: "Свой камень", isCreatedMenedger: true, price: 100, quantity: 1 }] } });
  const { totals, managers } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body;
  assert.deepEqual([totals.revenue, totals.cost, totals.margin, totals.uncosted], [1100, 600, 500, 1]);
  assert.equal(managers.find((m) => m.id === managerId).margin, 500);
  await models.Warehouse.destroy({ where: { id: stone.id } });
});

test("ссылка клиенту: токен один, страница без входа и без цен", async () => {
  const order = (await api.request("POST", "/orders/create", { token: owner, body: { ...items, orderData: { name: "Памятник", phone: "+380", publicToken: "x" } } })).body.order;
  assert.equal(order.publicToken, null);
  const { token } = (await api.request("POST", `/orders/${order.id}/public-link`, { token: owner })).body;
  assert.match(token, /^[0-9a-f]{32}$/);
  assert.equal((await api.request("POST", `/orders/${order.id}/public-link`, { token: owner })).body.token, token);

  const page = await api.request("GET", `/public/orders/${token}`);
  assert.equal(page.status, 200);
  assert.deepEqual([page.body.name, page.body.statusLabel, page.body.stages[0].done], ["Памятник", "Новый", true]);
  assert.ok(!JSON.stringify(page.body).includes("+380") && !("totalPrice" in page.body));
  assert.equal((await api.request("GET", "/public/orders/abc")).status, 404);
});

test("застрявшие: дольше порога в одном статусе; смена статуса сбрасывает; сводка раз в день", async () => {
  const { sendStuckDigest } = require("../src/services/stuckOrders");
  const order = (await api.request("POST", "/orders/create", { token: owner, body: { ...items, orderData: { name: "Долгий" } } })).body.order;
  await models.Orders.update({ statusChangedAt: new Date(Date.now() - 10 * 864e5) }, { where: { id: order.id } });

  let { stuck } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body;
  assert.deepEqual(stuck.map((o) => [o.name, o.days, o.status]), [["Долгий", 10, "Новый"]]);
  assert.equal(await sendStuckDigest(new Date("2031-05-05T05:00:00Z")), false); // 8:00 по Киеву — рано
  assert.equal(await sendStuckDigest(new Date("2031-05-05T07:00:00Z")), true);
  assert.equal(await sendStuckDigest(new Date("2031-05-05T15:00:00Z")), false); // уже отправлена

  await api.request("PUT", "/orders/change-status-order", { token: owner, body: { orderId: order.id, statuses: ["new", "layout"], name: "Долгий" } });
  ({ stuck } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body);
  assert.equal(stuck.length, 0);

  assert.equal((await api.request("PUT", "/owner/settings", { token: owner, body: { stuckDays: 0 } })).status, 400);
  await api.request("PUT", "/owner/settings", { token: owner, body: { stuckDays: 3 } });
  assert.equal((await api.request("GET", "/owner/settings", { token: owner })).body.stuckDays, 3);
  await api.request("PUT", "/owner/settings", { token: owner, body: { stuckDays: 7 } });
});

test("отказ по просчёту: причина из списка, в аналитике по причинам; заказ из просчёта — не отказ", async () => {
  const create = async () => (await api.request("POST", "/pre-orders/create-preorder", {
    token: manager, body: { preOrderData: { name: "П", isDraft: true, totalPrice: 900, rejectReason: "hack" }, preOrderMaterials: [], preOrderServices: [], preOrderWorks: [] },
  })).body.preOrder;
  const p = await create();
  assert.equal(p.rejectReason ?? null, null);
  assert.deepEqual((await api.request("GET", "/pre-orders/reject-reasons", { token: manager })).body.reasons[0], "Дорого");

  const r = await api.request("PUT", `/pre-orders/reject/${p.id}`, { token: manager, body: { reason: "Дорого", comment: "нашёл дешевле" } });
  assert.deepEqual([r.status, r.body.rejectReason, Boolean(r.body.rejectedAt)], [200, "Дорого", true]);
  let { calculations } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body;
  assert.deepEqual([calculations.rejected, calculations.byReason.map((x) => [x.name, x.orders, x.revenue])], [1, [["Дорого", 1, 900]]]);

  await api.request("PUT", `/pre-orders/reject/${p.id}`, { token: manager, body: { reason: "" } });
  ({ calculations } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body);
  assert.equal(calculations.rejected, 0);

  const q = await create();
  await api.request("POST", "/orders/create", { token: owner, body: { ...items, orderData: { name: "З" }, preOrderId: q.id } });
  assert.equal((await api.request("PUT", `/pre-orders/reject/${q.id}`, { token: manager, body: { reason: "Дорого" } })).status, 409);

  await api.request("PUT", "/owner/settings", { token: owner, body: { rejectReasons: ["Цена", " Цена ", "Сроки"] } });
  assert.deepEqual((await api.request("GET", "/pre-orders/reject-reasons", { token: manager })).body.reasons, ["Цена", "Сроки"]);
});

test("план продаж: менеджеру и магазину, факт — сумма заказов месяца", async () => {
  const month = new Date().toISOString().slice(0, 7);
  const store = await models.Stores.create({ name: `Магазин ${Date.now()}` });
  await api.request("POST", "/orders/create", { token: owner, body: { ...items, orderData: { name: "P", storeAddress: store.name }, orderServices: [{ name: "Работа", price: 1200 }] } });

  const put = (body) => api.request("PUT", "/owner/analytics/plan", { token: owner, body: { month, ...body } });
  assert.equal((await put({ kind: "x", key: "a", amount: 1 })).status, 400);
  assert.equal((await api.request("PUT", "/owner/analytics/plan", { token: manager, body: { month, kind: "store", key: "a", amount: 1 } })).status, 403);
  await put({ kind: "store", key: store.name, amount: "4 000" });
  await put({ kind: "manager", key: managerId, amount: 1000 });
  await put({ kind: "manager", key: managerId, amount: 2000 });

  let plan = (await api.request("GET", `/owner/analytics/plan?month=${month}`, { token: owner })).body;
  const s = plan.stores.find((x) => x.key === store.name);
  assert.deepEqual([s.plan, s.fact], [4000, 1200]);
  assert.equal(plan.managers.find((m) => m.key === managerId).plan, 2000);

  await put({ kind: "store", key: store.name, amount: 0 });
  plan = (await api.request("GET", `/owner/analytics/plan?month=${month}`, { token: owner })).body;
  assert.equal(plan.stores.find((x) => x.key === store.name).plan, 0);
  assert.equal((await api.request("GET", "/owner/analytics/plan?month=2026-13", { token: owner })).status, 400);
  await store.destroy();
});
