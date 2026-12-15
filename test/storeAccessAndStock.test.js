const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, owner, shopA, shopB, workshop, remover;
const stone = { name: "Габбро тест", length: "120", width: "60", thickness: "8", price: "700" };
const body = (orderData, extra = {}) => ({ orderData, orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [], ...extra });
const create = (token, orderData, extra) => api.request("POST", "/orders/create", { token, body: body(orderData, extra) });
const setStatus = (token, orderId, statuses) =>
  api.request("PUT", "/orders/change-status-order", { token, body: { orderId, statuses, name: "Заказ" } });
const stock = async (id) => (await models.Warehouse.findByPk(id)).quantity;

async function user(name, address, permissionIds) {
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: `роль ${name}`, permissionIds } });
  await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id, address } });
  return api.login(name, "pass-123");
}

before(async () => {
  api = await startServer();
  owner = await api.login();
  const manager = ["orders", "can_write_orders", "calculation"];
  shopA = await user("менеджер А", "Магазин А", manager);
  shopB = await user("менеджер Б", "Магазин Б", manager);
  workshop = await user("цех", null, manager);
  remover = await user("старший А", "Магазин А", [...manager, "can_delete_orders"]);
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "PreOrders", "Materials", "Warehouse", "Arrival"]) await models[m].destroy({ where: {} });
});

// --- Доступ по магазину ---

test("заказ получает магазин автора, а не присланный", async () => {
  const order = (await create(shopA, { name: "Заказ", storeAddress: "Магазин Б" })).body.order;
  assert.equal(order.storeAddress, "Магазин А");
});

test("чужой магазин: заказа нет в списке и итогах, открыть/править/сменить статус — 404", async () => {
  const order = (await create(shopA, { name: "Заказ" })).body.order;

  const list = await api.request("GET", "/orders?storeAddress=Магазин А", { token: shopB });
  assert.equal(list.body.orders.length, 0);
  assert.equal((await api.request("GET", "/orders/calc-orders", { token: shopB })).body.totalOrders, 0);
  assert.equal((await api.request("GET", `/orders/${order.id}`, { token: shopB })).status, 404);
  assert.equal((await api.request("PUT", `/orders/update/${order.id}`, { token: shopB, body: body({ name: "Чужой" }) })).status, 404);
  assert.equal((await setStatus(shopB, order.id, ["new", "layout"])).status, 404);
  assert.equal((await models.Orders.findByPk(order.id)).name, "Заказ");
});

test("правка владельцем или цехом не меняет магазин заказа", async () => {
  const order = (await create(shopA, { name: "Заказ" })).body.order;
  for (const token of [owner, workshop, shopA]) {
    const res = await api.request("PUT", `/orders/update/${order.id}`, { token, body: body({ name: "Правка", storeAddress: "Все магазины" }) });
    assert.equal(res.status, 200);
    assert.equal((await models.Orders.findByPk(order.id)).storeAddress, "Магазин А");
  }
  assert.equal((await api.request("GET", `/orders/${order.id}`, { token: shopA })).status, 200);
});

test("свой магазин, цех без магазина и владелец видят заказ", async () => {
  const order = (await create(shopA, { name: "Заказ" })).body.order;
  for (const token of [shopA, workshop, owner]) {
    assert.equal((await api.request("GET", `/orders/${order.id}`, { token })).status, 200);
    assert.equal((await api.request("GET", "/orders", { token })).body.orders.length, 1);
  }
});

test("просчёты: чужой магазин не видит, не открывает и не переводит в заказ", async () => {
  const created = await api.request("POST", "/pre-orders/create-preorder", {
    token: shopA,
    body: { preOrderData: { name: "Просчёт", storeAddress: "Магазин Б", isDraft: true } },
  });
  const preOrder = created.body.preOrder;
  assert.equal(preOrder.storeAddress, "Магазин А");

  assert.equal((await api.request("GET", "/pre-orders", { token: shopB })).body.orders.length, 0);
  assert.equal((await api.request("GET", `/pre-orders/${preOrder.id}`, { token: shopB })).status, 404);
  assert.equal((await api.request("DELETE", `/pre-orders/remove-order/${preOrder.id}`, { token: shopB })).status, 404);
  assert.equal((await create(shopB, { name: "Заказ" }, { preOrderId: preOrder.id })).status, 404);
  assert.equal((await api.request("GET", `/pre-orders/${preOrder.id}`, { token: shopA })).status, 200);
});

test("правка владельцем или цехом не меняет магазин просчёта", async () => {
  const { preOrder } = (await api.request("POST", "/pre-orders/create-preorder", { token: shopA, body: { preOrderData: { name: "Просчёт", isDraft: true } } })).body;
  for (const token of [owner, workshop, shopA]) {
    const res = await api.request("PUT", `/pre-orders/update-preorder/${preOrder.id}`, { token, body: { preOrderData: { name: "Правка", storeAddress: "Все магазины" } } });
    assert.equal(res.status, 200);
    const saved = await models.PreOrders.findByPk(preOrder.id);
    assert.deepEqual([saved.name, saved.storeAddress], ["Правка", "Магазин А"]);
  }
});

// --- Право удаления и отмены ---

test("старый маршрут удаления архивирует заказ; архивация и восстановление требуют права", async () => {
  const order = (await create(shopA, { name: "Заказ" })).body.order;
  assert.equal((await api.request("PUT", `/orders/archive/${order.id}`, { token: shopA })).status, 403);
  assert.equal((await api.request("DELETE", `/orders/remove-order/${order.id}`, { token: remover })).status, 200);
  assert.ok((await models.Orders.findByPk(order.id)).archivedAt);
  assert.equal((await api.request("PUT", `/orders/restore/${order.id}`, { token: shopA })).status, 403);
  assert.equal((await api.request("PUT", `/orders/restore/${order.id}`, { token: remover })).status, 200);
});

test("отменить заказ без права нельзя", async () => {
  const order = (await create(shopA, { name: "Заказ" })).body.order;
  assert.equal((await setStatus(shopA, order.id, ["new", "cancelled"])).status, 403);
});

// --- Отмена ---

test("отмена возвращает камень и снимает дефицит; отменённый заказ не меняется; удаление не возвращает второй раз", async () => {
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 2 })).id;
  const order = (await create(owner, { name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 5 }] })).body.order;
  assert.equal(await stock(warehouseId), 0);
  assert.equal((await models.Materials.findOne({ where: { name: stone.name } })).quantity, 3);

  assert.equal((await setStatus(owner, order.id, ["new", "cancelled"])).status, 200);
  assert.equal((await models.Orders.findByPk(order.id)).status, "cancelled");
  assert.equal(await stock(warehouseId), 2);
  assert.equal(await models.Materials.findOne({ where: { name: stone.name } }), null);

  assert.equal((await setStatus(owner, order.id, ["new", "layout"])).status, 409);
  assert.equal((await setStatus(owner, order.id, ["new", "cancelled"])).status, 409);
  const edit = await api.request("PUT", `/orders/update/${order.id}`, { token: owner, body: body({ name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 1 }] }) });
  assert.equal(edit.status, 409);
  assert.equal(await stock(warehouseId), 2);

  assert.equal((await api.request("DELETE", `/orders/remove-order/${order.id}`, { token: owner })).status, 200);
  assert.equal(await stock(warehouseId), 2);
});

// --- Приход закрывает дефицит ---

test("ручной приход уменьшает закупку на фактически закрытый дефицит", async () => {
  const warehouse = await models.Warehouse.create({ ...stone, quantity: 0 });
  const order = (await create(owner, { name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId: warehouse.id, quantity: 3 }] })).body.order;
  const receive = async (quantity) => {
    const created = await api.request("POST", "/arrival/create", { token: owner, body: { arrivalData: { ...stone, quantity } } });
    assert.equal(created.status, 200);
    assert.equal((await api.request("POST", "/arrival/transfer-to-warehouse", { token: owner })).status, 200);
  };
  const deficit = async () => (await models.OrderMaterials.findOne({ where: { parentId: order.id } })).deficit;
  await receive(2);
  assert.equal(await deficit(), 1);
  assert.equal((await models.Materials.findByPk(warehouse.id)).quantity, 1);
  await receive(3);
  assert.equal(await deficit(), 0);
  assert.equal(await models.Materials.findByPk(warehouse.id), null);
  assert.equal(await stock(warehouse.id), 2);
});

test("заказы в одну секунду: время хранит миллисекунды, при равном времени дефицит закрывается по номеру", async () => {
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 0 })).id;
  const first = (await create(owner, { name: "Первый" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 2 }] })).body.order;
  const second = (await create(owner, { name: "Второй" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 3 }] })).body.order;

  const at = new Date("2026-01-01T10:00:00.123Z");
  await models.Orders.update({ createdAt: at }, { where: { id: [first.id, second.id] } });
  assert.equal((await models.Orders.findByPk(first.id)).createdAt.getMilliseconds(), 123);

  await models.Arrival.create({ ...stone, materialId: warehouseId, quantity: 2, defective: 0 });
  await api.request("POST", "/arrival/transfer-to-warehouse", { token: owner });
  const deficit = async (orderId) => (await models.OrderMaterials.findOne({ where: { parentId: orderId } })).deficit;
  assert.deepEqual([await deficit(first.id), await deficit(second.id)], [0, 3]);
});

test("приход сначала закрывает дефицит заказов от старых к новым, остаток — на склад", async () => {
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 0 })).id;
  const first = (await create(owner, { name: "Первый" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 2 }] })).body.order;
  const second = (await create(owner, { name: "Второй" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 3 }] })).body.order;
  // createdAt хранится с точностью до секунды — разводим заказы явно, чтобы порядок «старый → новый» был однозначным.
  await models.Orders.update({ createdAt: new Date(Date.now() - 60_000) }, { where: { id: first.id } });
  const deficit = async (orderId) => (await models.OrderMaterials.findOne({ where: { parentId: orderId } })).deficit;
  assert.equal((await models.Materials.findByPk(warehouseId)).quantity, 5);

  await models.Arrival.create({ ...stone, materialId: warehouseId, quantity: 4, defective: 0 });
  assert.equal((await api.request("POST", "/arrival/transfer-to-warehouse", { token: owner })).status, 200);
  assert.deepEqual([await deficit(first.id), await deficit(second.id), await stock(warehouseId)], [0, 1, 0]);
  assert.equal((await models.Materials.findByPk(warehouseId)).quantity, 1);

  await models.Arrival.create({ ...stone, materialId: warehouseId, quantity: 10, defective: 0 });
  await api.request("POST", "/arrival/transfer-to-warehouse", { token: owner });
  assert.deepEqual([await deficit(second.id), await stock(warehouseId)], [0, 9]);
  assert.equal(await models.Materials.findByPk(warehouseId), null);

  // Камень, закрывший дефицит, уже в заказе: удаление заказа возвращает его на склад.
  await api.request("DELETE", `/orders/remove-order/${first.id}`, { token: owner });
  assert.equal(await stock(warehouseId), 11);
});

test("приход не закрывает дефицит отменённых и завершённых заказов", async () => {
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 0 })).id;
  const done = (await create(owner, { name: "Завершён" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 2 }] })).body.order;
  await setStatus(owner, done.id, ["new", "completed"]);

  await models.Arrival.create({ ...stone, materialId: warehouseId, quantity: 4, defective: 0 });
  await api.request("POST", "/arrival/transfer-to-warehouse", { token: owner });
  assert.equal(await stock(warehouseId), 4);
  assert.equal((await models.OrderMaterials.findOne({ where: { parentId: done.id } })).deficit, 2);
});

// --- Гонки и обходы (ревью Codex) ---

const races = async (fn) => { for (let i = 0; i < 5; i++) await fn(); };

test("одновременные отмена и правка: камень не возвращается дважды, отменённый заказ не меняется", () => races(async () => {
  await models.Warehouse.destroy({ where: {} });
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 10 })).id;
  const order = (await create(owner, { name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 4 }] })).body.order;
  await Promise.all([
    setStatus(owner, order.id, ["new", "cancelled"]),
    api.request("PUT", `/orders/update/${order.id}`, { token: owner, body: body({ name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 1 }] }) }),
  ]);
  assert.equal((await models.Orders.findByPk(order.id)).status, "cancelled");
  assert.equal(await stock(warehouseId), 10);
}));

test("одновременные отмена и архивация, две архивации: камень возвращается один раз", () => races(async () => {
  await models.Warehouse.destroy({ where: {} });
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 10 })).id;
  const order = (await create(owner, { name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 4 }] })).body.order;
  await Promise.all([
    setStatus(owner, order.id, ["new", "cancelled"]),
    api.request("DELETE", `/orders/remove-order/${order.id}`, { token: owner }),
  ]);
  assert.equal(await stock(warehouseId), 10);

  const second = (await create(owner, { name: "Заказ" }, { orderMaterials: [{ ...stone, warehouseId, quantity: 4 }] })).body.order;
  await Promise.all([1, 2].map(() => api.request("DELETE", `/orders/remove-order/${second.id}`, { token: owner })));
  assert.equal(await stock(warehouseId), 10);
}));

test("правка не может перенести к себе фото чужого заказа по его id", async () => {
  const photo = { key: "uploads/b.jpg", url: "https://x/b.jpg", type: "carvings" };
  const foreign = (await create(shopB, { name: "Заказ Б" }, { rowsPhotos: { carvings: [photo] } })).body.order;
  const foreignPhoto = await models.OrderPhotoLinks.findOne({ where: { parentId: foreign.id } });
  const mine = (await create(shopA, { name: "Заказ А" })).body.order;

  await api.request("PUT", `/orders/update/${mine.id}`, { token: shopA, body: body({ name: "Заказ А" }, { rowsPhotos: { carvings: [{ ...photo, id: foreignPhoto.id }] } }) });
  assert.equal((await models.OrderPhotoLinks.findByPk(foreignPhoto.id)).parentId, foreign.id);
});

test("заказ из просчёта получает магазин просчёта, кто бы ни переводил", async () => {
  const preOrder = await models.PreOrders.create({ name: "Просчёт", storeAddress: "Магазин А", isDraft: true, isPublic: false });
  const order = (await create(owner, { name: "Заказ", storeAddress: "Все магазины" }, { preOrderId: preOrder.id })).body.order;
  assert.equal(order.storeAddress, "Магазин А");
  assert.match(order.order_number, /^ма-/);
  assert.equal((await api.request("GET", `/orders/${order.id}`, { token: shopA })).status, 200);
});

test("повтор перевода не отдаёт заказ чужого магазина", async () => {
  const preOrder = await models.PreOrders.create({ name: "Просчёт", storeAddress: "Магазин А", isDraft: true, isPublic: false });
  const order = (await create(owner, { name: "Заказ" }, { preOrderId: preOrder.id })).body.order;
  await models.Orders.update({ storeAddress: "Магазин Б" }, { where: { id: order.id } });
  assert.equal((await create(shopA, { name: "Заказ" }, { preOrderId: preOrder.id })).status, 404);
});
