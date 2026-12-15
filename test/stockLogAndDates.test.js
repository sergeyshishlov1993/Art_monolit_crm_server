const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

let api, owner, ownerId;
const call = (method, path, body) => api.request(method, path, { token: owner, body });
const logs = async (id) => (await call("GET", "/owner/stock-logs")).body.filter((l) => l.warehouseId === id).map((l) => [l.before, l.after, l.reason, l.userId === ownerId]).reverse();
const stone = async (quantity) => (await call("POST", "/warehouse/create", { item: { name: "Габбро", length: "100", width: "50", thickness: "8", price: 10, quantity } })).body.item;
const order = (materials, orderData = {}) => ({
  orderData: { name: "Заказ", storeAddress: "Магазин", ...orderData }, orderMaterials: materials, orderDeads: [], orderWorks: [], orderServices: [],
});
const row = (item, quantity) => ({ name: item.name, warehouseId: item.id, length: 100, width: 50, thickness: 8, price: 10, quantity });

before(async () => {
  api = await startServer();
  owner = await api.login();
  ownerId = (await call("GET", "/auth/me")).body.id;
});
after(() => api.stop());

test("журнал склада: заказ, правка без лишних записей, отмена", async () => {
  const item = await stone(10);
  const { id, order_number } = (await call("POST", "/orders/create", order([row(item, 3)]))).body.order;
  const no = order_number.toUpperCase();
  await call("PUT", `/orders/update/${id}`, order([row(item, 3)], { name: "Другое имя" })); // камень не менялся — записи нет
  await call("PUT", `/orders/update/${id}`, order([row(item, 5)]));
  await call("PUT", "/orders/change-status-order", { orderId: id, statuses: ["cancelled"], name: "x" });
  assert.deepEqual(await logs(item.id), [
    [0, 10, "Добавлено на складе", true],
    [10, 7, `Заказ №${no}: создан`, true],
    [7, 5, `Заказ №${no}: правка`, true],
    [5, 10, `Заказ №${no}: отменён`, true],
  ]);
});

test("журнал склада: архив и возврат, ручная правка, брак, приход, удаление", async () => {
  const item = await stone(10);
  const { id, order_number } = (await call("POST", "/orders/create", order([row(item, 4)]))).body.order;
  const no = order_number.toUpperCase();
  await call("PUT", `/orders/archive/${id}`);
  await call("PUT", `/orders/restore/${id}`);
  await call("PUT", `/warehouse/update/${item.id}`, { item: { quantity: 8 } });
  await call("PUT", `/warehouse/update/${item.id}`, { item: { price: 12 } }); // остаток не менялся — записи нет
  await call("PUT", `/warehouse/update/${item.id}`, { item: { defective: 2 } });
  const { name, length, width, thickness } = item;
  await call("POST", "/arrival/create", { arrivalData: { name, length, width, thickness, price: 12, priceM2: null, quantity: 5 } });
  await call("POST", "/arrival/transfer-to-warehouse");
  const added = (await logs(item.id)).slice(1);
  assert.deepEqual(added.slice(0, 5), [
    [10, 6, `Заказ №${no}: создан`, true],
    [6, 10, `Заказ №${no}: в архив`, true],
    [10, 6, `Заказ №${no}: из архива`, true],
    [6, 8, "Правка на складе", true],
    [8, 6, "Правка на складе: брак", true],
  ]);
  assert.deepEqual(added.slice(5), [[6, 11, "Приход", true]]);
  await call("DELETE", `/warehouse/delete/${item.id}`);
  assert.deepEqual((await logs(item.id)).at(-1), [11, 0, "Удалено со склада", true]);
});

test("откат заказа не оставляет записей в журнале", async () => {
  const item = await stone(10);
  const missing = { ...row(item, 1), warehouseId: "00000000-0000-0000-0000-000000000000" };
  const res = await call("POST", "/orders/create", order([row(item, 2), missing]));
  assert.notEqual(res.status, 200);
  assert.equal((await logs(item.id)).length, 1);
});

test("сроки: сохраняются, чистятся, пишутся в историю; неверная дата — 400", async () => {
  const { id } = (await call("POST", "/orders/create", order([], { readyDate: "2026-12-20", installDate: "" }))).body.order;
  const get = async () => (await call("GET", `/orders/${id}`)).body.order;
  assert.deepEqual([(await get()).readyDate, (await get()).installDate], ["2026-12-20", null]);
  await call("PUT", `/orders/update/${id}`, order([], { readyDate: "", installDate: "2026-12-25" }));
  assert.deepEqual([(await get()).readyDate, (await get()).installDate], [null, "2026-12-25"]);
  await new Promise((r) => setTimeout(r, 100)); // история пишется в фоне
  const history = (await call("GET", `/orders/${id}/log`)).body.items.map((i) => i.text).join("\n");
  assert.match(history, /Готовность: 2026-12-20 → —; Установка: — → 2026-12-25/);
  for (const bad of ["завтра", "2026-02-31"]) {
    assert.equal((await call("PUT", `/orders/update/${id}`, order([], { installDate: bad }))).status, 400, bad);
    assert.equal((await call("POST", "/orders/create", order([], { readyDate: bad }))).status, 400, bad);
  }
});

test("календарь установок: период, без отменённых, сотрудник видит только свой магазин", async () => {
  const make = async (installDate, storeAddress) => (await call("POST", "/orders/create", order([], { installDate, storeAddress }))).body.order.id;
  const [a, b, cancelled, outside] = [await make("2030-05-01", "Север"), await make("2030-05-31", "Юг"), await make("2030-05-10", "Север"), await make("2030-06-01", "Север")];
  await call("PUT", "/orders/change-status-order", { orderId: cancelled, statuses: ["cancelled"], name: "x" });
  const list = async (token) => (await api.request("GET", "/orders/installations?from=2030-05-01&to=2030-05-31", { token })).body.map((o) => o.id);
  assert.deepEqual(await list(owner), [a, b]);
  assert.ok(!(await list(owner)).includes(outside));

  const role = (await call("POST", "/owner/create-role-with-permissions", { name: "Календарь", permissionIds: ["orders"] })).body.role.id;
  await call("POST", "/owner/create-user", { name: "calendar", password: "calendar-1", roleId: role, address: "Юг" });
  assert.deepEqual(await list(await api.login("calendar", "calendar-1")), [b]);
  assert.equal((await call("GET", "/orders/installations?from=x")).status, 400);
});
