const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");
const { kyivToday } = require("../src/utils/kyivDate");

let api, owner;
const staff = async (key, store) => {
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: `home ${key} ${store}`, permissionIds: [key] } });
  const name = `home ${key} ${store}`;
  await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", address: store, roleId: role.body.role.id } });
  return api.login(name, "pass-123");
};
const home = async (token) => (await api.request("GET", "/home", { token })).body;
const ids = (list) => list.map((x) => x.id);
const order = (fields) => models.Orders.create({ order_number: `хо-${Math.random()}`, name: "Памятник", status: "new", storeAddress: "Запад", ...fields });

before(async () => {
  api = await startServer();
  owner = await api.login();
});
after(() => api.stop());

test("каждый видит только свои блоки, владелец — все", async () => {
  const keys = async (token) => Object.keys(await home(token)).filter((k) => k !== "stuckDays").sort();
  assert.deepEqual(await keys(await staff("calculation", "Запад")), ["callbacks"]);
  assert.deepEqual(await keys(await staff("orders", "Север")), ["debt", "installations", "overdue", "stuck"]);
  assert.deepEqual(await keys(await staff("materials", "Север")), ["shortage"]);
  assert.deepEqual(await keys(await staff("warehouse", "Север")), ["lowStock"]);
  assert.deepEqual(await keys(await staff("arrival", "Север")), ["arrival"]);
  assert.deepEqual(await keys(await staff("defective", "Север")), ["defective"]);
  assert.deepEqual(await keys(await staff("can_write_orders", "Север")), []);
  assert.equal((await keys(owner)).length, 9);
});

test("сроки, долг и нехватка камня: свой магазин, без закрытых заказов", async () => {
  const west = await staff("orders", "Запад");
  const before = await home(west);
  const late = await order({ readyDate: kyivToday(-1), totalPrice: 1000, sale: 100, prepayment: 400, pay: 500 });
  const soon = await order({ installDate: kyivToday(6), installTime: "10:00", readyDate: kyivToday(), totalPrice: 100, prepayment: 100, pay: 0 });
  await order({ installDate: kyivToday(7), installTime: "10:00" });
  await order({ status: "installation", readyDate: kyivToday(-1) });
  await order({ status: "cancelled", readyDate: kyivToday(-1), installDate: kyivToday(), installTime: "10:00", totalPrice: 777, pay: 777 });
  await order({ archivedAt: new Date(), totalPrice: 555, pay: 555 }); // в архиве не завершён — не долг
  await order({ status: "completed", archivedAt: new Date(), totalPrice: 70, pay: 70 });
  const foreign = await order({ storeAddress: "Восток", readyDate: kyivToday(-2), totalPrice: 9 });

  const data = await home(west);
  assert.deepEqual(ids(data.overdue), [late.id]);
  assert.deepEqual(ids(data.installations), [soon.id]);
  assert.equal(data.debt.sum - before.debt.sum, 570);
  assert.equal(data.debt.orders - before.debt.orders, 2);
  assert.ok(ids((await home(owner)).overdue).includes(foreign.id));

  await models.OrderMaterials.create({ parentId: late.id, name: "Габбро", quantity: 3, deficit: 2 });
  await models.OrderMaterials.create({ parentId: soon.id, name: "Габбро", quantity: 3, deficit: 0 });
  const { shortage } = await home(await staff("materials", "Запад"));
  assert.deepEqual(shortage.map((o) => [o.id, o.missing]), [[late.id, [{ name: "Габбро", deficit: 2 }]]]);

  // Сменили статус — из просроченных ушёл.
  await api.request("PUT", "/orders/change-status-order", { token: owner, body: { orderId: late.id, statuses: ["installation"], name: "x" } });
  assert.ok(!ids((await home(owner)).overdue).includes(late.id));
});

test("перезвон: просроченный виден, перенесённый — нет", async () => {
  const p = await models.PreOrders.create({ name: "Звонок", isDraft: true, callbackAt: new Date(Date.now() - 60000) });
  assert.ok(ids((await home(owner)).callbacks).includes(p.id));
  await api.request("PUT", `/pre-orders/callback/${p.id}`, { token: owner, body: { at: new Date(Date.now() + 864e5) } });
  assert.ok(!ids((await home(owner)).callbacks).includes(p.id));
});

test("склад: заканчивается меньше порога; списанный брак не показываем", async () => {
  const low = await models.Warehouse.create({ name: "Мало", quantity: 4 });
  const enough = await models.Warehouse.create({ name: "Хватает", quantity: 5 });
  const bad = await models.Defective.create({ name: "Брак", quantity: 1, warehouseId: low.id });
  const none = await models.Defective.create({ name: "Пусто", quantity: 0, warehouseId: enough.id });
  const arrival = await models.Arrival.create({ name: "Едет", quantity: 2 });
  const data = await home(owner);
  assert.ok(ids(data.lowStock).includes(low.id) && !ids(data.lowStock).includes(enough.id));
  assert.ok(ids(data.defective).includes(bad.id) && !ids(data.defective).includes(none.id));
  assert.ok(ids(data.arrival).includes(arrival.id));
});

test("реквизиты: сохраняет владелец, читает тот, кто видит заказы", async () => {
  const save = (company) => api.request("PUT", "/owner/settings", { token: owner, body: { company } });
  assert.equal((await save({ iban: "UA12" })).status, 400);
  assert.equal((await save({ name: "ФОП Тест", iban: "UA21 3223 1300 0002 6007 2335 6600 1" })).status, 200);
  const read = await api.request("GET", "/orders/company", { token: await staff("orders", "Юг") });
  assert.deepEqual(read.body, { name: "ФОП Тест", code: "", iban: "UA213223130000026007233566001", bank: "", tax: "" });
  await save({ name: "", iban: "" });
  assert.equal((await api.request("GET", "/orders/company", { token: owner })).body.name, "");
});

test("эпитафия и место захоронения: сохраняются, у старого заказа пустой эпитафии в ответе нет", async () => {
  const dead = { deadName: "Іван", deadSecondName: "Коваль", deadSurName: "Петрович", deadDateBirth: "01.01.1950", deadDateDeath: "02.02.2020" };
  const body = { orderData: { name: "Заказ", storeAddress: "Запад", burialCemetery: "Південне", burialPlot: "12" }, orderDeads: [{ ...dead, epitaph: "Пам'ятаємо" }, dead], orderMaterials: [], orderWorks: [], orderServices: [] };
  const { id } = (await api.request("POST", "/orders/create", { token: owner, body })).body.order;
  const read = async () => (await api.request("GET", `/orders/${id}`, { token: owner })).body.order;
  let saved = await read();
  assert.deepEqual([saved.burialCemetery, saved.burialPlot, saved.burialRow], ["Південне", "12", null]);
  assert.deepEqual(saved.OrderDeads.map((d) => d.epitaph).sort(), ["Пам'ятаємо", undefined]);
  await api.request("PUT", `/orders/update/${id}`, { token: owner, body: { ...body, orderData: { ...body.orderData, burialPlot: "13" }, orderDeads: saved.OrderDeads } });
  saved = await read();
  assert.equal(saved.burialPlot, "13");
  assert.equal(saved.OrderDeads.filter((d) => d.epitaph).length, 1);
  const { items } = (await api.request("GET", `/orders/${id}/log`, { token: owner })).body;
  assert.ok(items.some((i) => i.text.includes("Место: 12 → 13")));
});
