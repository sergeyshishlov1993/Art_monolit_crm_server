const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, token;
const get = async (path) => (await api.request("GET", path, { token })).body;
const post = (path, body) => api.request("POST", path, { token, body });
const put = (path, body) => api.request("PUT", path, { token, body });
const del = (path) => api.request("DELETE", path, { token });

const stone = { name: "Гранит тест", length: "100", width: "50", thickness: "8", price: "1000", priceM2: "200" };
const warehouseItem = async (name = stone.name) => (await get("/warehouse")).warehouse.find((w) => w.name === name);
const defectiveOf = async (warehouseId) => (await get("/defective")).defective.find((d) => d.warehouseId === warehouseId);

before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Defective", "Arrival", "Warehouse"]) await models[m].destroy({ where: {} });
});

test("повторный перенос прихода не удваивает склад, приход очищается", async () => {
  await post("/arrival/create", { arrivalData: { ...stone, quantity: 5 } });
  await post("/arrival/transfer-to-warehouse");
  await post("/arrival/transfer-to-warehouse");

  assert.equal((await warehouseItem()).quantity, 5);
  assert.equal((await get("/arrival")).arrival.length, 0);
});

test("одинаковый камень из двух приходов сливается в одну строку склада", async () => {
  await post("/arrival/create", { arrivalData: { ...stone, quantity: 5 } });
  await post("/arrival/transfer-to-warehouse");
  await post("/arrival/create", { arrivalData: { ...stone, quantity: 3 } });
  await post("/arrival/transfer-to-warehouse");

  const rows = (await get("/warehouse")).warehouse.filter((w) => w.name === stone.name);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantity, 8);
});

test("брак из прихода складывается числами, а не строками", async () => {
  for (const defective of [5, 3]) {
    await post("/arrival/create", { arrivalData: { ...stone, quantity: 10, defective } });
    await post("/arrival/transfer-to-warehouse");
  }
  const item = await warehouseItem();
  assert.equal(Number((await defectiveOf(item.id)).quantity), 8);
});

test("брак: +2 со склада, −1 обратно на склад, больше остатка взять нельзя", async () => {
  await post("/warehouse/create", { item: { ...stone, quantity: 10 } });
  const { id } = await warehouseItem();

  await put(`/warehouse/update/${id}`, { item: { defective: 2 } });
  assert.equal((await warehouseItem()).quantity, 8);

  const record = await defectiveOf(id);
  await put(`/defective/update-quantity/${record.id}`, { quantity: 1 });
  assert.equal((await warehouseItem()).quantity, 9);
  assert.equal(Number((await defectiveOf(id)).quantity), 1);

  await put(`/defective/update-quantity/${record.id}`, { quantity: 50 });
  const item = await warehouseItem();
  assert.equal(item.quantity, 0);
  assert.equal(Number((await defectiveOf(id)).quantity), 10, "брак не больше, чем было на складе");
  assert.equal(Number(item.defective), 10);
});

test("уменьшение брака через склад возвращает товар на склад", async () => {
  await post("/warehouse/create", { item: { ...stone, quantity: 10 } });
  const { id } = await warehouseItem();
  await put(`/warehouse/update/${id}`, { item: { defective: 3 } });
  await put(`/warehouse/update/${id}`, { item: { defective: 1 } });

  assert.equal((await warehouseItem()).quantity, 9);
});

test("удаление брака (списание) обнуляет брак на складе, остаток не меняется", async () => {
  await post("/warehouse/create", { item: { ...stone, quantity: 10 } });
  const { id } = await warehouseItem();
  await put(`/warehouse/update/${id}`, { item: { defective: 2 } });
  await del(`/defective/delete/${(await defectiveOf(id)).id}`);

  const item = await warehouseItem();
  assert.equal(item.quantity, 8);
  assert.equal(Number(item.defective), 0);
});
