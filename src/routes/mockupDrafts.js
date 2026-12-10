const path = require("path");
const { randomUUID } = require("crypto");
const { Router } = require("express");
const { models } = require("../models");
const { s3Public, fileUrl } = require("../s3Config");
const { wrap } = require("../middleware/auth");

// Черновики конструктора макета. Каждый видит и меняет свои, владелец — все.
const router = Router();
const { MockupDrafts, User } = models;
const mine = (req) => (req.currentUser.isOwner ? {} : { userId: req.currentUser.id });
const fields = ["name", "data"];

router.get("/", wrap(async (req, res) => {
  const drafts = await MockupDrafts.findAll({
    where: mine(req),
    attributes: ["id", "name", "data", "updatedAt"],
    include: { model: User, as: "author", attributes: ["name"] },
    order: [["updatedAt", "DESC"]],
    limit: 200,
  });
  // В списке хватает картинки памятника — весь макет отдаём при открытии.
  res.json({
    drafts: drafts.map((d) => ({ id: d.id, name: d.name, previewUrl: d.data?.product?.url ?? null, author: d.author?.name ?? null, updatedAt: d.updatedAt })),
  });
}));

router.get("/:id", wrap(async (req, res) => {
  const draft = await MockupDrafts.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!draft) return res.status(404).json({ message: "Черновик не найден" });
  res.json({ draft });
}));

router.post("/", wrap(async (req, res) => {
  const draft = await MockupDrafts.create({ ...req.body.draft, userId: req.currentUser.id }, { fields: [...fields, "userId"] });
  res.json({ draft: { id: draft.id, updatedAt: draft.updatedAt } });
}));

router.put("/:id", wrap(async (req, res) => {
  const draft = await MockupDrafts.findOne({ where: { ...mine(req), id: req.params.id } });
  if (!draft) return res.status(404).json({ message: "Черновик не найден" });
  await draft.update(req.body.draft ?? {}, { fields });
  res.json({ draft: { id: draft.id, updatedAt: draft.updatedAt } });
}));

// ponytail: фото черновика в S3 не удаляем — чистка не стоит отдельного кода.
router.delete("/:id", wrap(async (req, res) => {
  const count = await MockupDrafts.destroy({ where: { ...mine(req), id: req.params.id } });
  if (!count) return res.status(404).json({ message: "Черновик не найден" });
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
