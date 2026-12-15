const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { strike, blockBanned, LIMITS } = require("../src/middleware/ipBan");
const { sequelize } = require("../src/models");

// баны пишутся в базу в фоне — дать дописать и закрыть соединение
after(async () => {
  await new Promise((r) => setTimeout(r, 200));
  await sequelize.close();
});

// Бан IP: после порога запросы с этого IP получают 403, остальные и локальные — проходят.
const pass = (ip) => {
  let status = 200;
  blockBanned({ ip }, { status: (s) => ((status = s), { json: () => {} }) }, () => {});
  return status;
};

test("IP банится после порога 404, другие IP и localhost — нет", () => {
  for (let i = 0; i < LIMITS.notFound - 1; i++) strike({ ip: "203.0.113.5" }, "notFound");
  assert.equal(pass("203.0.113.5"), 200);
  strike({ ip: "203.0.113.5" }, "notFound");
  assert.equal(pass("203.0.113.5"), 403);
  assert.equal(pass("::ffff:203.0.113.5"), 403);
  assert.equal(pass("203.0.113.6"), 200);
  for (let i = 0; i < LIMITS.notFound * 2; i++) strike({ ip: "127.0.0.1" }, "notFound");
  assert.equal(pass("127.0.0.1"), 200);
});

test("IP банится после порога неудачных входов", () => {
  for (let i = 0; i < LIMITS.login; i++) strike({ ip: "198.51.100.7" }, "login");
  assert.equal(pass("198.51.100.7"), 403);
});
