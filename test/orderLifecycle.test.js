const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");
const { s3 } = require("../src/s3Config");

let api, token;
const stone = { name: "Гранит тест", length: "100", width: "50", thickness: "8", price: "500" };
const body = (orderData, extra = {}) => ({ orderData, orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [], ...extra });
const create = (orderData, extra) => api.request("POST", "/orders/create", { token, body: body(orderData, extra) });
const update = (id, orderData, extra) => api.request("PUT", `/orders/update/${id}`, { token, body: body(orderData, extra) });
const draftPreOrder = () => models.PreOrders.create({ name: "Просчёт", isDraft: true, isPublic: false });

// S3 в тестах выключен — подменяем удаление, чтобы видеть, какие файлы сервер пытался удалить.
let deletedKeys;
s3.deleteObject = ({ Key }) => {
  deletedKeys.push(Key);
  return { promise: async () => {} };
};

before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(async () => {
  deletedKeys = [];
  for (const m of ["Orders", "PreOrders", "Materials", "Warehouse"]) await models[m].destroy({ where: {} });
});

test("перевод просчёта: заказ создан, просчёт отмечен и связан с заказом", async () => {
  const preOrder = await draftPreOrder();
  const res = await create({ name: "Заказ", storeAddress: "Магазин" }, { preOrderId: preOrder.id });
  assert.equal(res.status, 200);
  assert.equal(res.body.order.preOrderId, preOrder.id);
  await preOrder.reload();
  assert.equal(preOrder.isDraft, false);
  assert.equal(preOrder.isPublic, true);
});

test("повторный перевод того же просчёта возвращает тот же заказ, второй не создаётся", async () => {
  const preOrder = await draftPreOrder();
  const [a, b] = await Promise.all([
    create({ name: "Заказ", storeAddress: "Магазин" }, { preOrderId: preOrder.id }),
    create({ name: "Заказ", storeAddress: "Магазин" }, { preOrderId: preOrder.id }),
  ]);
  assert.equal(a.body.order.id, b.body.order.id);
  assert.equal(await models.Orders.count(), 1);
});

test("ошибка при создании заказа → просчёт не отмечен, заказа нет", async () => {
  const preOrder = await draftPreOrder();
  // Материал без склада и не кастомный — createOrder падает внутри транзакции.
  const res = await create({ name: "Заказ", storeAddress: "Магазин" }, { preOrderId: preOrder.id, orderMaterials: [{ name: "Без склада", quantity: 1 }] });
  assert.equal(res.status, 500);
  await preOrder.reload();
  assert.equal(preOrder.isDraft, true);
  assert.equal(await models.Orders.count(), 0);
});

test("несуществующий просчёт → 404, заказа нет", async () => {
  const res = await create({ name: "Заказ", storeAddress: "Магазин" }, { preOrderId: "00000000-0000-0000-0000-000000000000" });
  assert.equal(res.status, 404);
  assert.equal(await models.Orders.count(), 0);
});

test("итог считает сервер по позициям, скидке и предоплате; суммы клиента не принимаются", async () => {
  const res = await create(
    { name: "Заказ", storeAddress: "Магазин", totalPrice: "1", pay: "1", sale: "150", prepayment: "5000" },
    {
      orderMaterials: [{ name: "Кастом", isCreatedMenedger: true, price: "500", quantity: "2" }],
      orderServices: [{ name: "Доставка", price: "100,50" }],
      orderWorks: [{ name: "Монтаж", price: "49.50" }],
    }
  );
  const { totalPrice, sale, prepayment, pay } = res.body.order;
  // 500×2 + 100.50 + 49.50 = 1150; предоплата урезана до 1150 − 150.
  assert.deepEqual([totalPrice, sale, prepayment, pay].map(Number), [1150, 150, 1000, 0]);
});

test("пустые строки выбора не попадают в сохранённый заказ", async () => {
  const placeholder = { name: "Выбрать", price: 700, quantity: 1 };
  const res = await create({ name: "Заказ" }, {
    orderMaterials: [placeholder], orderServices: [placeholder], orderWorks: [placeholder],
  });
  assert.equal(res.status, 200);
  const order = (await api.request("GET", `/orders/${res.body.order.id}`, { token })).body.order;
  assert.deepEqual([order.OrderMaterials.length, order.OrderServices.length, order.OrderWorks.length, Number(order.totalPrice)], [0, 0, 0, 0]);
});

test("пустое количество считается одной единицей при создании и правке", async () => {
  const warehouse = await models.Warehouse.create({ ...stone, quantity: 5 });
  const materials = (quantity) => ({ orderMaterials: [{ ...stone, warehouseId: warehouse.id, quantity }] });
  const res = await create({ name: "Заказ" }, materials(""));
  assert.equal(res.status, 200);
  const id = res.body.order.id;
  const check = async (quantity, total, stock) => {
    const order = (await api.request("GET", `/orders/${id}`, { token })).body.order;
    assert.deepEqual(order.OrderMaterials.map((row) => row.quantity), [quantity]);
    assert.equal(Number(order.totalPrice), total);
    assert.equal((await warehouse.reload()).quantity, stock);
  };
  await check(1, 500, 4);
  assert.equal((await update(id, { name: "Заказ" }, materials("1,5"))).status, 200);
  await check(1.5, 750, 3.5);
  assert.equal((await update(id, { name: "Заказ" }, materials(""))).status, 200);
  await check(1, 500, 4);
});

test("правка заказа не сбрасывает производственный статус", async () => {
  const order = (await create({ name: "Заказ", storeAddress: "Магазин" })).body.order;
  await api.request("PUT", "/orders/change-status-order", { token, body: { orderId: order.id, statuses: ["new", "milling"], name: "Заказ" } });
  await update(order.id, { name: "Заказ (правка)", storeAddress: "Магазин", status: "new" });
  assert.equal((await models.Orders.findByPk(order.id)).status, "milling");
});

test("параллельные заказы списывают камень без потерь", async () => {
  const warehouseId = (await models.Warehouse.create({ ...stone, quantity: 10 })).id;
  // Разные магазины — разные счётчики номеров, заказы не ждут друг друга на счётчике.
  await Promise.all(
    ["Аа", "Бб", "Вв", "Гг"].map((store) =>
      create({ name: "Заказ", storeAddress: store }, { orderMaterials: [{ ...stone, warehouseId, quantity: 3 }] })
    )
  );
  assert.equal((await models.Warehouse.findByPk(warehouseId)).quantity, 0);
  assert.equal(await models.OrderMaterials.sum("deficit"), 2);
});

test("неудачная правка не удаляет файлы уже сохранённых фото", async () => {
  const photo = { key: "uploads/old.jpg", url: "https://x/old.jpg", type: "carvings" };
  const order = (await create({ name: "Заказ", storeAddress: "Магазин" }, { rowsPhotos: { carvings: [photo] } })).body.order;
  const saved = await models.OrderPhotoLinks.findOne({ where: { parentId: order.id } });

  const res = await update(order.id, { name: "Заказ", storeAddress: "Магазин" }, {
    orderMaterials: [{ name: "Без склада", quantity: 1 }],
    rowsPhotos: { carvings: [{ ...photo, id: saved.id }, { key: "uploads/new.jpg", url: "https://x/new.jpg", type: "carvings" }] },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(deletedKeys, []);
  assert.equal(await models.OrderPhotoLinks.count({ where: { parentId: order.id } }), 1);
});

test("правка фото — одна транзакция с заказом; удалённое фото удаляется из S3 после сохранения", async () => {
  const photos = [
    { key: "uploads/a.jpg", url: "https://x/a.jpg", type: "carvings" },
    { key: "uploads/b.jpg", url: "https://x/b.jpg", type: "carvings" },
  ];
  const order = (await create({ name: "Заказ", storeAddress: "Магазин" }, { rowsPhotos: { carvings: photos } })).body.order;
  const keep = await models.OrderPhotoLinks.findOne({ where: { parentId: order.id, fileKey: "uploads/a.jpg" } });

  const res = await update(order.id, { name: "Заказ", storeAddress: "Магазин" }, { rowsPhotos: { carvings: [{ ...photos[0], id: keep.id }] } });
  assert.equal(res.status, 200);
  assert.deepEqual(deletedKeys, ["uploads/b.jpg"]);
  assert.equal(await models.OrderPhotoLinks.count({ where: { parentId: order.id } }), 1);
});

test("макеты дизайнера (картинки и PSD) сохраняются при создании и правке заказа", async () => {
  const psd = { key: "uploads/m.psd", url: "https://x/m.psd", type: "mockups", description: "макет.psd" };
  const order = (await create({ name: "Заказ", storeAddress: "Магазин" }, { rowsPhotos: { mockups: [psd] } })).body.order;
  const saved = await models.OrderPhotoLinks.findOne({ where: { parentId: order.id } });
  assert.deepEqual([saved.type, saved.fileKey], ["mockups", "uploads/m.psd"]);

  const jpg = { key: "uploads/m.jpg", url: "https://x/m.jpg", type: "mockups" };
  const res = await update(order.id, { name: "Заказ", storeAddress: "Магазин" }, { rowsPhotos: { mockups: [{ ...psd, id: saved.id }, jpg] } });
  assert.equal(res.status, 200);
  assert.equal(await models.OrderPhotoLinks.count({ where: { parentId: order.id, type: "mockups" } }), 2);
});
