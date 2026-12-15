const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");
const { notifyStuck, remindCallbacks, remindDates } = require("../src/services/stuckOrders");

let api, owner, manager, seller;
const items = { orderMaterials: [], orderDeads: [], orderWorks: [], orderServices: [] };
const day = (shift) => new Date(Date.now() + shift * 864e5).toISOString().slice(0, 10);
const bell = async (token) => (await api.request("GET", "/notifications", { token })).body;
const settle = () => new Promise((r) => setTimeout(r, 100)); // журнал и колокольчик пишутся без ожидания ответа

before(async () => {
  api = await startServer();
  owner = await api.login();
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: `роль ${Date.now()}`, permissionIds: ["calculation", "can_write_orders"] } });
  const make = async (name, address) => {
    await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id, address } });
    return api.login(name, "pass-123");
  };
  manager = await make(`менеджер ${Date.now()}`);
  seller = await make(`продавец ${Date.now()}`, "Космическая");
});
after(() => api.stop());
beforeEach(async () => {
  for (const m of ["Orders", "PreOrders", "Notification", "Setting"]) await models[m].destroy({ where: {} });
});

test("журнал заказа: создание, правка, оплаты, статус, архив — с автором", async () => {
  const order = (await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { name: "Памятник", prepayment: 0 } } })).body.order;
  await api.request("PUT", `/orders/update/${order.id}`, { token: manager, body: { ...items, orderData: { name: "Памятник 2", sale: 100 } } });
  await models.Orders.update({ totalPrice: 1000 }, { where: { id: order.id } }); // сохранение формы пересчитывает сумму по позициям
  const paid = (await api.request("POST", `/orders/${order.id}/payments`, { token: manager, body: { amount: 300, method: "card" } })).body;
  await api.request("DELETE", `/orders/${order.id}/payments/${paid.OrderPayments[0].id}`, { token: manager });
  await api.request("PUT", "/orders/change-status-order", { token: manager, body: { orderId: order.id, statuses: ["new", "layout"], name: "x" } });
  await settle();

  const { items: log } = (await api.request("GET", `/orders/${order.id}/log`, { token: manager })).body;
  const texts = log.map((l) => l.text).reverse();
  assert.equal(texts[0], "Заказ создан");
  assert.equal(texts[1], "Сохранён: Название: Памятник → Памятник 2");
  assert.match(texts[2], /^Оплата \+300 ₴ \(карта\)$/);
  assert.match(texts[3], /^Удалена оплата 300 ₴/);
  assert.equal(texts[4], "Статус: Макет");
  assert.ok(log.every((l) => l.user.startsWith("менеджер")));
});

test("колокольчик: новый заказ — сотрудникам магазина, кроме автора; прочитать", async () => {
  await api.request("POST", "/orders/create", { token: owner, body: { ...items, orderData: { name: "В магазин", storeAddress: "Космическая" } } });
  await api.request("POST", "/orders/create", { token: seller, body: { ...items, orderData: { name: "Свой", storeAddress: "Космическая" } } });
  await settle();

  const { items: list, unread } = await bell(seller);
  assert.deepEqual([unread, list[0].type, list[0].title.endsWith("В магазин"), list[0].link.startsWith("/read-order?id=")], [1, "newOrder", true, true]);
  assert.equal((await bell(manager)).unread, 0);
  await api.request("PUT", "/notifications/read", { token: seller, body: {} });
  assert.equal((await bell(seller)).unread, 0);
  assert.equal((await api.request("GET", "/notifications")).status, 401);
});

test("колокольчик: удалить одно и все, только свои", async () => {
  const add = async (token, title) => {
    const { id: userId } = JSON.parse(Buffer.from(token.split(".")[1], "base64url"));
    return (await models.Notification.create({ userId, type: "stuck", title })).id;
  };
  const a = await add(manager, "а");
  await add(manager, "б");
  const other = await add(seller, "чужое");
  const titles = async (token) => (await bell(token)).items.map((n) => n.title).sort();

  assert.equal((await api.request("DELETE", "/notifications", { body: {} })).status, 401);
  await api.request("DELETE", "/notifications", { token: manager, body: { ids: [a, other] } });
  assert.deepEqual([await titles(manager), await titles(seller)], [["б"], ["чужое"]]);
  await api.request("DELETE", "/notifications", { token: manager, body: { ids: [] } });
  assert.deepEqual(await titles(manager), ["б"]);
  await api.request("DELETE", "/notifications", { token: manager, body: {} });
  assert.deepEqual([await titles(manager), await titles(seller)], [[], ["чужое"]]);
});

test("клиент открыл ссылку: колокольчик менеджеру один раз, контакты и сайт на странице", async () => {
  const order = (await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { name: "Памятник", storeAddress: "Центр" } } })).body.order;
  assert.equal((await api.request("PUT", `/orders/update/${order.id}`, { token: manager, body: { ...items, orderData: { name: "Памятник", siteUrl: "art-monolit.com.ua/x" } } })).status, 400);
  await api.request("PUT", `/orders/update/${order.id}`, { token: manager, body: { ...items, orderData: { name: "Памятник", siteUrl: " https://art-monolit.com.ua/p/1 " } } });
  await api.request("PUT", "/owner/settings", { token: owner, body: { clientPhone: "+380 67 000 00 00" } });
  assert.equal((await api.request("PUT", "/owner/settings", { token: owner, body: { clientSite: "javascript:alert(1)" } })).status, 400);
  const { token } = (await api.request("POST", `/orders/${order.id}/public-link`, { token: manager })).body;

  const page = (await api.request("GET", `/public/orders/${token}`)).body;
  assert.deepEqual(
    [page.storeAddress, page.productUrl, page.phone, page.site, page.telegramBot],
    ["Центр", "https://art-monolit.com.ua/p/1", "+380 67 000 00 00", "https://art-monolit.com.ua", null],
  );
  const store = (await api.request("POST", "/owner/create-store", { token: owner, body: { name: "Центр", phone: " +380 50 111 11 11 " } })).body.stores;
  assert.equal((await api.request("GET", `/public/orders/${token}`)).body.phone, "+380 50 111 11 11"); // свой номер магазина важнее общего
  await api.request("DELETE", `/owner/delete-store/${store.id}`, { token: owner });
  await settle();
  const { items: list } = await bell(manager);
  assert.deepEqual(list.map((n) => n.type), ["opened"]);
});

test("застрял: колокольчик менеджеру один раз, после смены статуса — снова можно", async () => {
  const order = (await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { name: "Долгий" } } })).body.order;
  const old = { statusChangedAt: new Date(Date.now() - 10 * 864e5) };
  await models.Orders.update(old, { where: { id: order.id } });
  assert.equal(await notifyStuck(), 1);
  assert.equal(await notifyStuck(), 0);
  assert.match((await bell(manager)).items[0].title, /застрял: «Новый» 10 дн\./);

  await api.request("PUT", "/orders/change-status-order", { token: manager, body: { orderId: order.id, statuses: ["new", "layout"], name: "x" } });
  await models.Orders.update(old, { where: { id: order.id } });
  assert.equal(await notifyStuck(), 1);
});

test("перезвонить: дата в просчёте, напоминание автору один раз", async () => {
  const preOrder = (await api.request("POST", "/pre-orders/create-preorder", {
    token: manager,
    body: { preOrderData: { name: "Просчёт", first_name: "Иван", isDraft: true, isPublic: false, callbackAt: "2000-01-01" }, preOrderMaterials: [], preOrderServices: [], preOrderWorks: [] },
  })).body.preOrder;
  assert.equal(preOrder.callbackAt ?? null, null); // через форму не ставится
  assert.equal((await api.request("PUT", `/pre-orders/callback/${preOrder.id}`, { token: manager, body: { at: "завтра" } })).status, 400);
  await api.request("PUT", `/pre-orders/callback/${preOrder.id}`, { token: manager, body: { at: `${day(1)}T09:00:00` } });
  assert.equal(await remindCallbacks(), 0); // ещё рано

  await api.request("PUT", `/pre-orders/callback/${preOrder.id}`, { token: manager, body: { at: new Date(Date.now() - 1000).toISOString() } });
  assert.equal(await remindCallbacks(), 1);
  assert.equal(await remindCallbacks(), 0);
  const [n] = (await bell(manager)).items;
  assert.deepEqual([n.type, n.title], ["callback", "Перезвонить: Иван — Просчёт"]);

  // Старый просчёт без автора: напоминание тому, кто поставил.
  const old = await models.PreOrders.create({ name: "Старый", isDraft: true });
  await api.request("PUT", `/pre-orders/callback/${old.id}`, { token: owner, body: { at: new Date(Date.now() - 1000).toISOString() } });
  assert.equal(await remindCallbacks(), 1);
  assert.equal((await bell(owner)).items[0].title, "Перезвонить: клиент — Старый");
});

test("сроки: завтра установка и просроченная готовность — один раз, после переноса снова", async () => {
  const now = new Date("2026-12-14T22:30:00Z"); // в Киеве уже 15 декабря
  const orderData = { name: "Памятник", first_name: "Иван", address: "Запорожье" };
  const make = async (dates) => (await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { ...orderData, ...dates } } })).body.order;
  const save = (id, dates) => api.request("PUT", `/orders/update/${id}`, { token: manager, body: { ...items, orderData: { ...orderData, ...dates } } });

  await make({}); // без дат
  await make({ readyDate: "2026-12-15", installDate: "2026-12-17", installTime: "10:00" }); // ещё не срок
  const order = await make({ readyDate: "2026-12-14", installDate: "2026-12-16", installTime: "10:00" });
  const no = order.order_number.toUpperCase();
  assert.equal(await remindDates(now), 2);
  assert.equal(await remindDates(now), 0);
  assert.deepEqual((await bell(manager)).items.map((n) => `${n.type} ${n.title}`).sort(), [
    `install Завтра установка в 10:00: заказ №${no} — Иван, Запорожье`,
    `overdue Готовность просрочена (14.12.2026): заказ №${no} — Иван`,
  ]);

  await save(order.id, { readyDate: "2026-12-14", installDate: "2026-12-16", installTime: "10:00" }); // сохранили без переноса
  assert.equal(await remindDates(now), 0);
  await save(order.id, { readyDate: "2026-12-10", installDate: "2026-12-16", installTime: "10:00" }); // перенесли готовность
  assert.equal(await remindDates(now), 1);

  // На «Установке» готовность не просрочена, у завершённого и архивного напоминаний нет.
  for (const closed of [{ status: "completed" }, { archivedAt: new Date() }]) {
    const o = await make({ readyDate: "2026-12-01", installDate: "2026-12-16", installTime: "10:00" });
    await models.Orders.update(closed, { where: { id: o.id } });
  }
  const installing = await make({ readyDate: "2026-12-01" });
  await models.Orders.update({ status: "installation" }, { where: { id: installing.id } });
  assert.equal(await remindDates(now), 0);
});

test("установка: менеджеру, магазину и владельцу; за день, в сам день и после смены времени", async () => {
  await models.Orders.destroy({ where: {} });
  const eve = new Date("2026-12-15T08:00:00Z");
  const morning = new Date("2026-12-15T22:30:00Z"); // в Киеве 00:30, 16 декабря
  const order = await models.Orders.create({ order_number: "у-1", status: "new", name: "Памятник", first_name: "Иван", storeAddress: "Установочный", installDate: "2026-12-16", installTime: "10:00" });
  const role = (await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: "установка", permissionIds: ["orders"] } })).body.role.id;
  const user = async (name, address) => {
    await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role, address } });
    return api.login(name, "pass-123");
  };
  const [same, other] = [await user("уст свой", "Установочный"), await user("уст чужой", "Другой")];
  const titles = async (token) => (await bell(token)).items.filter((n) => n.title.includes("№У-1")).map((n) => n.title.split(":").slice(0, 2).join(":")).sort();

  for (const now of [eve, eve, morning, morning]) await remindDates(now);
  const both = ["Завтра установка в 10:00", "Сегодня установка в 10:00"];
  assert.deepEqual(await titles(same), both); // менеджера у заказа нет — магазин и владелец всё равно знают
  assert.deepEqual(await titles(owner), both);
  assert.deepEqual(await titles(other), []);

  await order.reload();
  await order.update({ installTime: "14:00" });
  await remindDates(new Date("2026-12-16T13:00:00Z")); // 15:00 — время уже прошло
  assert.deepEqual(await titles(same), both);
  await remindDates(morning);
  assert.deepEqual(await titles(same), [...both, "Сегодня установка в 14:00"]);
});

test("фото с установки: необязательны, сохраняются и видны клиенту отдельно от макета", async () => {
  const photo = (type) => ({ url: `https://s3.test/${type}.jpg`, key: `uploads/${type}.jpg`, type });
  const order = (await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { name: "Памятник" }, rowsPhotos: { mockups: [photo("mockups")] } } })).body.order;
  const { token } = (await api.request("POST", `/orders/${order.id}/public-link`, { token: manager })).body;
  const page = async () => { const { mockups, installed } = (await api.request("GET", `/public/orders/${token}`)).body; return [mockups, installed]; };
  assert.deepEqual(await page(), [["https://s3.test/mockups.jpg"], []]);

  const res = await api.request("PUT", `/orders/update/${order.id}`, { token: manager, body: { ...items, orderData: { name: "Памятник" }, rowsPhotos: { mockups: [photo("mockups")], installed: [photo("installed")] } } });
  assert.equal(res.status, 200);
  assert.deepEqual(await page(), [["https://s3.test/mockups.jpg"], ["https://s3.test/installed.jpg"]]);
});

test("выгрузка CSV: заказы и оплаты за период, только владелец", async () => {
  const order = (await api.request("POST", "/orders/create", { token: manager, body: { ...items, orderData: { name: "Памятник; \"с кавычками\"", prepayment: 0 } } })).body.order;
  await models.Orders.update({ totalPrice: 1000.5 }, { where: { id: order.id } });
  await api.request("POST", `/orders/${order.id}/payments`, { token: manager, body: { amount: 200, method: "cash" } });
  const url = (type) => `/owner/analytics/export?from=${day(-1)}&to=${day(1)}&type=${type}`;

  assert.equal((await api.request("GET", url("orders"), { token: manager })).status, 403);
  assert.equal((await api.request("GET", url("x"), { token: owner })).status, 400);
  const orders = await api.request("GET", url("orders"), { token: owner });
  assert.match(orders.headers.get("content-type"), /text\/csv/);
  const rows = String(orders.body).split("\r\n");
  assert.ok(rows[0].startsWith("﻿Номер;Дата;"));
  assert.match(rows[1], /;"Памятник; ""с кавычками""";Новый;1000,5;0;1000,5;200;800,5;;$/);
  const payments = String((await api.request("GET", url("payments"), { token: owner })).body).split("\r\n");
  assert.match(payments[1], /;200;Наличные;/);
});
