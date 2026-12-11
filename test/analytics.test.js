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
  for (const m of ["Orders", "PreOrders", "AiUsage", "Setting"]) await models[m].destroy({ where: {} });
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

test("расход ИИ: цена по токенам gpt-image-2", () => {
  assert.equal(costOf({ input_tokens_details: { text_tokens: 1000, image_tokens: 2000 }, output_tokens: 3000 }).toFixed(3), "0.111");
});

test("«Оплачен»: получено — предоплата, а у оплаченных вся сумма; отменённый не отмечается", async () => {
  const create = async (orderData, totals) => {
    const { id } = (await api.request("POST", "/orders/create", { token: owner, body: { orderData: { ...orderData, paidAt: "2020-01-01" }, ...items } })).body.order;
    await models.Orders.update(totals, { where: { id } });
    return id;
  };
  const a = await create({ name: "A" }, { totalPrice: 1000, sale: 100, prepayment: 200 });
  await create({ name: "B" }, { totalPrice: 500, prepayment: 50 });
  const c = await create({ name: "C" }, { totalPrice: 300, status: "cancelled" });
  assert.equal((await models.Orders.findByPk(a)).paidAt, null); // при создании не задаётся

  assert.equal((await api.request("PUT", `/orders/paid/${a}`, { token: owner, body: { paid: true } })).status, 200);
  assert.equal((await api.request("PUT", `/orders/paid/${c}`, { token: owner, body: { paid: true } })).status, 409);
  let { totals } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body;
  assert.deepEqual([totals.revenue, totals.received, totals.awaiting, totals.paid], [1400, 950, 450, 1]);

  await api.request("PUT", `/orders/paid/${a}`, { token: owner, body: { paid: false } });
  ({ totals } = (await api.request("GET", `/owner/analytics?${period}`, { token: owner })).body);
  assert.deepEqual([totals.received, totals.paid], [250, 0]);
});
