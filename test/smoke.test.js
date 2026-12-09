const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

let api;
before(async () => (api = await startServer()));
after(() => api.stop());

test("owner логинится и получает токен", async () => {
  assert.ok(await api.login());
});

test("основные списки отвечают 200 владельцу", async () => {
  const token = await api.login();
  for (const path of ["/orders", "/pre-orders", "/warehouse", "/arrival", "/materials", "/defective"]) {
    assert.equal((await api.request("GET", path, { token })).status, 200, path);
  }
});
