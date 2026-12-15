const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

let api, owner, clerk;

before(async () => {
  api = await startServer();
  owner = await api.login();
  // Пользователь с одной ролью: только просмотр заказов.
  const role = await api.request("POST", "/owner/create-role-with-permissions", {
    token: owner,
    body: { name: "Просмотр заказов", permissionIds: ["orders"] },
  });
  await api.request("POST", "/owner/create-user", {
    token: owner,
    body: { name: "clerk", password: "clerk-pass", roleId: role.body.role.id },
  });
  clerk = await api.login("clerk", "clerk-pass");
});
after(() => api.stop());

test("без токена → 401 на всех бизнес-роутах", async () => {
  for (const path of ["/orders", "/pre-orders", "/warehouse", "/arrival", "/materials", "/defective", "/owner/users"]) {
    assert.equal((await api.request("GET", path)).status, 401, path);
  }
});

test("битый токен → 401", async () => {
  assert.equal((await api.request("GET", "/orders", { token: "garbage" })).status, 401);
});

test("право orders: заказы читаются, создать нельзя, чужие разделы закрыты", async () => {
  assert.equal((await api.request("GET", "/orders", { token: clerk })).status, 200);
  assert.equal((await api.request("POST", "/orders/create", { token: clerk, body: {} })).status, 403);
  assert.equal((await api.request("GET", "/arrival", { token: clerk })).status, 403);
  assert.equal((await api.request("PUT", "/warehouse/update/x", { token: clerk, body: {} })).status, 403);
});

test("склад и магазины читаются со страниц заказов", async () => {
  assert.equal((await api.request("GET", "/warehouse", { token: clerk })).status, 200);
  assert.equal((await api.request("GET", "/owner/stores", { token: clerk })).status, 200);
});

test("/owner/* кроме списка магазинов — только владельцу", async () => {
  assert.equal((await api.request("GET", "/owner/users", { token: clerk })).status, 403);
  assert.equal((await api.request("GET", "/owner/users", { token: owner })).status, 200);
});

test("хеш пароля не уходит в ответы", async () => {
  const login = await api.request("POST", "/auth/login", { body: { name: "Владелец", password: "123456" } });
  const users = await api.request("GET", "/owner/users", { token: owner });
  const me = await api.request("GET", "/auth/me", { token: owner });
  assert.equal(login.body.user.password, undefined);
  assert.ok(users.body.every((u) => u.password === undefined));
  assert.equal(me.body.password, undefined);
});

test("неизвестный пользователь и неверный пароль → одинаковый 401", async () => {
  const a = await api.request("POST", "/auth/login", { body: { name: "nobody", password: "x" } });
  const b = await api.request("POST", "/auth/login", { body: { name: "Владелец", password: "x" } });
  assert.equal(a.status, 401);
  assert.deepEqual(a.body, b.body);
});

test("после 10 неудачных попыток → 429", async () => {
  for (let i = 0; i < 10; i++) await api.request("POST", "/auth/login", { body: { name: "brute", password: "x" } });
  assert.equal((await api.request("POST", "/auth/login", { body: { name: "brute", password: "x" } })).status, 429);
});

test("refresh работает, после logout — 401", async () => {
  const { body } = await api.request("POST", "/auth/login", { body: { name: "clerk", password: "clerk-pass" } });
  const refreshed = await api.request("POST", "/auth/refresh", { body: { refreshToken: body.refreshToken } });
  assert.equal(refreshed.status, 200);
  assert.equal((await api.request("GET", "/orders", { token: refreshed.body.accessToken })).status, 200);

  await api.request("POST", "/auth/logout", { body: { refreshToken: body.refreshToken } });
  assert.equal((await api.request("POST", "/auth/refresh", { body: { refreshToken: body.refreshToken } })).status, 401);
});

test("правка пользователя без пароля не меняет пароль", async () => {
  const users = await api.request("GET", "/owner/users", { token: owner });
  const id = users.body.find((u) => u.name === "clerk").id;
  await api.request("PUT", `/owner/update-user/${id}`, { token: owner, body: { address: "Магазин 1" } });
  clerk = await api.login("clerk", "clerk-pass"); // новый вход завершил прежний сеанс
  assert.ok(clerk);
});

test("presigned URL только с авторизацией и правом записи", async () => {
  assert.equal((await api.request("POST", "/api/s3-presigned-url", { body: { fileName: "a.jpg" } })).status, 401);
  assert.equal((await api.request("POST", "/api/s3-presigned-url", { token: clerk, body: { fileName: "a.jpg" } })).status, 403);
});

test("неизвестный роут → 404 JSON", async () => {
  assert.equal((await api.request("GET", "/nope", { token: owner })).status, 404);
});

test("удалённый пользователь с живым токеном → 401", async () => {
  const users = await api.request("GET", "/owner/users", { token: owner });
  const role = (await api.request("GET", "/owner/roles", { token: owner })).body.find((r) => r.name === "Просмотр заказов");
  await api.request("POST", "/owner/create-user", { token: owner, body: { name: "temp", password: "temp-pass", roleId: role.id } });
  const temp = await api.login("temp", "temp-pass");
  const id = (await api.request("GET", "/owner/users", { token: owner })).body.find((u) => u.name === "temp").id;
  await api.request("DELETE", `/owner/delete-user/${id}`, { token: owner });
  assert.ok(users.status === 200);
  assert.equal((await api.request("GET", "/orders", { token: temp })).status, 401);
});

test("сотрудник: вход со второго устройства сразу разлогинивает первое", async () => {
  const signIn = async () => (await api.request("POST", "/auth/login", { body: { name: "clerk", password: "clerk-pass" } })).body;
  const [first, second] = [await signIn(), await signIn()];
  assert.equal((await api.request("GET", "/orders", { token: first.accessToken })).status, 401);
  assert.equal((await api.request("POST", "/auth/refresh", { body: { refreshToken: first.refreshToken } })).status, 401);
  assert.equal((await api.request("GET", "/orders", { token: second.accessToken })).status, 200);
});

test("владелец может работать с двух устройств", async () => {
  const second = await api.login();
  for (const token of [owner, second]) assert.equal((await api.request("GET", "/owner/users", { token })).status, 200);
});

test("«Завершить сеансы»: сотрудник выкинут сразу, у владельца остаётся только текущий", async () => {
  const token = await api.login("clerk", "clerk-pass");
  const phone = await api.login();
  const users = (await api.request("GET", "/owner/users", { token: owner })).body;
  const end = (name) => api.request("DELETE", `/owner/user-sessions/${users.find((u) => u.name === name).id}`, { token: owner });

  assert.equal((await end("clerk")).status, 200);
  assert.equal((await api.request("GET", "/orders", { token })).status, 401);
  await end("Владелец");
  assert.equal((await api.request("GET", "/owner/users", { token: phone })).status, 401);
  assert.equal((await api.request("GET", "/owner/users", { token: owner })).status, 200);
});
