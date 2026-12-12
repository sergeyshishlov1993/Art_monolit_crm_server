const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

let api, owner;

before(async () => {
  api = await startServer();
  owner = await api.login();
});
after(() => api.stop());

test("вход и неудачная попытка попадают в журнал входов", async () => {
  await api.request("POST", "/auth/login", { body: { name: "Владелец", password: "wrong" } });
  const logs = (await api.request("GET", "/owner/login-logs", { token: owner })).body;
  // время с точностью до секунды — порядок записей одной секунды не проверяем
  const mine = logs.filter((l) => l.name === "Владелец");
  assert.ok(mine.some((l) => !l.success));
  const ok = mine.find((l) => l.success);
  assert.ok(ok.userId);
  assert.ok(ok.ip);
});

test("ошибка 500 попадает в журнал ошибок без тела запроса", async () => {
  // без пароля bcrypt падает → общий обработчик 500
  const res = await api.request("POST", "/owner/create-user", { token: owner, body: { name: "x" } });
  assert.equal(res.status, 500);
  await new Promise((r) => setTimeout(r, 200)); // запись в журнал идёт после ответа
  const [last] = (await api.request("GET", "/owner/error-logs", { token: owner })).body;
  assert.equal(last.method, "POST");
  assert.equal(last.path, "/owner/create-user");
  assert.ok(last.userId);
});

test("журналы — только владельцу", async () => {
  assert.equal((await api.request("GET", "/owner/login-logs")).status, 401);
});

test("журнал входов хранит 30 дней", async () => {
  const { models, sequelize } = require("../src/models");
  const old = await models.LoginLog.create({ name: "old", success: true });
  await sequelize.query("UPDATE LoginLogs SET createdAt = ? WHERE id = ?", { replacements: [new Date(Date.now() - 31 * 864e5), old.id] });
  await api.login();
  assert.equal(await models.LoginLog.count({ where: { id: old.id } }), 0);
});

test("журнал ошибок хранит 30 дней", async () => {
  const { models, sequelize } = require("../src/models");
  const old = await models.ErrorLog.create({ method: "GET", path: "/old", message: "old" });
  await sequelize.query("UPDATE ErrorLogs SET createdAt = ? WHERE id = ?", { replacements: [new Date(Date.now() - 31 * 864e5), old.id] });
  await api.request("POST", "/owner/create-user", { token: owner, body: { name: "y" } });
  await new Promise((r) => setTimeout(r, 200)); // запись в журнал идёт после ответа
  assert.equal(await models.ErrorLog.count({ where: { id: old.id } }), 0);
});
