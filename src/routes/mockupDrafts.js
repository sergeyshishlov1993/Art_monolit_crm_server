const path = require("path");
const { randomUUID } = require("crypto");
const { Router } = require("express");
const { models } = require("../models");
const { s3Public, fileUrl } = require("../s3Config");
const { wrap } = require("../middleware/auth");
const { deleteFileFromS3 } = require("../services/photoService");
const { startVisualization, visualizationJob, SITE_IMAGES } = require("../services/visualize");

// Черновики конструктора макета. Каждый видит и меняет свои, владелец — все.
// Предварительные макеты просчёта (?preOrderId=) видят все, кому открыт просчёт или заказ: менеджер, дизайнер.
const router = Router();
const { MockupDrafts, MockupPrompts, User } = models;
const mine = (req) => (req.currentUser.isOwner ? {} : { userId: req.currentUser.id });
const fields = ["name", "data"];
// Удалять можно только файлы конструктора, не фото заказов.
const MOCKUP_KEY = /^mockups\/[0-9a-f-]{36}\.[a-z]+$/;
const keyOf = (url) => String(url ?? "").match(/mockups\/[0-9a-f-]{36}\.[a-z]+$/)?.[0];

router.get("/", wrap(async (req, res) => {
  const preOrderId = req.query.preOrderId ? String(req.query.preOrderId) : null;
  const drafts = await MockupDrafts.findAll({
    where: preOrderId ? { preOrderId } : mine(req),
    attributes: ["id", "userId", "name", "data", "updatedAt"],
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
      ...(preOrderId && { data: d.data }),
    })),
  });
}));

// Визуализация на кладбище: макет (и фото участка) заранее загружены в mockups/, аксессуары — с сайта.
router.post("/visualize", wrap(async (req, res) => {
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ message: "Генерация не настроена: нет ключа OpenAI" });
  const { mockupKey, plotKey, prompt } = req.body ?? {};
  const accessories = Array.isArray(req.body?.accessories) ? req.body.accessories.slice(0, 8) : [];
  if (!MOCKUP_KEY.test(String(mockupKey)) || (plotKey && !MOCKUP_KEY.test(String(plotKey))))
    return res.status(400).json({ message: "Нет картинки макета" });
  if (accessories.some((a) => typeof a?.name !== "string" || !String(a?.url).startsWith(SITE_IMAGES)))
    return res.status(400).json({ message: "Аксессуары — только из каталога сайта" });
  const id = startVisualization({
    mockupKey,
    plotKey: plotKey || null,
    accessories: accessories.map((a) => ({ name: a.name.slice(0, 100), url: a.url })),
    prompt: String(prompt ?? "").slice(0, 1000).trim(),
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
  const draft = await MockupDrafts.create({ ...req.body.draft, userId: req.currentUser.id }, { fields: [...fields, "userId", "preOrderId"] });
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

// Черновик удаляется вместе со своими фото в хранилище.
router.delete("/:id", wrap(async (req, res) => {
  const draft = await MockupDrafts.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!draft) return res.status(404).json({ message: "Черновик не найден" });
  await draft.destroy();
  await Promise.all((draft.data?.photos ?? []).map((p) => keyOf(p.url)).filter(Boolean).map(deleteFileFromS3));
  res.json({ message: "Черновик удалён" });
}));

// Ссылка для загрузки фото черновика: конструктор доступен и тем, кто заказы только читает.
router.post("/upload-url", wrap(async (req, res) => {
  const ext = path.extname(String(req.body.fileName ?? "")).toLowerCase();
  if (![".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"].includes(ext)) return res.status(400).json({ message: "Нужна картинка" });
  const fileKey = `mockups/${randomUUID()}${ext}`;
  const presignedUrl = await s3Public.getSignedUrlPromise("putObject", { Bucket: process.env.S3_BUCKET_NAME, Key: fileKey, Expires: 300 });
  res.json({ presignedUrl, fileUrl: fileUrl(fileKey), fileKey });
}));

module.exports = router;
