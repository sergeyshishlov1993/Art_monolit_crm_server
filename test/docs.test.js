const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const app = require("../src");
const { models } = require("../src/models");

// Документация API (routes/docs.js) должна совпадать с кодом: маршруты и права.
let api, owner, docs;
const tokens = {}; // ключ права → токен сотрудника только с этим правом; "none" — без ролей

// Маршруты Express: "GET /orders/:id". Префикс вложенного роутера — из его regexp (Express 4).
const prefix = (layer) => layer.regexp.source.replace(/^\^/, "").replace("\\/?(?=\\/|$)", "").replace(/\\\//g, "/");
const routes = (stack, base = "") =>
  stack.flatMap((layer) => {
    if (layer.route) return Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${(base + layer.route.path).replace(/(.)\/$/, "$1")}`);
    return layer.handle?.stack ? routes(layer.handle.stack, base + prefix(layer)) : [];
  });

before(async () => {
  api = await startServer();
  owner = await api.login();
  docs = (await api.request("GET", "/docs/api", { token: owner })).body;
  const make = async (key, permissionIds) => {
    const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: `docs ${key}`, permissionIds } });
    const name = `docs ${key} ${Date.now()}`;
    await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id } });
    tokens[key] = await api.login(name, "pass-123");
  };
  for (const { key } of docs.permissions) await make(key, [key]);
  await make("none", []);
});
after(() => api.stop());

test("описан каждый маршрут и нет лишних", () => {
  const described = docs.endpoints.map((e) => `${e.method} ${e.path}`);
  assert.deepEqual([...new Set(described)].sort(), described.sort(), "повтор в документации");
  assert.deepEqual(described.sort(), [...new Set(routes(app._router.stack))].sort());
});

test("права в документации — те же, что в БД", async () => {
  const keys = (await models.Permission.findAll()).map((p) => p.key).sort();
  assert.deepEqual(docs.permissions.map((p) => p.key).sort(), keys);
});

// Без нужного права — 403 до обработчика, так что проверка ничего не меняет. С правом проверяем только GET.
test("права каждого метода совпадают с кодом", async () => {
  for (const e of docs.endpoints.filter((x) => x.access !== "public")) {
    const path = e.path.replace(/:\w+/g, "00000000-0000-0000-0000-000000000000");
    for (const [key, token] of Object.entries(tokens)) {
      const allowed = e.access === "auth" || (Array.isArray(e.access) && e.access.includes(key));
      if (allowed && e.method !== "GET") continue;
      const { status } = await api.request(e.method, path, { token });
      if (allowed) assert.ok(![401, 403].includes(status), `${e.method} ${e.path} с правом ${key}: ${status}`);
      else assert.equal(status, 403, `${e.method} ${e.path} с правом ${key}`);
    }
  }
});
