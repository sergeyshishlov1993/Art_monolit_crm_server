const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

// Миниатюра товара по ссылке на сайт: fetch к сайту подменён.
let api, owner, originalFetch;
const requested = [];

before(async () => {
  originalFetch = global.fetch;
  global.fetch = (url, options) => {
    if (!String(url).includes("/api/products/")) return originalFetch(url, options);
    requested.push(String(url));
    const found = String(url).endsWith("/products/pamyatnik-168");
    return Promise.resolve(new Response(JSON.stringify(found ? { title: "Пам'ятник 168", images: [{ url: "https://cdn.example/2.webp", isMain: false }, { url: "https://cdn.example/main.webp", isMain: true }] } : { message: "nf" }), { status: found ? 200 : 404 }));
  };
  api = await startServer();
  owner = await api.login();
});
after(async () => { global.fetch = originalFetch; await api.stop(); });

const thumb = (url) => api.request("GET", `/site-products/thumb?url=${encodeURIComponent(url)}`, { token: owner });

test("главное фото по ссылке на каталог, с кэшем", async () => {
  const res = await thumb("https://art-monolit.com.ua/catalog/odinarni/pamyatnik-168");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { title: "Пам'ятник 168", imageUrl: "https://cdn.example/main.webp" });
  await thumb("https://www.art-monolit.com.ua/catalog/odinarni/pamyatnik-168?x=1");
  assert.equal(requested.filter((u) => u.endsWith("/pamyatnik-168")).length, 1);
});

test("чужая ссылка, не каталог и нет товара — 404; без входа — 401", async () => {
  assert.equal((await thumb("https://evil.example/catalog/a/pamyatnik-168")).status, 404);
  assert.equal((await thumb("https://art-monolit.com.ua/about")).status, 404);
  assert.equal((await thumb("not a url")).status, 404);
  assert.equal((await thumb("https://art-monolit.com.ua/catalog/odinarni/nope")).status, 404);
  assert.equal((await api.request("GET", "/site-products/thumb?url=x")).status, 401);
});
