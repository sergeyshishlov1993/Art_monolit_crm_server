const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("crypto");
const { startServer } = require("./helpers");
const { models } = require("../src/models");
const { s3 } = require("../src/s3Config");

// S3 в тестах выключен — подменяем удаление, чтобы видеть, какие файлы сервер пытался удалить.
let deleted = [];
s3.deleteObject = ({ Key }) => {
  deleted.push(Key);
  return { promise: async () => {} };
};

let api, owner, west, east, reader;
const key = () => `mockups/${randomUUID()}.png`;
const user = async (name, address, permissionIds) => {
  const role = await api.request("POST", "/owner/create-role-with-permissions", { token: owner, body: { name: `роль ${name}`, permissionIds } });
  await api.request("POST", "/owner/create-user", { token: owner, body: { name, password: "pass-123", roleId: role.body.role.id, address } });
  return api.login(name, "pass-123");
};
const items = (price) => ({
  preOrderMaterials: [{ name: "Стела", price, quantity: 2 }, { name: "Выбрать", price: 0, quantity: 1 }],
  preOrderWorks: [{ name: "Портрет", parentTitle: "На стелі", price: 2000 }],
  preOrderServices: [{ name: "Монтаж", price: 500.5 }],
});
const create = async () => (await api.request("POST", "/pre-orders/create-preorder", {
  token: west, body: { preOrderData: { name: "Памятник", first_name: "Секретное имя", phone: "+380000", comment: "внутреннее", isDraft: true }, ...items(1000) },
})).body.preOrder;
const offer = (method, id, { token = west, body, path = "" } = {}) => api.request(method, `/pre-orders/${id}/offer${path}`, { token, body });
const page = async (token) => api.request("GET", `/public/offers/${token}`);

before(async () => {
  api = await startServer();
  owner = await api.login();
  west = await user("оффер запад", "Запад", ["calculation"]);
  east = await user("оффер восток", "Восток", ["calculation"]);
  reader = await user("оффер заказы", "Запад", ["can_write_orders"]);
});
after(() => api.stop());
beforeEach(async () => {
  deleted = [];
  for (const m of ["PreOrders", "Offer", "Notification"]) await models[m].destroy({ where: {} });
});

test("клиент видит снимок: цены, картинки, без личных данных; правка — только после обновления", async () => {
  const { id } = await create();
  const [mockup, photo, hidden] = [key(), key(), key()];
  for (const k of [photo, hidden]) assert.equal((await offer("POST", id, { path: "/photos", body: { key: k } })).status, 200);
  const sent = (await offer("PUT", id, { body: { product: true, mockups: [mockup], photos: [photo], hidden: [hidden] } })).body;
  assert.deepEqual(sent.published.hidden, [hidden]); // снятая галочка запомнилась
  assert.match(sent.token, /^[0-9a-f]{32}$/);

  const first = await page(sent.token);
  assert.equal(first.status, 200);
  assert.ok(!("hidden" in first.body) && !JSON.stringify(first.body).includes(hidden));
  assert.deepEqual(first.body.materials, [{ name: "Стела", price: 1000, quantity: 2, sum: 2000 }]);
  assert.deepEqual(first.body.works, [{ name: "На стелі: Портрет", sum: 2000 }]);
  assert.deepEqual(first.body.services, [{ name: "Монтаж", sum: 500.5 }]);
  assert.equal(first.body.total, 4500.5);
  assert.equal(first.body.product, null); // просчёт не из заявки с сайта
  assert.equal(first.body.storeAddress, "Запад");
  assert.ok(first.body.mockups[0].endsWith(mockup) && first.body.photos.length === 1 && first.body.photos[0].endsWith(photo));
  assert.doesNotMatch(JSON.stringify(first.body), /Секретное|380000|внутреннее|managerId/);

  await api.request("PUT", `/pre-orders/update-preorder/${id}`, { token: west, body: { preOrderData: { name: "Памятник" }, ...items(3000) } });
  assert.equal((await page(sent.token)).body.total, 4500.5);
  const state = (await offer("GET", id)).body;
  assert.deepEqual([state.total, state.publishedTotal], [8500.5, 4500.5]);

  const again = (await offer("PUT", id, { body: { mockups: [], photos: [photo] } })).body;
  assert.equal(again.token, sent.token);
  assert.equal((await page(sent.token)).body.total, 8500.5);
  assert.deepEqual(deleted, [mockup]); // прежняя картинка макета больше не нужна
});

test("первое открытие — менеджеру один раз", async () => {
  const { id } = await create();
  const { token } = (await offer("PUT", id, { body: {} })).body;
  await Promise.all([page(token), page(token), page(token)]);
  await new Promise((r) => setTimeout(r, 100)); // уведомление пишется в фоне
  const { items: list } = (await api.request("GET", "/notifications", { token: west })).body;
  assert.equal(list.length, 1);
  assert.match(list[0].title, /^Клиент открыл предложение: просчёт №\d+ — Памятник$/);
});

test("аксессуары: с ИИ-фото попадают в предложение, клиент видит отправленные, чужие ссылки нельзя", async () => {
  const { id } = await create();
  const item = (n) => ({ name: `Ваза ${n}`, url: `https://crm-art-monolit-photos-bucket.s3.eu-north-1.amazonaws.com/products/${n}.webp` });
  await offer("POST", id, { path: "/photos", body: { key: key(), accessories: [item(1)] } });
  const state = (await offer("POST", id, { path: "/photos", body: { key: key(), accessories: [item(1), item(2)] } })).body;
  assert.deepEqual(state.accessories, [item(1), item(2)]);
  const { token, accessories } = (await offer("PUT", id, { body: { accessories: [item(2)] } })).body;
  assert.deepEqual(accessories, [item(2)]);
  assert.deepEqual((await page(token)).body.accessories, [item(2)]);
  const kept = (await offer("PUT", id, { body: {} })).body; // старая вкладка не присылает аксессуары
  assert.deepEqual(kept.accessories, [item(2)]);
  assert.deepEqual(kept.published.accessories, [item(2)]);
  for (const bad of [[{ name: "x", url: "https://evil.test/1.png" }], "x", [null]]) {
    assert.equal((await offer("PUT", id, { body: { accessories: bad } })).status, 400);
  }
});

test("макет нельзя привязать к несуществующему просчёту", async () => {
  const draft = (preOrderId) => api.request("POST", "/mockup-drafts", { token: west, body: { draft: { name: "Макет", data: {}, preOrderId } } });
  assert.equal((await draft("id")).status, 404);
  assert.equal((await draft((await create()).id)).status, 200);
});

test("права, чужой магазин, неверные картинки и ссылка", async () => {
  const { id } = await create();
  assert.equal((await offer("GET", id, { token: east })).status, 404);
  assert.equal((await offer("PUT", id, { token: east, body: {} })).status, 404);
  assert.equal((await offer("GET", id, { token: reader })).status, 200);
  assert.equal((await offer("PUT", id, { token: reader, body: {} })).status, 403);
  for (const bad of ["uploads/a.png", "mockups/../a.png", null]) {
    assert.equal((await offer("PUT", id, { body: { mockups: [bad] } })).status, 400);
    assert.equal((await offer("POST", id, { path: "/photos", body: { key: bad } })).status, 400);
  }
  for (const bad of ["x", [1], ["x".repeat(65)]]) assert.equal((await offer("PUT", id, { body: { hidden: bad } })).status, 400);
  const foreign = key(); // фото, которого нет в этом предложении, клиенту не попадёт
  const { token } = (await offer("PUT", id, { body: { photos: [foreign] } })).body;
  assert.deepEqual((await page(token)).body.photos, []);
  assert.equal((await page("0".repeat(32))).status, 404);
  assert.equal((await page("null")).status, 404);
});

test("фото удалили — у клиента остаётся до обновления; просчёт удалили — ссылка и файлы исчезают", async () => {
  const { id } = await create();
  const [photo, spare] = [key(), key()];
  const added = await Promise.all([photo, spare].map((k) => offer("POST", id, { path: "/photos", body: { key: k } })));
  assert.deepEqual(added.map((r) => r.status), [200, 200]);
  const { token } = (await offer("PUT", id, { body: { photos: [photo] } })).body;
  await offer("DELETE", id, { path: `/photos?key=${spare}` });
  await offer("DELETE", id, { path: `/photos?key=${photo}` });
  assert.deepEqual(deleted, [spare]);
  assert.equal((await page(token)).body.photos.length, 1);

  await api.request("DELETE", `/pre-orders/remove-order/${id}`, { token: west });
  assert.equal((await page(token)).status, 404);
  assert.deepEqual(deleted, [spare, photo]);
});

test("варианты: у каждого свои строки, итог и картинки; пустой клиент не видит; убранный уносит свои ИИ-фото", async () => {
  const rows = {
    preOrderMaterials: [{ name: "Арка", price: 100, quantity: 2, variant: 1 }, { name: "Стела", price: 300, variant: 3 }, { name: "Выбрать", price: 0, variant: 2 }],
    preOrderWorks: [{ name: "Портрет", price: 50, variant: 3 }],
    preOrderServices: [],
  };
  const { id } = (await api.request("POST", "/pre-orders/create-preorder", { token: west, body: { preOrderData: { name: "Группа", isDraft: true, variants: [1, 2, 3, "x", 3], variantNames: { 1: " С установкой ", 2: "", 7: "чужой" } }, ...rows } })).body.preOrder;
  const [photo1, photo3, mockup3, draftPhoto] = [key(), key(), key(), key()];
  await offer("POST", id, { path: "/photos", body: { key: photo1 } }); // без номера — первый вариант
  const added = (await offer("POST", id, { path: "/photos", body: { key: photo3, variant: 3 } })).body;
  assert.deepEqual(added.photos.map((p) => p.variant), [1, 3]);
  const sent = (await offer("PUT", id, { body: { mockups: [mockup3], mockupVariants: { [mockup3]: 3 }, photos: [photo1, photo3] } })).body;
  assert.deepEqual(sent.variants, [{ variant: 1, name: "С установкой", total: 200 }, { variant: 2, name: null, total: 0 }, { variant: 3, name: null, total: 350 }]);

  const { variants } = (await page(sent.token)).body;
  assert.deepEqual(variants.map((v) => v.name), ["С установкой", null]);
  assert.deepEqual(variants.map((v) => [v.variant, v.total, v.materials.length, v.works.length, v.mockups.length, v.photos.length]), [[1, 200, 1, 0, 0, 1], [3, 350, 1, 1, 1, 1]]);
  assert.ok(variants[1].photos[0].endsWith(photo3) && variants[1].mockups[0].endsWith(mockup3));

  await api.request("POST", "/mockup-drafts", { token: owner, body: { draft: { name: "Макет", data: { photos: [{ url: `http://s3/${draftPhoto}` }] }, preOrderId: id, variant: 3 } } });
  await api.request("POST", "/mockup-drafts", { token: owner, body: { draft: { name: "В заказе", data: {}, preOrderId: id, variant: 2 } } });
  await models.Orders.create({ order_number: "з-1", name: "Группа", preOrderId: id, variants: [2] });

  // старая вкладка: вариантов не прислала — список прежний
  await api.request("PUT", `/pre-orders/update-preorder/${id}`, { token: west, body: { preOrderData: { name: "Группа" }, ...rows } });
  assert.equal((await offer("GET", id)).body.variants.length, 3);
  await api.request("PUT", `/pre-orders/update-preorder/${id}`, { token: west, body: { preOrderData: { variants: [1] }, ...rows } });
  assert.deepEqual((await offer("GET", id)).body.photos.map((p) => p.key), [photo1]);
  assert.deepEqual((await models.MockupDrafts.findAll({ where: { preOrderId: id } })).map((d) => d.name), ["В заказе"]); // макет варианта из заказа остался, другой удалён
  assert.ok(deleted.includes(draftPhoto));
  assert.equal((await page(sent.token)).body.variants.length, 2); // клиент видит отправленное до «Обновить»
});

test("предложение, отправленное до появления вариантов, открывается одним вариантом", async () => {
  const { id } = await create();
  const { token } = (await offer("PUT", id, { body: {} })).body;
  const photo = key();
  const data = { name: "Старое", product: null, mockups: [], photos: [photo], materials: [], works: [], services: [{ name: "Монтаж", sum: 5 }], total: 5 };
  await models.Offer.update({ data }, { where: { token } });
  const { variants, name } = (await page(token)).body;
  assert.equal(name, "Старое");
  assert.equal(variants.length, 1);
  assert.deepEqual([variants[0].total, variants[0].services.length, variants[0].photos.length], [5, 1, 1]);
});

test("в заказ записывается, какие варианты просчёта выбраны; у макета — номер варианта", async () => {
  const { id } = await create();
  await api.request("POST", "/mockup-drafts", { token: owner, body: { draft: { name: "Макет", data: {}, preOrderId: id, variant: 2 } } });
  assert.deepEqual((await api.request("GET", `/mockup-drafts?preOrderId=${id}`, { token: owner })).body.drafts.map((d) => d.variant), [2]);
  const made = await api.request("POST", "/orders/create", { token: owner, body: { orderData: { name: "Заказ", variants: [2] }, orderDeads: [], orderMaterials: [], orderWorks: [], orderServices: [], preOrderId: id } });
  assert.equal(made.status, 200);
  assert.deepEqual(made.body.order.variants, [2]);
});

test("предпросмотр ссылки: картинка предложения, имя экранировано, открытием не считается", async () => {
  const { id } = await create();
  await models.PreOrders.update({ name: '"><script>' }, { where: { id } });
  const preview = async (token) => {
    const res = await fetch(`${api.base}/public/offers/${token}/preview`);
    return { status: res.status, text: await res.text() };
  };
  const image = (text) => text.match(/og:image" content="([^"]+)"/)[1];

  const { token } = (await offer("PUT", id, { body: {} })).body;
  const empty = await preview(token);
  assert.ok(!empty.text.includes("og:image"));
  assert.ok(!empty.text.includes('"><script>"'));
  assert.ok(empty.text.includes("&quot;&gt;&lt;script&gt;"));

  const [mockup, photo] = [key(), key()];
  await offer("PUT", id, { body: { mockups: [mockup] } });
  assert.ok(image((await preview(token)).text).endsWith(mockup));
  await offer("POST", id, { path: "/photos", body: { key: photo } });
  await offer("PUT", id, { body: { mockups: [mockup], photos: [photo] } });
  assert.ok(image((await preview(token)).text).endsWith(photo));

  assert.equal((await offer("GET", id)).body.openedAt, null);
  assert.equal((await preview("0".repeat(32))).status, 404);
});
