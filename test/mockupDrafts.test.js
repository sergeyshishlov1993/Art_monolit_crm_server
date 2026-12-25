const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");
const { models } = require("../src/models");
const { s3 } = require("../src/s3Config");

// S3 в тестах выключен — подменяем удаление, чтобы видеть, какие файлы сервер пытался удалить.
let deletedKeys = [];
s3.deleteObject = ({ Key }) => {
  deletedKeys.push(Key);
  return { promise: async () => {} };
};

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
  manager = await userWith(["can_write_orders"]);
  other = await userWith(["can_write_orders"]);
});
after(() => api.stop());
beforeEach(async () => {
  deletedKeys = [];
  await models.MockupDrafts.destroy({ where: {} });
});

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

test("фото конструктора: удаляется из хранилища, чужие файлы — нет; черновик уходит вместе с фото", async () => {
  const key = "mockups/0b6f1f2e-6a8c-4f7e-9a51-3d2c1b0a9f8e.jpg";
  assert.equal((await api.request("DELETE", `/mockup-drafts/photo?key=${key}`, { token: manager })).status, 200);
  assert.equal((await api.request("DELETE", "/mockup-drafts/photo?key=uploads/order.jpg", { token: manager })).status, 400);
  assert.deepEqual(deletedKeys, [key]);

  deletedKeys = [];
  const data = { ...draft.data, photos: [{ url: `https://bucket.s3.amazonaws.com/${key}` }] };
  const { id } = (await api.request("POST", "/mockup-drafts", { token: manager, body: { draft: { ...draft, data } } })).body.draft;
  assert.equal((await api.request("DELETE", `/mockup-drafts/${id}`, { token: manager })).status, 200);
  assert.deepEqual(deletedKeys, [key]);
});

test("предварительный макет просчёта: виден всем по preOrderId вместе с макетом, менять может только автор", async () => {
  const { id: preOrderId } = await models.PreOrders.create({ name: "Просчёт", isDraft: true });
  const { id } = (await api.request("POST", "/mockup-drafts", { token: manager, body: { draft: { ...draft, preOrderId } } })).body.draft;
  await api.request("POST", "/mockup-drafts", { token: manager, body: { draft } }); // обычный черновик — не в списке просчёта

  const list = (await api.request("GET", `/mockup-drafts?preOrderId=${preOrderId}`, { token: other })).body.drafts;
  assert.deepEqual(list.map((d) => [d.id, d.mine, d.data.product.url]), [[id, false, "https://x/p.webp"]]);
  assert.equal((await api.request("PUT", `/mockup-drafts/${id}`, { token: other, body: { draft: { name: "x" } } })).status, 404);
});

test("визуализация: принимает только файлы конструктора и картинки каталога", async () => {
  const saved = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test";
  try {
    const post = (body) => api.request("POST", "/mockup-drafts/visualize", { token: manager, body });
    assert.equal((await post({ mockupKey: "uploads/x.png" })).status, 400);
    assert.equal((await post({ mockupKey: "mockups/00000000-0000-0000-0000-000000000000.png", accessories: [{ name: "x", url: "http://evil/x.png" }] })).status, 400);
    assert.equal((await api.request("GET", "/mockup-drafts/visualize/nope", { token: manager })).status, 404);
  } finally {
    process.env.OPENAI_API_KEY = saved;
  }
});

test("визуализация: промпт — ясное небо, аксессуары по номерам картинок, пожелания менеджера", () => {
  const { buildPrompt } = require("../src/services/visualize");
  const prompt = buildPrompt({ hasPlot: true, accessories: [{ name: "Лампада" }, { name: "Лавка" }], prompt: "лавка справа" });
  assert.match(prompt, /clean blue sky/);
  assert.match(prompt, /Лампада \(image 3\), Лавка \(image 4\)/);
  assert.match(prompt, /лавка справа/);

  const scene = buildPrompt({
    hasPlot: false,
    accessories: [{ name: "Ваза" }, { name: "Огорожа", group: "landscaping" }, { name: "Лампада" }, { name: "Плити", group: "landscaping" }],
    prompt: "",
  });
  assert.match(scene, /next to the memorial[^\n]*: Ваза \(image 2\), Лампада \(image 4\)\./);
  assert.match(scene, /Landscape the grave plot[^\n]*: Огорожа \(image 3\), Плити \(image 5\)\. A fence goes around the perimeter/);
  assert.doesNotMatch(buildPrompt({ hasPlot: false, accessories: [{ name: "Ваза" }], prompt: "" }), /Landscape/);
});

test("быстрые фразы: общие для всех, без дублей, удаляет автор", async () => {
  const add = (token, text) => api.request("POST", "/mockup-drafts/prompts", { token, body: { text } });
  const { id } = (await add(manager, "  плитка вокруг ")).body.prompt;
  assert.equal((await add(other, "плитка вокруг")).body.prompt.id, id); // та же фраза — не дублируется
  assert.equal((await add(manager, "   ")).status, 400);

  const template = (await api.request("POST", "/mockup-drafts/prompts", { token: manager, body: { title: " Стандарт ", text: "плитка вокруг" } })).body.prompt;
  assert.notEqual(template.id, id); // шаблон с тем же текстом — отдельная запись

  const list = (await api.request("GET", "/mockup-drafts/prompts", { token: other })).body.prompts;
  const pick = (key) => list.find((p) => p.id === key);
  assert.deepEqual([pick(id), pick(template.id)].map((p) => [p.title, p.text, p.mine]), [
    [null, "плитка вокруг", false],
    ["Стандарт", "плитка вокруг", false],
  ]);
  assert.equal((await api.request("DELETE", `/mockup-drafts/prompts/${id}`, { token: other })).status, 404);
  assert.equal((await api.request("DELETE", `/mockup-drafts/prompts/${id}`, { token: manager })).status, 200);
});

test("визуализация: в инструкции реальные размеры, цветник не раздувать", () => {
  const { buildPrompt } = require("../src/services/visualize");
  assert.match(buildPrompt({ hasPlot: false, accessories: [], prompt: "" }), /flower bed is about 100 × 50 cm[\s\S]*Never make the flower bed/);
  assert.match(buildPrompt({ hasPlot: false, accessories: [], prompt: "" }), /vases and lamps are small: 25, 30 or 40 cm tall — a quarter to a third of the stele height[\s\S]*a vase or a lamp is never knee-high/);
});

test("ИИ-фото: картинки только с сайта или из ресурсов CRM", () => {
  const { siteAccessories } = require("../src/services/visualize");
  const { fileUrl } = require("../src/s3Config");
  const site = { name: "Ваза", url: "https://crm-art-monolit-photos-bucket.s3.eu-north-1.amazonaws.com/products/vaza.webp" };
  const own = { name: "Своя ограда", url: fileUrl("mockups/resources/00000000-0000-0000-0000-000000000000.png") };
  assert.deepEqual(siteAccessories([site, own], 8), [site, own]);
  assert.equal(siteAccessories([{ name: "x", url: fileUrl("mockups/journal/a.png") }], 8), null);
  assert.equal(siteAccessories([{ name: "x", url: "https://evil.example/products/a.png" }], 8), null);
});

test("ресурсы: раздел картинок для ИИ-фото", async () => {
  const { fileKey } = (await api.request("POST", "/mockup-drafts/upload-url", { token: manager, body: { fileName: "ograda.png", resource: true } })).body;
  const added = await api.request("POST", "/mockup-drafts/resources", { token: manager, body: { kind: "ai", fileKey, name: "Ограда" } });
  assert.equal(added.status, 200);
  const list = (await api.request("GET", "/mockup-drafts/resources?kind=ai", { token: manager })).body.resources;
  assert.ok(list.some((r) => r.id === added.body.resource.id));
});

test("ресурсы и свои памятники: общие для всех, удаляет автор, файл не удаляется вместе с фото и черновиком", async () => {
  const { fileKey, fileUrl } = (await api.request("POST", "/mockup-drafts/upload-url", { token: manager, body: { fileName: "steklo.png", resource: true } })).body;
  assert.match(fileKey, /^mockups\/resources\//);
  const add = (body) => api.request("POST", "/mockup-drafts/resources", { token: manager, body });
  assert.equal((await add({ kind: "part", fileKey: "uploads/order.png", name: "x" })).status, 400);
  assert.equal((await add({ kind: "part", fileKey, name: " " })).status, 400);
  assert.equal((await add({ kind: "x", fileKey, name: "x" })).status, 400);
  const { id } = (await add({ kind: "part", fileKey, name: " Стекло " })).body.resource;

  const list = (await api.request("GET", "/mockup-drafts/resources?kind=part", { token: other })).body.resources;
  const monuments = (await api.request("GET", "/mockup-drafts/resources?kind=monument", { token: other })).body.resources;
  assert.ok(!monuments.some((r) => r.id === id));
  assert.deepEqual(list.find((r) => r.id === id), { id, name: "Стекло", url: fileUrl, mine: false });

  assert.equal((await api.request("DELETE", `/mockup-drafts/photo?key=${fileKey}`, { token: manager })).status, 400);
  const data = { ...draft.data, photos: [{ url: fileUrl }] };
  const saved = (await api.request("POST", "/mockup-drafts", { token: manager, body: { draft: { ...draft, data } } })).body.draft;
  await api.request("DELETE", `/mockup-drafts/${saved.id}`, { token: manager });

  assert.equal((await api.request("DELETE", `/mockup-drafts/resources/${id}`, { token: other })).status, 404);
  assert.equal((await api.request("DELETE", `/mockup-drafts/resources/${id}`, { token: manager })).status, 200);
  assert.deepEqual(deletedKeys, []);
});

test("журнал ИИ-фото: сохраняется по кнопке, общий для всех, удаляет автор вместе с файлом, старше 90 дней чистится", async () => {
  const { fileKey, fileUrl } = (await api.request("POST", "/mockup-drafts/upload-url", { token: manager, body: { fileName: "photo.png", journal: true } })).body;
  assert.match(fileKey, /^mockups\/journal\//);
  const glass = { name: "Ваза", url: "https://crm-art-monolit-photos-bucket.s3.eu-north-1.amazonaws.com/products/vase.webp" };
  const add = (body) => api.request("POST", "/mockup-drafts/journal", { token: manager, body });
  assert.equal((await add({ fileKey: "mockups/11111111-1111-1111-1111-111111111111.png", accessories: [] })).status, 400);
  assert.equal((await add({ fileKey, accessories: [{ name: "x", url: "https://evil/x.png" }] })).status, 400);
  const saved = await add({ fileKey, prompt: " плитка вокруг ", accessories: [glass] });
  assert.equal(saved.status, 200);
  const { id } = saved.body.item;

  const { items, more } = (await api.request("GET", "/mockup-drafts/journal", { token: other })).body;
  const item = items.find((j) => j.id === id);
  assert.equal(more, false);
  assert.deepEqual([item.prompt, item.accessories, item.url, item.mine], ["плитка вокруг", [glass], fileUrl, false]);
  assert.ok(item.author);
  const later = (await api.request("GET", `/mockup-drafts/journal?before=${encodeURIComponent(item.createdAt)}`, { token: other })).body.items;
  assert.ok(!later.some((j) => j.id === id));

  // файл журнала не удаляется как фото конструктора
  assert.equal((await api.request("DELETE", `/mockup-drafts/photo?key=${fileKey}`, { token: manager })).status, 400);
  assert.equal((await api.request("DELETE", `/mockup-drafts/journal/${id}`, { token: other })).status, 404);
  assert.equal((await api.request("DELETE", `/mockup-drafts/journal/${id}`, { token: manager })).status, 200);
  assert.deepEqual(deletedKeys, [fileKey]);

  const { pruneJournal, JOURNAL_DAYS } = require("../src/services/mockups");
  const day = 24 * 60 * 60 * 1000;
  const make = (key, age) => {
    const at = new Date(Date.now() - age * day);
    return models.MockupJournal.create({ userId: "u", fileKey: key, accessories: [], createdAt: at, updatedAt: at }, { silent: true });
  };
  await make("mockups/journal/old.png", JOURNAL_DAYS + 1);
  const fresh = await make("mockups/journal/fresh.png", JOURNAL_DAYS - 1);
  deletedKeys = [];
  assert.equal(await pruneJournal(), 1);
  assert.deepEqual(deletedKeys, ["mockups/journal/old.png"]);
  assert.ok(await models.MockupJournal.findByPk(fresh.id));
  await models.MockupJournal.destroy({ where: {} });
});

test("визуализация: несколько вариантов за один запрос к OpenAI", async () => {
  const { startVisualization, visualizationJob } = require("../src/services/visualize");
  const savedGet = s3.getObject;
  const savedFetch = global.fetch;
  let sentN;
  s3.getObject = () => ({ promise: async () => ({ Body: Buffer.from("png"), ContentType: "image/png" }) });
  global.fetch = async (url, options) => {
    if (!String(url).includes("api.openai.com")) return savedFetch(url, options);
    sentN = options.body.get("n");
    const data = Array.from({ length: Number(sentN) }, (_, i) => ({ b64_json: `img${i}` }));
    return new Response(JSON.stringify({ data, usage: { output_tokens: 10 } }), { status: 200 });
  };
  try {
    const id = startVisualization({ mockupKey: "mockups/00000000-0000-0000-0000-000000000000.png", plotKey: null, accessories: [], prompt: "", count: 2 }, "u");
    for (let i = 0; i < 50 && visualizationJob(id).status === "pending"; i++) await new Promise((r) => setTimeout(r, 20));
    const job = visualizationJob(id);
    assert.equal(sentN, "2");
    assert.deepEqual(job.images, ["data:image/png;base64,img0", "data:image/png;base64,img1"]);
    assert.equal(job.image, job.images[0]);
  } finally {
    s3.getObject = savedGet;
    global.fetch = savedFetch;
  }
});
