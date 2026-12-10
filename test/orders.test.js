const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, token;
const body = (orderData) => ({ orderData, orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [] });
const create = (storeAddress) => api.request("POST", "/orders/create", { token, body: body({ name: "Заказ", storeAddress }) });

before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(() => models.Orders.destroy({ where: {} }));

test("10 параллельных заказов одного магазина → 10 разных номеров", async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => create("Магазин Север")));
  const numbers = results.map((r) => r.body.order?.order_number);
  assert.equal(new Set(numbers).size, 10, JSON.stringify(numbers));
});

test("магазины с одинаковыми первыми буквами не дают одинаковых номеров", async () => {
  const a = await create("Магазин Север");
  const b = await create("Магазин Юг");
  assert.notEqual(a.body.order.order_number, b.body.order.order_number);
});

test("номер заказа с клиента не принимается", async () => {
  const res = await api.request("POST", "/orders/create", { token, body: body({ name: "X", storeAddress: "Магазин", order_number: "hack-1" }) });
  assert.notEqual(res.body.order.order_number, "hack-1");
});

test("неизвестный статус → 400", async () => {
  const order = (await create("Магазин")).body.order;
  const res = await api.request("PUT", "/orders/change-status-order", { token, body: { orderId: order.id, statuses: ["new", "drop_table"], name: "X" } });
  assert.equal(res.status, 400);
});

test("заказ в 01:00 по Киеву попадает в свой день", async () => {
  const order = (await create("Магазин")).body.order;
  // 2026-03-10 01:00 Киев = 2026-03-09 23:00 UTC
  await models.Orders.update({ createdAt: new Date("2026-03-09T23:00:00Z") }, { where: { id: order.id }, silent: true });
  const day = await api.request("GET", "/orders?startDate=2026-03-10&endDate=2026-03-10", { token });
  assert.equal(day.body.totalOrders, 1);
  const prev = await api.request("GET", "/orders?startDate=2026-03-09&endDate=2026-03-09", { token });
  assert.equal(prev.body.totalOrders, 0);
});

test("список и итоги одновременно учитывают поиск, источник и статус", async () => {
  for (const [first_name, source, status, totalPrice] of [
    ["Ирина", "Google", "layout", 200],
    ["Ирина", "Google", "new", 400],
    ["Ирина", "Instagram", "layout", 500],
    ["Ольга", "Google", "layout", 600],
  ]) await models.Orders.create({ order_number: `filter-${totalPrice}`, first_name, source, status, totalPrice });

  const query = "?" + new URLSearchParams({ search: "Ирина", source: "Google", status: "layout" });
  const list = await api.request("GET", `/orders${query}`, { token });
  const totals = await api.request("GET", `/orders/calc-orders${query}`, { token });
  assert.deepEqual(list.body.orders.map((order) => order.order_number), ["filter-200"]);
  assert.deepEqual(totals.body, { totalOrders: 1, totalSum: 200 });
});

test("последняя страница предзаказов без повторов", async () => {
  await models.PreOrders.destroy({ where: {} });
  for (let i = 0; i < 15; i++) await models.PreOrders.create({ name: `П${i}`, isDraft: true });
  const p1 = await api.request("GET", "/pre-orders?page=1&per_page=10", { token });
  const p2 = await api.request("GET", "/pre-orders?page=2&per_page=10", { token });
  const ids = [...p1.body.orders, ...p2.body.orders].map((o) => o.id);
  assert.equal(p2.body.orders.length, 5);
  assert.equal(new Set(ids).size, 15);
});

test("неизвестный статус фильтра предзаказов → 400", async () => {
  assert.equal((await api.request("GET", "/pre-orders?status=password", { token })).status, 400);
});

test("удалить из S3 можно только несохранённое фото из uploads/", async () => {
  assert.equal((await api.request("DELETE", "/orders/delete-from-s3?fileKey=../secret", { token })).status, 400);
  const order = (await create("Магазин")).body.order;
  await models.OrderPhotoLinks.create({ parentId: order.id, url: "u", fileKey: "uploads/saved.jpg" });
  assert.equal((await api.request("DELETE", "/orders/delete-from-s3?fileKey=uploads/saved.jpg", { token })).status, 400);
});
