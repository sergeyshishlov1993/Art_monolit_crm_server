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
const archiveOrder = (id) => api.request("PUT", `/orders/archive/${id}`, { token });
const restoreOrder = (id) => api.request("PUT", `/orders/restore/${id}`, { token });

let warehouseId;
before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "Materials", "Arrival", "Warehouse"]) await models[m].destroy({ where: {} });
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

test("архив сохраняет заказ, освобождает материалы и при восстановлении заново учитывает склад", async () => {
  const special = { name: "Плитка из заказа", quantity: 2, price: "70", isCreatedMenedger: true };
  const order = await createOrder([...fromStock(4), special]);
  const photo = await models.OrderPhotoLinks.create({ parentId: order.id, fileKey: "uploads/archive.jpg", url: "https://example.test/archive.jpg" });
  assert.equal(await stock(), 6);
  assert.equal((await customMaterial(special.name)).quantity, 2);

  for (const result of await Promise.all([archiveOrder(order.id), archiveOrder(order.id)])) assert.equal(result.status, 200);
  assert.equal(await stock(), 10);
  assert.equal(await customMaterial(special.name), null);
  assert.equal((await api.request("GET", "/orders", { token })).body.totalOrders, 0);
  assert.equal((await api.request("GET", "/orders/calc-orders", { token })).body.totalOrders, 0);
  const archived = (await api.request("GET", "/orders?archived=true", { token })).body.orders;
  assert.equal(archived[0].id, order.id);
  assert.ok(archived[0].archivedAt);
  assert.equal(archived[0].OrderPhotoLinks[0].id, photo.id);
  assert.equal(archived[0].OrderMaterials.length, 2);
  assert.equal((await updateOrder(order.id, [])).status, 409);
  assert.equal((await api.request("PUT", "/orders/change-status-order", { token, body: { orderId: order.id, statuses: ["layout"] } })).status, 409);

  await createOrder(fromStock(8));
  for (const result of await Promise.all([restoreOrder(order.id), restoreOrder(order.id)])) assert.equal(result.status, 200);
  assert.equal(await stock(), 0);
  assert.equal((await deficitMaterial()).quantity, 2);
  assert.equal((await customMaterial(special.name)).quantity, 2);
  const restored = (await api.request("GET", `/orders/${order.id}`, { token })).body.order;
  assert.equal(restored.archivedAt, null);
  assert.equal(restored.order_number, order.order_number);
  assert.equal(restored.status, order.status);
  assert.deepEqual(restored.OrderMaterials.map((row) => row.id).sort(), archived[0].OrderMaterials.map((row) => row.id).sort());
});

test("архивация и восстановление завершённого заказа не двигают израсходованные материалы", async () => {
  const order = await createOrder(fromStock(4));
  const completed = await api.request("PUT", "/orders/change-status-order", { token, body: { orderId: order.id, statuses: ["completed"] } });
  assert.equal(completed.status, 200);
  assert.equal((await archiveOrder(order.id)).status, 200);
  assert.equal(await stock(), 6);
  assert.equal((await restoreOrder(order.id)).status, 200);
  assert.equal(await stock(), 6);
  assert.equal((await models.Orders.findByPk(order.id)).status, "completed");
});

test("если позиция исчезла со склада, заказ остаётся в архиве и резерв откатывается", async () => {
  const second = await models.Warehouse.create({ ...stone, name: "Вторая позиция", quantity: 3 });
  const order = await createOrder([...fromStock(4), { ...stone, name: second.name, warehouseId: second.id, quantity: 1 }]);
  assert.equal((await archiveOrder(order.id)).status, 200);
  await second.destroy();
  assert.equal((await restoreOrder(order.id)).status, 409);
  assert.ok((await models.Orders.findByPk(order.id)).archivedAt);
  assert.equal(await stock(), 10);
});

test("нехватка на складе → дефицит в «заказ материалов», после архивации — убран", async () => {
  const order = await createOrder(fromStock(13));
  assert.equal(await stock(), 0);
  assert.equal((await deficitMaterial()).quantity, 3);

  await archiveOrder(order.id);
  assert.equal(await stock(), 10);
  assert.equal(await deficitMaterial(), null);
  await models.Arrival.create({ ...stone, materialId: warehouseId, quantity: 3 });
  assert.equal((await api.request("POST", "/arrival/transfer-to-warehouse", { token })).status, 200);
  assert.equal(await stock(), 13);
});

test("кастомный материал в двух заказах — количества суммируются, правка не накручивает", async () => {
  const custom = (quantity) => [{ name: "Плитка под заказ", quantity, isCreatedMenedger: true }];
  const a = await createOrder(custom(2));
  await createOrder(custom(3));
  assert.equal((await customMaterial("Плитка под заказ")).quantity, 5);

  await updateOrder(a.id, custom(2));
  assert.equal((await customMaterial("Плитка под заказ")).quantity, 5);

  await archiveOrder(a.id);
  assert.equal((await customMaterial("Плитка под заказ")).quantity, 3);
});

const rowsOf = async (name) => (await models.Materials.findAll({ where: { name } })).map((m) => m.quantity).sort();
const manualRow = (name, quantity) =>
  api.request("POST", "/materials/create", { token, body: { materialsData: { ...stone, name, quantity } } });
const toWarehouse = async () => {
  await api.request("POST", "/materials/transfer-to-arrival", { token });
  await api.request("POST", "/arrival/transfer-to-warehouse", { token });
};

test("дефицит не сливается с ручной строкой того же камня; архивация снимает только дефицит", async () => {
  await manualRow(stone.name, 2);
  const order = await createOrder(fromStock(13));
  assert.deepEqual(await rowsOf(stone.name), [2, 3]);

  await archiveOrder(order.id);
  assert.deepEqual(await rowsOf(stone.name), [2]);
});

test("кастомный материал не трогает ручную строку с тем же названием", async () => {
  await manualRow("Плитка под заказ", 4);
  const order = await createOrder([{ ...stone, name: "Плитка под заказ", quantity: 2, isCreatedMenedger: true }]);
  assert.deepEqual(await rowsOf("Плитка под заказ"), [2, 4]);

  await archiveOrder(order.id);
  assert.deepEqual(await rowsOf("Плитка под заказ"), [4]);
});

test("пришедшие кастомная и ручная строки уходят из заказа материалов, повторно в приход не попадают", async () => {
  await createOrder([{ name: "Плитка под заказ", quantity: 2, isCreatedMenedger: true }]);
  await manualRow("Гранит вручную", 3);
  await toWarehouse();

  assert.equal(await models.Materials.count(), 0);
  assert.equal((await api.request("POST", "/materials/transfer-to-arrival", { token })).status, 404);
});

test("пришло меньше, чем заказано вручную — в строке остаётся разница", async () => {
  await manualRow("Гранит вручную", 5);
  await api.request("POST", "/materials/transfer-to-arrival", { token });
  await models.Arrival.update({ quantity: 2 }, { where: {} });
  await api.request("POST", "/arrival/transfer-to-warehouse", { token });

  assert.deepEqual(await rowsOf("Гранит вручную"), [3]);
});

const own = (quantity, name = "Плитка под заказ") => ({ name, quantity, price: "70", isCreatedMenedger: true });
const cancelOrder = (id) => api.request("PUT", "/orders/change-status-order", { token, body: { orderId: id, statuses: ["cancelled"], name: "Тест" } });
const accept = () => api.request("POST", "/arrival/transfer-to-warehouse", { token });
// Всё про свой материал: в «Материалах», в «Приходе», на складе, ещё не приехало по заказам
const where = async (name = "Плитка под заказ") => {
  const sum = async (model) => (await models[model].findAll({ where: { name } })).reduce((s, r) => s + r.quantity, 0);
  const rows = await models.OrderMaterials.findAll({ where: { name }, include: { model: models.Orders, required: true }, order: [[models.Orders, "order_number", "ASC"]] });
  return { ordered: await sum("Materials"), arrival: await sum("Arrival"), stock: await sum("Warehouse"), waiting: rows.map((r) => r.deficit) };
};

test("свой материал после прихода остаётся за заказом, на склад идёт только лишнее", async () => {
  await createOrder([own(2)]);
  await createOrder([own(3)]);
  await api.request("POST", "/materials/transfer-to-arrival", { token });
  await models.Arrival.update({ quantity: 4 }, { where: {} });
  await accept();
  assert.deepEqual(await where(), { ordered: 1, arrival: 0, stock: 0, waiting: [0, 1] });
  assert.equal(await models.Warehouse.count({ where: { name: "Плитка под заказ" } }), 0);

  await api.request("POST", "/materials/transfer-to-arrival", { token });
  await models.Arrival.update({ quantity: 3 }, { where: {} });
  await accept();
  assert.deepEqual(await where(), { ordered: 0, arrival: 0, stock: 2, waiting: [0, 0] });
});

test("правка заказа после прихода не заказывает материал заново; лишнее — в приход", async () => {
  const order = await createOrder([own(3)]);
  await toWarehouse();
  await updateOrder(order.id, [own(3)]);
  assert.deepEqual(await where(), { ordered: 0, arrival: 0, stock: 0, waiting: [0] });
  await updateOrder(order.id, [own(5)]);
  assert.deepEqual(await where(), { ordered: 2, arrival: 0, stock: 0, waiting: [2] });
  await updateOrder(order.id, [own(1)]);
  assert.deepEqual(await where(), { ordered: 0, arrival: 2, stock: 0, waiting: [0] });
  await updateOrder(order.id, []);
  assert.deepEqual(await where(), { ordered: 0, arrival: 3, stock: 0, waiting: [] });
  await accept();
  assert.equal((await where()).stock, 3);
});

test("правка заказа не теряет размеры и строку, поправленные в «Материалах»", async () => {
  const order = await createOrder([own(2)]);
  const row = await customMaterial("Плитка под заказ");
  await row.update({ length: "60", name: "Плитка 60" });
  await updateOrder(order.id, [own(3)]);
  await row.reload();
  assert.deepEqual([row.quantity, row.length, await models.Materials.count()], [3, "60", 1]);
  await cancelOrder(order.id);
  assert.equal(await models.Materials.count(), 0);
});

test("отмена: не приехавшее уходит из «Материалов», приехавшее — в «Приход» с пометкой", async () => {
  const order = await createOrder([own(5)]);
  await api.request("POST", "/materials/transfer-to-arrival", { token });
  await models.Arrival.update({ quantity: 2 }, { where: {} });
  await accept();
  await cancelOrder(order.id);
  assert.deepEqual(await where(), { ordered: 0, arrival: 2, stock: 0, waiting: [3] });
  assert.equal((await models.Arrival.findOne()).note, `Из отменённого заказа №${order.order_number.toUpperCase()}`);
  await accept();
  assert.equal((await where()).stock, 2);
});

test("архив отдаёт приехавшее в «Приход», возврат из архива забирает его обратно", async () => {
  const order = await createOrder([own(2)]);
  await toWarehouse();
  await archiveOrder(order.id);
  assert.deepEqual(await where(), { ordered: 0, arrival: 2, stock: 0, waiting: [0] });
  await restoreOrder(order.id);
  assert.deepEqual(await where(), { ordered: 0, arrival: 0, stock: 0, waiting: [0] });

  // Камень уже внесли на склад — при возврате заказывается заново
  await archiveOrder(order.id);
  await accept();
  await restoreOrder(order.id);
  assert.deepEqual(await where(), { ordered: 2, arrival: 0, stock: 2, waiting: [2] });
});

test("миграция связывает старые заказы со строками «Материалов»", async () => {
  const migration = require("../migrations/20261227000000-order-own-materials");
  const { sequelize } = models.Orders;
  await createOrder([own(1, "Приехало")]);
  await createOrder([own(2)]);
  await models.Materials.destroy({ where: { name: "Приехало" } });
  await models.Materials.update({ length: "60" }, { where: {} });
  const qi = sequelize.getQueryInterface();
  await migration.down(qi, sequelize.constructor);
  await migration.up(qi, sequelize.constructor);
  assert.deepEqual((await where()).waiting, [2]);
  assert.deepEqual((await where("Приехало")).waiting, [0]);
  assert.equal((await models.OrderMaterials.findOne({ where: { name: "Плитка под заказ" } })).materialId, (await customMaterial("Плитка под заказ")).id);
});
