const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

let api;
before(async () => (api = await startServer()));
after(() => api.stop());

test("owner логинится и получает токен", async () => {
  assert.ok(await api.login());
});

test("неверный пароль → 401", async () => {
  const res = await api.request("POST", "/auth/login", { body: { name: "Владелец", password: "wrong" } });
  assert.equal(res.status, 401);
});

test("основные списки отвечают 200", async () => {
  for (const path of ["/orders", "/pre-orders", "/warehouse", "/arrival", "/materials", "/defective"]) {
    assert.equal((await api.request("GET", path)).status, 200, path);
  }
});
