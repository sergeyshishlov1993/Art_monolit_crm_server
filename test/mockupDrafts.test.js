const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, owner, manager, other;
const draft = { name: "Шевченко · Пам`ятник 151", data: { product: { url: "https://x/p.webp" }, texts: [], photos: [] } };

const userWith = async (permissionIds) => {
  const name = `менеджер ${Date.now()}-${Math.random()}`;
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name, permissionIds } });
  await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id } });
  return api.login(name, "pass-123");
};

before(async () => {
  api = await startServer();
  owner = await api.login();
  manager = await userWith(["orders"]);
  other = await userWith(["can_write_orders"]);
});
after(() => api.stop());
beforeEach(() => models.MockupDrafts.destroy({ where: {} }));

test("черновик: создать, обновить, открыть, удалить", async () => {
  const { id } = (await api.request("POST", "/mockup-drafts", { token: manager, body: { draft } })).body.draft;
  const updated = await api.request("PUT", `/mockup-drafts/${id}`, { token: manager, body: { draft: { name: "Новое имя" } } });
  assert.equal(updated.status, 200);

  const list = (await api.request("GET", "/mockup-drafts", { token: manager })).body.drafts;
  assert.deepEqual(list.map((d) => [d.name, d.previewUrl]), [["Новое имя", "https://x/p.webp"]]);
  assert.deepEqual((await api.request("GET", `/mockup-drafts/${id}`, { token: manager })).body.draft.data, draft.data);

  assert.equal((await api.request("DELETE", `/mockup-drafts/${id}`, { token: manager })).status, 200);
  assert.equal((await api.request("DELETE", `/mockup-drafts/${id}`, { token: manager })).status, 404);
});

test("черновик: чужой не видно и не изменить, владелец видит все", async () => {
  const { id } = (await api.request("POST", "/mockup-drafts", { token: manager, body: { draft } })).body.draft;
  assert.equal((await api.request("GET", "/mockup-drafts", { token: other })).body.drafts.length, 0);
  assert.equal((await api.request("GET", `/mockup-drafts/${id}`, { token: other })).status, 404);
  assert.equal((await api.request("PUT", `/mockup-drafts/${id}`, { token: other, body: { draft: { name: "x" } } })).status, 404);
  assert.equal((await api.request("GET", "/mockup-drafts", { token: owner })).body.drafts.length, 1);
});

test("черновик: без названия не сохраняется", async () => {
  const res = await api.request("POST", "/mockup-drafts", { token: manager, body: { draft: { ...draft, name: "" } } });
  assert.equal(res.status, 400);
});
