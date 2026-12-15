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

test("статистика входов: попытки сложены по часам", async () => {
  const { models } = require("../src/models");
  await api.request("POST", "/auth/login", { body: { name: "Владелец", password: "wrong" } });
  const stats = (await api.request("GET", "/owner/login-stats", { token: owner })).body;
  const sum = (key) => stats.reduce((s, r) => s + r[key], 0);
  assert.equal(sum("ok"), await models.LoginLog.count({ where: { success: true } }));
  assert.equal(sum("failed"), await models.LoginLog.count({ where: { success: false } }));
  const age = Date.now() - new Date(stats.at(-1).hour).getTime();
  assert.ok(age >= 0 && age < 2 * 36e5, "час — в UTC");
});

test("бан сохраняется в базе, виден владельцу, переживает перезапуск и снимается", async () => {
  const ipBan = require("../src/middleware/ipBan");
  const ip = "203.0.113.77";
  const status = (mw) => {
    let code = 200;
    mw.blockBanned({ ip }, { status: (s) => ((code = s), { json: () => {} }) }, () => {});
    return code;
  };
  const bans = async () => (await api.request("GET", "/owner/ip-bans", { token: owner })).body.filter((b) => b.ip === ip);

  for (let i = 0; i < ipBan.LIMITS.login; i++) ipBan.strike({ ip }, "login");
  await new Promise((r) => setTimeout(r, 200)); // запись в базу идёт в фоне
  const [ban] = await bans();
  assert.equal(ban.kind, "login");
  assert.ok(new Date(ban.bannedUntil) > new Date());

  // «Перезапуск»: чистый модуль с пустой памятью
  const file = require.resolve("../src/middleware/ipBan");
  const cached = require.cache[file];
  delete require.cache[file];
  const fresh = require(file);
  require.cache[file] = cached;
  assert.equal(status(fresh), 200);
  await fresh.loadBans();
  assert.equal(status(fresh), 403);

  assert.equal((await api.request("DELETE", `/owner/ip-bans/${ip}`, { token: owner })).status, 200);
  assert.deepEqual(await bans(), []);
  assert.equal(status(ipBan), 200);
  ipBan.strike({ ip }, "login");
  assert.equal(status(ipBan), 200, "счётчики обнулены");
});

test("ручной бан: срок, навсегда, проверки адреса", async () => {
  const { blockBanned } = require("../src/middleware/ipBan");
  const status = (ip) => {
    let code = 200;
    blockBanned({ ip }, { status: (s) => ((code = s), { json: () => {} }) }, () => {});
    return code;
  };
  const ban = async (ip, hours) => (await api.request("POST", "/owner/ip-bans", { token: owner, body: { ip, hours } })).status;

  assert.equal(await ban("203.0.113.90", 24), 201);
  assert.equal(await ban("203.0.113.90", null), 201, "повторный бан меняет срок");
  assert.equal(await ban("2001:DB8:0:0::1", 1), 201);
  assert.equal(status("203.0.113.90"), 403);
  assert.equal(status("2001:db8::1"), 403, "IPv6 в другой записи");
  const rows = (await api.request("GET", "/owner/ip-bans", { token: owner })).body.filter((b) => b.ip === "203.0.113.90");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "manual");
  assert.ok(rows[0].bannedUntil.startsWith("9999"));

  for (const [ip, hours] of [["abc", 1], ["127.0.0.1", 1], ["203.0.113.91", 5], ["203.0.113.91", undefined]]) assert.equal(await ban(ip, hours), 400, `${ip} ${hours}`);
  for (const ip of ["203.0.113.90", "2001:db8::1"]) {
    assert.equal((await api.request("DELETE", `/owner/ip-bans/${encodeURIComponent(ip)}`, { token: owner })).status, 200);
    assert.equal(status(ip), 200);
  }
});
