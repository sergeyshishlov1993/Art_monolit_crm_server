const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

// Каталог сайта для конструктора: подкатегории «Благоустрою» для ИИ-фото (fetch к сайту подменён).
let api, owner, originalFetch;
const calls = [];
const categories = [
  { id: "acc", slug: "aksesuari", parentId: null },
  { id: "land", slug: "blagoustrij", parentId: null },
  { id: "fence", slug: "ogorozhi", name: "Огорожі", parentId: "land", sortOrder: 2, isActive: true },
  { id: "slabs", slug: "pliti", name: "Плити", parentId: "land", sortOrder: 1, isActive: true },
  { id: "off", slug: "staroe", name: "Старе", parentId: "land", sortOrder: 0, isActive: false },
];
const json = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } }));

before(async () => {
  api = await startServer();
  owner = await api.login();
  originalFetch = global.fetch;
  global.fetch = (url, options = {}) => {
    const u = String(url);
    if (/\/api\/categories$/.test(u)) return json(categories);
    if (/\/api\/products\?/.test(u)) {
      calls.push(new URL(u));
      return json({ items: [{ id: "p1", title: "Огорожа", images: [{ url: "https://img/1.webp", isMain: true }] }], hasMore: false });
    }
    return originalFetch(url, options);
  };
});
after(async () => { global.fetch = originalFetch; await api.stop(); });

test("благоустрій: подкатегории по порядку сайта без выключенных, товары по подкатегории", async () => {
  const list = await api.request("GET", "/mockup-variants/site/landscaping", { token: owner });
  assert.deepEqual(list.body.categories, [{ slug: "pliti", name: "Плити" }, { slug: "ogorozhi", name: "Огорожі" }]);

  const res = await api.request("GET", "/mockup-variants/site?category=landscaping&sub=ogorozhi", { token: owner });
  assert.deepEqual(res.body.products, [{ id: "p1", name: "Огорожа", imageUrl: "https://img/1.webp" }]);
  assert.equal(calls.at(-1).searchParams.get("categoryId"), "fence");

  assert.equal((await api.request("GET", "/mockup-variants/site?category=landscaping&sub=aksesuari", { token: owner })).status, 400);
  await api.request("GET", "/mockup-variants/site?category=accessories", { token: owner });
  assert.equal(calls.at(-1).searchParams.get("categoryId"), "acc");
});
