const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, token;
const stone = { name: "Мрамор тест", length: "80", width: "40", thickness: "5", price: "500" };
const orderData = { name: "Памятник", storeAddress: "Тестовый магазин", first_name: "Иван" };

const stock = async () => (await models.Warehouse.findOne({ where: { name: stone.name } })).quantity;
const deficitMaterial = () => models.Materials.findOne({ where: { name: stone.name } });
const customMaterial = (name) => models.Materials.findOne({ where: { name } });

const createOrder = async (orderMaterials) =>
  (await api.request("POST", "/orders/create", { token, body: { orderData, orderMaterials, orderDeads: [], orderWorks: [], orderServices: [] } })).body.order;
const updateOrder = (id, orderMaterials) =>
  api.request("PUT", `/orders/update/${id}`, { token, body: { orderData, orderMaterials, orderDeads: [], orderWorks: [], orderServices: [] } });
const deleteOrder = (id) => api.request("DELETE", `/orders/remove-order/${id}`, { token });

let warehouseId;
before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "Materials", "Warehouse"]) await models[m].destroy({ where: {} });
  warehouseId = (await models.Warehouse.create({ ...stone, quantity: 10 })).id;
});

const fromStock = (quantity) => [{ ...stone, warehouseId, quantity }];

test("создание заказа списывает со склада", async () => {
  await createOrder(fromStock(3));
  assert.equal(await stock(), 7);
});

test("правка количества пересчитывает склад", async () => {
  const order = await createOrder(fromStock(3));
  await updateOrder(order.id, fromStock(5));
  assert.equal(await stock(), 5);
});

test("убрать все материалы из заказа → вернулись на склад", async () => {
  const order = await createOrder(fromStock(3));
  await updateOrder(order.id, []);
  assert.equal(await stock(), 10);
});

test("удаление заказа возвращает склад как был", async () => {
  const order = await createOrder(fromStock(4));
  await deleteOrder(order.id);
  assert.equal(await stock(), 10);
});

test("нехватка на складе → дефицит в «заказ материалов», после удаления заказа — убран", async () => {
  const order = await createOrder(fromStock(13));
  assert.equal(await stock(), 0);
  assert.equal((await deficitMaterial()).quantity, 3);

  await deleteOrder(order.id);
  assert.equal(await stock(), 10);
  assert.equal(await deficitMaterial(), null);
});

test("кастомный материал в двух заказах — количества суммируются, правка не накручивает", async () => {
  const custom = (quantity) => [{ name: "Плитка под заказ", quantity, isCreatedMenedger: true }];
  const a = await createOrder(custom(2));
  await createOrder(custom(3));
  assert.equal((await customMaterial("Плитка под заказ")).quantity, 5);

  await updateOrder(a.id, custom(2));
  assert.equal((await customMaterial("Плитка под заказ")).quantity, 5);

  await deleteOrder(a.id);
  assert.equal((await customMaterial("Плитка под заказ")).quantity, 3);
});
