const express = require("express");
const cors = require("cors");
const path = require("path");
const { randomUUID } = require("crypto");
require("dotenv").config();

const { s3Public, fileUrl: s3FileUrl } = require("./s3Config");
const { authenticate, can, ownerOnly, wrap } = require("./middleware/auth");
const { blockBanned, strike, loadBans } = require("./middleware/ipBan");
const { Op } = require("sequelize");
const { models } = require("./models");
const { clientError } = require("./utils/clientError");

const app = express();
// IP клиента из X-Forwarded-For — только если запрос пришёл от прокси на этой же машине (nginx).
app.set("trust proxy", "loopback");
app.use(blockBanned);

// CORS_ORIGIN — список доменов фронта через запятую; не задан → открыт для всех (как было).
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") ?? "*" }));
app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ limit: "100mb", extended: true }));

// Права по методу: чтение и запись могут требовать разные ключи.
const perm = (read, write = read) => (req, res, next) => can(...(req.method === "GET" ? read : write))(req, res, next);

app.get("/", (req, res) => res.send("Привет, мир!"));
app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use("/auth", require("./routes/auth"));
// Страница клиента по ссылке — без входа.
app.use("/public/orders", require("./routes/publicOrder"));
app.use("/public/offers", require("./routes/publicOffer"));
// Главная: сводка по правам сотрудника.
app.use("/home", authenticate, can("orders", "can_write_orders", "calculation", "materials", "warehouse", "arrival", "defective"), require("./routes/home"));
// Колокольчик — у каждого свой, прав не нужно.
app.use("/notifications", authenticate, require("./routes/notifications"));
app.use("/arrival", authenticate, can("arrival"), require("./routes/arrival"));
app.use("/defective", authenticate, can("defective"), require("./routes/defective"));
app.use("/materials", authenticate, can("materials"), require("./routes/materials"));
app.use("/orders", authenticate, perm(["orders", "can_write_orders"], ["can_write_orders"]), require("./routes/orderRoutes"));
// Список магазинов нужен страницам заказов и просчётов; остальное в /owner — только владельцу.
app.use("/owner", authenticate, (req, res, next) => (req.method === "GET" && req.path === "/stores" ? next() : ownerOnly(req, res, next)), require("./routes/owner"));
// Просчёты читает и тот, кто пишет заказы (перевод просчёта идёт через /orders/create).
app.use("/pre-orders", authenticate, perm(["calculation", "can_write_orders"], ["calculation"]), require("./routes/preOrdersCalc"));
// Склад читают страницы заказов (выбор материалов); менять — только с правом склада.
// Миниатюра памятника по ссылке на сайт — для списков и карточек заказов и просчётов.
app.use("/site-products", authenticate, can("orders", "can_write_orders", "calculation"), require("./routes/siteProducts"));
// Заявки с сайта: список и статусы (хранятся на сайте).
app.use("/site-leads", authenticate, can("calculation"), require("./routes/siteLeads"));
// Готовые памятники с сайта для конструктора макета.
app.use("/mockup-variants", authenticate, can("can_write_orders", "calculation"), require("./routes/mockupVariants"));
// Читать (есть ли макет у заказа) может и «Заказы»; править и ИИ — только «Вносить заказы» и просчёты.
app.use("/mockup-drafts", authenticate, perm(["orders", "can_write_orders", "calculation"], ["can_write_orders", "calculation"]), require("./routes/mockupDrafts"));
app.use("/warehouse", authenticate, perm(["warehouse", "orders", "can_write_orders", "calculation"], ["warehouse"]), require("./routes/warehouse"));

// Документация API — экран «Документация» → «Разработчику».
app.use("/docs", authenticate, can("docs_dev"), require("./routes/docs"));

app.post("/api/s3-presigned-url", authenticate, can("can_write_orders"), wrap(async (req, res) => {
  const { fileName } = req.body;
  if (!fileName) return res.status(400).json({ error: "fileName обязателен" });

  const fileKey = `uploads/${randomUUID()}${path.extname(fileName).toLowerCase()}`;
  const presignedUrl = await s3Public.getSignedUrlPromise("putObject", {
    Bucket: process.env.S3_BUCKET_NAME,
    Key: fileKey,
    Expires: 300,
  });
  res.json({ presignedUrl, fileUrl: s3FileUrl(fileKey), fileKey });
}));

app.use((req, res) => {
  strike(req, "notFound");
  res.status(404).json({ message: "Не найдено" });
});
// Детали ошибки — только в лог, клиенту не отдаём.
app.use((err, req, res, next) => {
  // Неверные данные (не число в денежном поле, слишком длинный текст) — ошибка клиента, а не сервера
  const message = clientError(err);
  if (message) return res.status(400).json({ message });
  console.error(err);
  // Журнал ошибок хранит 30 дней: старые записи удаляются при каждой новой.
  const log = {
    userId: req.user?.id ?? null,
    method: req.method,
    path: req.originalUrl.slice(0, 500),
    message: String(err.message ?? err).slice(0, 1000),
    stack: err.stack ?? null,
  };
  models.ErrorLog.destroy({ where: { createdAt: { [Op.lt]: new Date(Date.now() - 30 * 864e5) } } })
    .then(() => models.ErrorLog.create(log))
    .catch((error) => console.error("Журнал ошибок:", error.message));
  res.status(500).json({ message: "Ошибка сервера" });
});

if (require.main === module) {
  const appPort = process.env.APP_PORT || 8000;
  const settings = require("./services/settings");
  // Боты стартуют с токенами из «Настроек» (или .env); БД недоступна — только .env.
  settings.loadSettings().catch((error) => console.error("Настройки не загружены:", error.message)).then(() => {
    settings.applySettings();
    require("./services/stuckOrders").startStuckDigest();
    require("./services/mockups").startJournalPrune();
  });
  loadBans().catch((error) => console.error("Баны IP не загружены:", error.message));
  app.listen(appPort, () => console.log(`Приложение запущено на http://localhost:${appPort}`));
}

module.exports = app;
