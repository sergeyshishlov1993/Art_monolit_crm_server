const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startServer } = require("./helpers");
const { models } = require("../src/models");

// «Заявки с сайта»: CRM проксирует список и смену статуса в API сайта (fetch подменён).
let api, owner, manager, noCalculation, originalFetch;
const calls = [];
const leadId = randomUUID();
const siteLead = { id: leadId, number: 7, createdAt: "2026-12-14T10:00:00.000Z", name: "Іван", phone: "+380501234567", message: "Ціна?", source: "product_page", status: "NEW", adminComment: null, city: "cherkasy", utmSource: "meta", utmCampaign: "cherkasy_10", product: { title: "Пам'ятник 168", images: [{ url: "https://cdn.example/168.webp" }] } };

before(async () => {
  api = await startServer();
  owner = await api.login();
  for (const [name, permissions] of [["site leads manager", ["calculation"]], ["site leads no calc", ["can_write_orders"]]]) {
    const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name, permissionIds: permissions } });
    await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id } });
    if (name.endsWith("manager")) manager = await api.login(name, "pass-123");
    else noCalculation = await api.login(name, "pass-123");
  }
  process.env.SITE_API_URL = "https://site.test/api";
  process.env.CRM_INTEGRATION_TOKEN = "test-secret";
  originalFetch = global.fetch;
  global.fetch = (url, options = {}) => {
    if (!String(url).startsWith("https://site.test/api/")) return originalFetch(url, options);
    calls.push({ method: options.method ?? "GET", url: String(url), body: options.body && JSON.parse(options.body), auth: options.headers.Authorization });
    const payload = String(url).includes("/leads/crm/list")
      ? { items: [siteLead], total: 1, page: 1, limit: 20, totalPages: 1 }
      : { ...siteLead, ...(options.body && JSON.parse(options.body)) };
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } }));
  };
});
after(async () => { global.fetch = originalFetch; await api.stop(); });

test("список заявок: права, фильтры к сайту и привязанный просчёт", async () => {
  assert.equal((await api.request("GET", "/site-leads")).status, 401);
  assert.equal((await api.request("GET", "/site-leads", { token: noCalculation })).status, 403);
  const preOrder = await models.PreOrders.create({ id: randomUUID(), siteLeadId: leadId, isDraft: true });

  const res = await api.request("GET", "/site-leads?status=NEW&search=Іван&page=2", { token: manager });
  assert.equal(res.status, 200);
  const url = new URL(calls.at(-1).url);
  assert.equal(url.pathname, "/api/leads/crm/list");
  assert.equal(url.searchParams.get("status"), "NEW");
  assert.equal(url.searchParams.get("search"), "Іван");
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(calls.at(-1).auth, "Bearer test-secret");
  assert.equal(res.body.items[0].preOrderId, preOrder.id);
  assert.equal(res.body.items[0].productTitle, "Пам'ятник 168");
  assert.equal(res.body.items[0].productImageUrl, "https://cdn.example/168.webp");

  assert.equal(url.searchParams.get("limit"), "20");

  await api.request("GET", "/site-leads?status=BOGUS&limit=500", { token: manager });
  assert.equal(new URL(calls.at(-1).url).searchParams.has("status"), false);
  assert.equal(new URL(calls.at(-1).url).searchParams.get("limit"), "100");
  await api.request("GET", "/site-leads?limit=25", { token: manager });
  assert.equal(new URL(calls.at(-1).url).searchParams.get("limit"), "25");
});

test("смена статуса уходит на сайт, мусор отклоняется", async () => {
  assert.equal((await api.request("PUT", `/site-leads/${leadId}`, { token: manager, body: { status: "WRONG" } })).status, 400);
  assert.equal((await api.request("PUT", "/site-leads/not-a-uuid", { token: manager, body: { status: "ORDERED" } })).status, 400);
  assert.equal((await api.request("PUT", `/site-leads/${leadId}`, { token: noCalculation, body: { status: "ORDERED" } })).status, 403);

  const res = await api.request("PUT", `/site-leads/${leadId}`, { token: manager, body: { status: "ORDERED", adminComment: "Замовив" } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: "ORDERED", rejectReason: null, adminComment: "Замовив" });
  assert.deepEqual(calls.at(-1), { method: "PUT", url: `https://site.test/api/leads/crm/${leadId}`, body: { status: "ORDERED", adminComment: "Замовив" }, auth: "Bearer test-secret" });
});
