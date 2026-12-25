const path = require("path");
const { randomUUID } = require("crypto");
const { Router } = require("express");
const { Op } = require("sequelize");
const { models } = require("../models");
const { s3Public, fileUrl } = require("../s3Config");
const { wrap } = require("../middleware/auth");
const { deleteFileFromS3 } = require("../services/photoService");
const { removeMockup } = require("../services/mockups");
const { variantOf } = require("../utils/variants");
const { startVisualization, visualizationJob, siteAccessories, VARIANT_COUNTS } = require("../services/visualize");

// Черновики конструктора макета. Каждый видит и меняет свои, владелец — все.
// Предварительные макеты просчёта (?preOrderId=) видят все, кому открыт просчёт или заказ: менеджер, дизайнер.
const router = Router();
const JOURNAL_PAGE = 30;
const { MockupDrafts, MockupJournal, MockupPrompts, MockupResources, PreOrders, User } = models;
const mine = (req) => (req.currentUser.isOwner ? {} : { userId: req.currentUser.id });
const fields = ["name", "data"];
// Удалять можно только файлы конструктора, не фото заказов.
const MOCKUP_KEY = /^mockups\/[0-9a-f-]{36}\.[a-z]+$/;
// Ресурсы — в своей папке: под MOCKUP_KEY не подходят, поэтому не удаляются вместе с фото или черновиком.
const RESOURCE_KEY = /^mockups\/resources\/[0-9a-f-]{36}\.[a-z]+$/;
// Журнал ИИ-фото — тоже в своей папке, файл удаляется только вместе с записью журнала.
const JOURNAL_KEY = /^mockups\/journal\/[0-9a-f-]{36}\.[a-z]+$/;

router.get("/", wrap(async (req, res) => {
  const preOrderId = req.query.preOrderId ? String(req.query.preOrderId) : null;
  const drafts = await MockupDrafts.findAll({
    where: preOrderId ? { preOrderId } : mine(req),
    attributes: ["id", "userId", "name", "data", "variant", "updatedAt"],
    include: { model: User, as: "author", attributes: ["name"] },
    order: [["updatedAt", "DESC"]],
    limit: 200,
  });
  // Обычный список: хватает картинки памятника, весь макет отдаём при открытии.
  // Макеты просчёта — их немного, отдаём целиком: по ним рисуется превью и скачиваются фото.
  res.json({
    drafts: drafts.map((d) => ({
      id: d.id,
      name: d.name,
      previewUrl: d.data?.product?.url ?? null,
      author: d.author?.name ?? null,
      updatedAt: d.updatedAt,
      mine: d.userId === req.currentUser.id || req.currentUser.isOwner,
      ...(preOrderId && { data: d.data, variant: d.variant }),
    })),
  });
}));

// Визуализация на кладбище: макет (и фото участка) заранее загружены в mockups/, аксессуары — с сайта.
router.post("/visualize", wrap(async (req, res) => {
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ message: "Генерация не настроена: нет ключа OpenAI" });
  const { mockupKey, plotKey, prompt } = req.body ?? {};
  const accessories = siteAccessories(req.body?.accessories, 8);
  if (!MOCKUP_KEY.test(String(mockupKey)) || (plotKey && !MOCKUP_KEY.test(String(plotKey))))
    return res.status(400).json({ message: "Нет картинки макета" });
  if (!accessories) return res.status(400).json({ message: "Аксессуары — только из каталога сайта" });
  const id = startVisualization({
    mockupKey,
    plotKey: plotKey || null,
    accessories,
    prompt: String(prompt ?? "").slice(0, 1000).trim(),
    count: VARIANT_COUNTS.includes(Number(req.body?.count)) ? Number(req.body.count) : 1,
  }, req.currentUser.id);
  res.json({ id });
}));

// Быстрые фразы и шаблоны (с названием) для ИИ-фото — общие: сохранил один, пользуются все.
// Удалить может автор или владелец.
router.get("/prompts", wrap(async (req, res) => {
  const prompts = await MockupPrompts.findAll({ attributes: ["id", "title", "text", "userId"], order: [["createdAt", "ASC"]], limit: 200 });
  res.json({
    prompts: prompts.map((p) => ({ id: p.id, title: p.title, text: p.text, mine: p.userId === req.currentUser.id || req.currentUser.isOwner })),
  });
}));

router.post("/prompts", wrap(async (req, res) => {
  const text = String(req.body?.text ?? "").trim().slice(0, 1000);
  const title = String(req.body?.title ?? "").trim().slice(0, 60) || null;
  if (!text) return res.status(400).json({ message: "Пустая фраза" });
  const [prompt] = await MockupPrompts.findOrCreate({ where: { title, text }, defaults: { userId: req.currentUser.id } });
  res.json({ prompt: { id: prompt.id, title: prompt.title, text: prompt.text, mine: true } });
}));

router.delete("/prompts/:id", wrap(async (req, res) => {
  const removed = await MockupPrompts.destroy({ where: { ...mine(req), id: req.params.id } });
  if (!removed) return res.status(404).json({ message: "Фраза не найдена" });
  res.json({ message: "Фраза удалена" });
}));

// Загруженные картинки: ресурсы (part: стекло, плиты), свои памятники (monument) и картинки для ИИ-фото (ai).
// Общие для всех, удалить может автор или владелец.
const KINDS = ["part", "monument", "ai"];
const resourceJson = (r, req) => ({ id: r.id, name: r.name, url: fileUrl(r.fileKey), mine: r.userId === req.currentUser.id || req.currentUser.isOwner });

router.get("/resources", wrap(async (req, res) => {
  if (!KINDS.includes(req.query.kind)) return res.status(400).json({ message: "Неизвестный раздел" });
  const resources = await MockupResources.findAll({ where: { kind: req.query.kind }, order: [["createdAt", "DESC"]] });
  res.json({ resources: resources.map((r) => resourceJson(r, req)) });
}));

router.post("/resources", wrap(async (req, res) => {
  const fileKey = String(req.body?.fileKey ?? "");
  const name = String(req.body?.name ?? "").trim().slice(0, 120);
  const kind = req.body?.kind;
  if (!KINDS.includes(kind)) return res.status(400).json({ message: "Неизвестный раздел" });
  if (!RESOURCE_KEY.test(fileKey)) return res.status(400).json({ message: "Это не файл ресурса" });
  if (!name) return res.status(400).json({ message: "Нет названия" });
  const resource = await MockupResources.create({ kind, name, fileKey, userId: req.currentUser.id });
  res.json({ resource: resourceJson(resource, req) });
}));

// Файл в хранилище оставляем: картинка может стоять в сохранённых макетах, просчётах и предложениях.
router.delete("/resources/:id", wrap(async (req, res) => {
  const removed = await MockupResources.destroy({ where: { ...mine(req), id: req.params.id } });
  if (!removed) return res.status(404).json({ message: "Ресурс не найден" });
  res.json({ message: "Ресурс удалён" });
}));

// Журнал ИИ-фото: менеджер сохраняет удачное фото кнопкой, все видят и берут промт. Удаляет автор или владелец.
const journalJson = (j, req) => ({
  id: j.id,
  prompt: j.prompt,
  accessories: j.accessories,
  url: fileUrl(j.fileKey),
  author: j.author?.name ?? null,
  createdAt: j.createdAt,
  mine: j.userId === req.currentUser.id || req.currentUser.isOwner,
});

// ?before=<createdAt последней записи> — следующая страница.
router.get("/journal", wrap(async (req, res) => {
  const before = req.query.before ? new Date(String(req.query.before)) : null;
  const items = await MockupJournal.findAll({
    where: before && !isNaN(before) ? { createdAt: { [Op.lt]: before } } : {},
    include: { model: User, as: "author", attributes: ["name"] },
    order: [["createdAt", "DESC"]],
    limit: JOURNAL_PAGE,
  });
  res.json({ items: items.map((j) => journalJson(j, req)), more: items.length === JOURNAL_PAGE });
}));

router.post("/journal", wrap(async (req, res) => {
  const fileKey = String(req.body?.fileKey ?? "");
  if (!JOURNAL_KEY.test(fileKey)) return res.status(400).json({ message: "Это не файл журнала" });
  const accessories = siteAccessories(req.body?.accessories, 8);
  if (!accessories) return res.status(400).json({ message: "Аксессуары — только из каталога сайта" });
  const entry = await MockupJournal.create({
    fileKey,
    accessories,
    prompt: String(req.body?.prompt ?? "").slice(0, 1000).trim(),
    userId: req.currentUser.id,
  });
  entry.author = req.currentUser;
  res.json({ item: journalJson(entry, req) });
}));

router.delete("/journal/:id", wrap(async (req, res) => {
  const entry = await MockupJournal.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!entry) return res.status(404).json({ message: "Запись журнала не найдена" });
  await entry.destroy();
  await deleteFileFromS3(entry.fileKey).catch(console.error);
  res.json({ message: "Запись журнала удалена" });
}));

router.get("/visualize/:id", wrap(async (req, res) => {
  const job = visualizationJob(req.params.id);
  if (!job) return res.status(404).json({ message: "Генерация не найдена" });
  res.json(job);
}));

router.get("/:id", wrap(async (req, res) => {
  const draft = await MockupDrafts.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!draft) return res.status(404).json({ message: "Черновик не найден" });
  res.json({ draft });
}));

router.post("/", wrap(async (req, res) => {
  const preOrderId = req.body.draft?.preOrderId;
  if (preOrderId && !(await PreOrders.findByPk(preOrderId))) return res.status(404).json({ message: "Просчёт не найден" });
  const draft = await MockupDrafts.create({ ...req.body.draft, variant: variantOf(req.body.draft?.variant), userId: req.currentUser.id }, { fields: [...fields, "userId", "preOrderId", "variant"] });
  res.json({ draft: { id: draft.id, updatedAt: draft.updatedAt } });
}));

router.put("/:id", wrap(async (req, res) => {
  const draft = await MockupDrafts.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!draft) return res.status(404).json({ message: "Черновик не найден" });
  await draft.update(req.body.draft ?? {}, { fields });
  res.json({ draft: { id: draft.id, updatedAt: draft.updatedAt } });
}));

// Фото убрали с макета — файл из хранилища. Ключ — случайный uuid, чужой не угадать.
router.delete("/photo", wrap(async (req, res) => {
  const key = String(req.query.key ?? "");
  if (!MOCKUP_KEY.test(key)) return res.status(400).json({ message: "Это не фото конструктора" });
  await deleteFileFromS3(key);
  res.json({ message: "Фото удалено" });
}));

router.delete("/:id", wrap(async (req, res) => {
  const draft = await MockupDrafts.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!draft) return res.status(404).json({ message: "Черновик не найден" });
  await removeMockup(draft);
  res.json({ message: "Черновик удалён" });
}));

// Ссылка для загрузки фото черновика: конструктор доступен и тем, кто заказы только читает.
router.post("/upload-url", wrap(async (req, res) => {
  const ext = path.extname(String(req.body.fileName ?? "")).toLowerCase();
  if (![".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"].includes(ext)) return res.status(400).json({ message: "Нужна картинка" });
  const folder = req.body.resource ? "resources/" : req.body.journal ? "journal/" : "";
  const fileKey = `mockups/${folder}${randomUUID()}${ext}`;
  const presignedUrl = await s3Public.getSignedUrlPromise("putObject", { Bucket: process.env.S3_BUCKET_NAME, Key: fileKey, Expires: 300 });
  res.json({ presignedUrl, fileUrl: fileUrl(fileKey), fileKey });
}));

module.exports = router;
