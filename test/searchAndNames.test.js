const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, token;
const call = (method, path, body) => api.request(method, path, { token, body });
const order = (orderData) => call("POST", "/orders/create", { orderData, orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [] });
const person = { first_name: "Ірина", second_name: "Мельник", phone: "+380(50)-123-45-67", name: "Заказ", storeAddress: "Поиск 1" };

before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "PreOrders", "SalesPlan", "Stores"]) await models[m].destroy({ where: {} });
});

test("поиск заказов и просчётов: имя с фамилией в любом порядке и телефон цифрами", async () => {
  await order(person);
  await order({ ...person, first_name: "Ірина", second_name: "Ткач", phone: "+380(67)-000-00-00" });
  await call("POST", "/pre-orders/create-preorder", { preOrderData: person });
  for (const [search, orders, calcs] of [
    ["Ірина Мельник", 1, 1], ["Мельник Ірина", 1, 1], ["Ірина", 2, 1], ["0501234567", 1, 1], ["+380501234567", 1, 1], ["050 123 45 67", 1, 1],
    ["+380(50)-123-45-67", 1, 1], ["по-1", 1, 0], ["Ірина Коваль", 0, 0], ["0991112233", 0, 0],
  ]) {
    const query = new URLSearchParams({ search });
    assert.equal((await call("GET", `/orders?${query}`)).body.totalOrders, orders, `заказы: ${search}`);
    assert.equal((await call("GET", `/orders/calc-orders?${query}`)).body.totalOrders, orders, `итог: ${search}`);
    assert.equal((await call("GET", `/pre-orders?${query}`)).body.totalOrders, calcs, `просчёты: ${search}`);
  }
});

test("новое название магазина получают сотрудники, заказы, просчёты и план", async () => {
  const store = (await call("POST", "/owner/create-store", { name: "Поиск 1" })).body.stores;
  const user = (await call("POST", "/owner/create-user", { name: "из Поиска", password: "pass-123", address: "Поиск 1" })).body.user;
  const { id } = (await order(person)).body.order;
  await call("POST", "/pre-orders/create-preorder", { preOrderData: person });
  await models.SalesPlan.create({ month: "2026-12", kind: "store", targetKey: "Поиск 1", amount: 5 });

  assert.equal((await call("PUT", `/owner/update-store/${store.id}`, { name: "Поиск 2" })).status, 200);
  assert.equal((await models.User.findByPk(user.id)).address, "Поиск 2");
  assert.equal((await models.Orders.findByPk(id)).storeAddress, "Поиск 2");
  assert.equal((await models.PreOrders.findOne()).storeAddress, "Поиск 2");
  assert.equal((await models.SalesPlan.findOne()).targetKey, "Поиск 2");
});

test("имена сотрудников и магазинов не повторяются", async () => {
  const store = (await call("POST", "/owner/create-store", { name: "Юг-1" })).body.stores;
  await call("POST", "/owner/create-store", { name: "Юг-2" });
  assert.equal((await call("POST", "/owner/create-store", { name: "Юг-1" })).status, 409);
  assert.equal((await call("PUT", `/owner/update-store/${store.id}`, { name: "Юг-2" })).status, 409);
  assert.equal((await call("PUT", `/owner/update-store/${store.id}`, { name: "Юг-1", phone: "1" })).status, 200);

  const { user } = (await call("POST", "/owner/create-user", { name: "Двойник", password: "pass-123" })).body;
  await call("POST", "/owner/create-user", { name: "Двойник 2", password: "pass-123" });
  assert.equal((await call("POST", "/owner/create-user", { name: "Двойник", password: "pass-123" })).status, 409);
  assert.equal((await call("PUT", `/owner/update-user/${user.id}`, { name: "Двойник 2" })).status, 409);
  assert.equal((await call("PUT", `/owner/update-user/${user.id}`, { name: "Двойник", address: "Юг-1" })).status, 200);
});

test("заказ не остаётся без статуса, длинный текст — понятная ошибка", async () => {
  const { id } = (await order(person)).body.order;
  const empty = await call("PUT", "/orders/change-status-order", { orderId: id, statuses: [], name: "Заказ" });
  assert.deepEqual([empty.status, empty.body.message], [400, "У заказа должен остаться хотя бы один статус"]);

  const long = await order({ ...person, first_name: "я".repeat(256) });
  assert.deepEqual([long.status, long.body.message], [400, "Имя: слишком длинный текст"]);
  const update = await call("PUT", `/orders/update/${id}`, { orderData: { ...person, address: "я".repeat(256) }, orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [] });
  assert.deepEqual([update.status, update.body.message], [400, "Адрес: слишком длинный текст"]);
});
