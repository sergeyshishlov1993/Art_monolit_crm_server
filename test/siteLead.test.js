const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

let api, owner, manager, noCalculation, originalFetch, upstreamAuthorization;
const upstreamCalls = [];
const leadId = randomUUID();
const lead = { name: "Іван Петренко Сидоров", phone: "+380501234567", comment: "Питання", productId: "3f6c1a2e-8b4d-4e7a-9c1f-2d5e6b7a8c9d", productTitle: "Пам'ятник", productImageUrl: "https://cdn.example/p.webp", productUrl: "https://art-monolit.com.ua/catalog/1", city: "cherkasy", utmSource: "google", utmMedium: "cpc", utmCampaign: "spring", utmContent: "banner", entryPath: "/catalog/1", status: "NEW" };

before(async () => {
  api = await startServer();
  owner = await api.login();
  for (const [name, permissions] of [["site lead manager", ["calculation"]], ["site lead reader", ["can_write_orders"]]]) {
    const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name, permissionIds: permissions } });
    await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id } });
    if (name.endsWith("manager")) manager = await api.login(name, "pass-123");
    else noCalculation = await api.login(name, "pass-123");
  }
  process.env.SITE_API_URL = "https://site.test/api";
  process.env.CRM_INTEGRATION_TOKEN = "test-secret";
  originalFetch = global.fetch;
  global.fetch = (url, options) => {
    if (!String(url).startsWith("https://site.test/api/leads/crm/")) return originalFetch(url, options);
    upstreamAuthorization = options.headers.Authorization;
    upstreamCalls.push({ method: options.method ?? "GET", url: String(url), body: options.body });
    return Promise.resolve(new Response(JSON.stringify(lead), { status: 200, headers: { "Content-Type": "application/json" } }));
  };
});
after(async () => { global.fetch = originalFetch; await api.stop(); });
beforeEach(async () => { await models.PreOrders.destroy({ where: {} }); });

test("site lead import checks calculation permission and normalizes upstream lead", async () => {
  assert.equal((await api.request("GET", `/pre-orders/site-lead/${leadId}`)).status, 401);
  assert.equal((await api.request("GET", `/pre-orders/site-lead/${leadId}`, { token: noCalculation })).status, 403);
  const result = await api.request("GET", `/pre-orders/site-lead/${leadId}`, { token: manager });
  assert.deepEqual(result.body, { preOrderId: null, lead: { firstName: "Іван", lastName: "Петренко Сидоров", phone: lead.phone, comment: lead.comment, productTitle: lead.productTitle, productUrl: lead.productUrl, city: "cherkasy", utmSource: "google", utmMedium: "cpc", utmCampaign: "spring", utmContent: "banner", entryPath: "/catalog/1", product: { id: lead.productId, name: lead.productTitle, imageUrl: lead.productImageUrl }, status: "NEW" } });
  assert.equal(upstreamAuthorization, "Bearer test-secret");
  assert.equal(JSON.stringify(result.body).includes("test-secret"), false);
});

test("site lead link is idempotent, scoped, and immutable", async () => {
  const body = { preOrderData: { siteLeadId: leadId, first_name: "Іван", second_name: "Петренко", phone: lead.phone, isDraft: true } };
  const [a, b] = await Promise.all([manager, manager].map((token) => api.request("POST", "/pre-orders/create-preorder", { token, body })));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.body.preOrder.id, b.body.preOrder.id);
  assert.deepEqual(a.body.preOrder.siteLeadAttribution, { city: "cherkasy", utmSource: "google", utmMedium: "cpc", utmCampaign: "spring", utmContent: "banner", entryPath: "/catalog/1", product: { id: lead.productId, name: lead.productTitle, imageUrl: lead.productImageUrl } });
  assert.equal((await api.request("GET", `/pre-orders/site-lead/${leadId}`, { token: manager })).body.preOrderId, a.body.preOrder.id);
  // Новая заявка переведена «В роботу» на сайте
  assert.ok(upstreamCalls.some((c) => c.method === "PUT" && c.url.endsWith(`/leads/crm/${leadId}`) && JSON.parse(c.body).status === "CALCULATION"));
  await api.request("PUT", `/pre-orders/update-preorder/${a.body.preOrder.id}`, { token: manager, body: { preOrderData: { siteLeadId: randomUUID() } } });
  assert.equal((await models.PreOrders.findByPk(a.body.preOrder.id)).siteLeadId, leadId);
  assert.equal((await api.request("POST", "/pre-orders/create-preorder", { token: noCalculation, body })).status, 403);
});

test("site lead already linked in another store returns 404 without lead details", async () => {
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: `site lead store ${Date.now()}`, permissionIds: ["calculation"] } });
  const users = [];
  for (const address of ["Site A", "Site B"]) {
    const name = `site lead ${address} ${Date.now()}`;
    await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id, address } });
    users.push(await api.login(name, "pass-123"));
  }
  const id = randomUUID();
  const saved = await api.request("POST", "/pre-orders/create-preorder", { token: users[0], body: { preOrderData: { siteLeadId: id, isDraft: true } } });
  assert.equal(saved.status, 200);
  const hidden = await api.request("GET", `/pre-orders/site-lead/${id}`, { token: users[1] });
  assert.equal(hidden.status, 404);
  assert.equal(hidden.body.lead, undefined);
});

test("просчёт получает постоянный номер, его нельзя задать или сменить", async () => {
  const create = (body) => api.request("POST", "/pre-orders/create-preorder", { token: manager, body: { preOrderData: { isDraft: true, ...body } } });
  const a = (await create({ number: 999 })).body.preOrder;
  const b = (await create({})).body.preOrder;
  assert.ok(Number.isInteger(a.number));
  assert.equal(b.number, a.number + 1);
  await api.request("PUT", `/pre-orders/update-preorder/${a.id}`, { token: manager, body: { preOrderData: { number: 1 } } });
  assert.equal((await models.PreOrders.findByPk(a.id)).number, a.number);
  const found = await api.request("GET", `/pre-orders?search=${b.number}`, { token: manager });
  assert.ok(found.body.orders.some((p) => p.id === b.id));
});

test("памятник просчёта: выбрать, сменить, убрать; данные заявки остаются", async () => {
  const save = (method, path, data) => api.request(method, `/pre-orders/${path}`, { token: manager, body: { preOrderData: { isDraft: true, ...data } } });
  const product = { id: randomUUID(), name: "Свой памятник", imageUrl: "https://cdn.example/own.png" };
  const saved = async (id) => (await models.PreOrders.findByPk(id)).siteLeadAttribution;

  assert.equal((await save("POST", "create-preorder", { product: { ...product, imageUrl: "http://evil/x.png" } })).status, 400);
  const { id } = (await save("POST", "create-preorder", { product })).body.preOrder;
  assert.deepEqual(await saved(id), { product });
  await save("PUT", `update-preorder/${id}`, { name: "без памятника в запросе" });
  assert.deepEqual(await saved(id), { product });
  assert.equal((await save("PUT", `update-preorder/${id}`, { product: { id: "x" } })).status, 400);
  await save("PUT", `update-preorder/${id}`, { product: null });
  assert.equal((await saved(id)).product, null);

  const fromLead = (await save("POST", "create-preorder", { siteLeadId: randomUUID() })).body.preOrder.id;
  await save("PUT", `update-preorder/${fromLead}`, { product });
  const attribution = await saved(fromLead);
  assert.deepEqual([attribution.utmSource, attribution.product], ["google", product]);
});
