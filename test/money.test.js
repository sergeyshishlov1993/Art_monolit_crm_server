const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { Sequelize } = require("sequelize");
const { startServer } = require("./helpers");
const { models, sequelize } = require("../src/models");
const migration = require("../migrations/20261210000400-money-decimal");

let api, token;
const get = async (path) => (await api.request("GET", path, { token })).body;
const post = (path, body) => api.request("POST", path, { token, body });
const order = (price, orderData = {}) =>
  post("/orders/create", { orderData: { name: "Деньги", storeAddress: "Магазин", ...orderData }, orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [{ name: "Услуга", price }] });

before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "Defective", "Arrival", "Warehouse"]) await models[m].destroy({ where: {} });
});

test("деньги: ввод с пробелами и запятой сохраняется числом, пусто → null, не число → 400", async () => {
  assert.equal((await post("/warehouse/create", { item: { name: "Гранит деньги", price: "1 000,50", priceM2: "" } })).status, 201);
  const item = (await get("/warehouse")).warehouse.find((w) => w.name === "Гранит деньги");
  assert.equal(item.price, "1000.5");
  assert.equal(item.priceM2, null);
  assert.equal((await post("/warehouse/create", { item: { name: "Мусор", price: "abc" } })).status, 400);
  assert.equal((await post("/warehouse/create", { item: { name: "Много", price: "99999999999" } })).status, 400);
  assert.equal((await post("/warehouse/create", { item: { name: "Предел", price: "9 999 999 999,99" } })).status, 201);
});

test("деньги: цена и скидка с 3 знаками — итог из тех же копеек, что сохранены в позициях", async () => {
  const res = await order("10.555", { sale: "2.555" });
  const saved = (await get(`/orders/${res.body.order.id}`)).order;
  assert.deepEqual(
    [saved.OrderServices[0].price, saved.totalPrice, saved.sale, saved.pay],
    ["10.56", "10.56", "2.56", "8"]
  );
});

test("деньги: итог заказов считается точно (0.1 + 0.2 = 0.3)", async () => {
  await order("0.1");
  await order("0.2");
  const { totalSum } = await get("/orders/calc-orders");
  assert.equal(Number(totalSum), 0.3);
});

test("миграция денег: чистит пробелы/запятые/пустые, на не-числе останавливается и ничего не меняет", async () => {
  const qi = sequelize.getQueryInterface();
  const value = async (id) => (await sequelize.query("SELECT price, priceM2 FROM Warehouses WHERE id = ?", { replacements: [id], type: "SELECT" }))[0];
  const insert = (id, price, priceM2) =>
    sequelize.query("INSERT INTO Warehouses (id, name, price, priceM2, createdAt, updatedAt) VALUES (?, 'm', ?, ?, NOW(), NOW())", { replacements: [id, price, priceM2] });

  await migration.down(qi, Sequelize);
  try {
    await insert("a", "1 000,50", "");
    await insert("b", "500 грн", "10");
    await assert.rejects(migration.up(qi, Sequelize), /Warehouses\.price id=b: "500 грн"/);
    assert.equal((await value("a")).price, "1 000,50"); // остановилась до изменений

    await sequelize.query("UPDATE Warehouses SET price = '500' WHERE id = 'b'");
  } finally {
    await migration.up(qi, Sequelize);
  }
  assert.deepEqual(await value("a"), { price: "1000.50", priceM2: null });
  assert.deepEqual(await value("b"), { price: "500.00", priceM2: "10.00" });
});
