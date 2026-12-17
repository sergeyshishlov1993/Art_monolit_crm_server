const { models } = require("../models");
const { configureBots } = require("../middleware/bots");
const { configureClientBot } = require("./clientBot");

// Настройки CRM из таблицы Settings (кэш в памяти процесса). Не задано в CRM — берём из .env.
// ponytail: кэш одного процесса; при нескольких инстансах — перечитывать из БД.
const cache = new Map();
const ENV = {
  "telegram.status": "BOT_STATUS_TOKEN",
  "telegram.orders": "BOT_ORDERS_TOKEN",
  "telegram.warehouse": "BOT_WAREHOUSE_TOKEN",
  "telegram.allowedChatIds": "TELEGRAM_ALLOWED_CHAT_IDS",
};

const getSetting = (key) => cache.get(key) || process.env[ENV[key]] || "";

// Причины отказа по просчёту (по строке); пусто в CRM — стандартный список.
const DEFAULT_REJECT_REASONS = ["Дорого", "Ушёл к конкурентам", "Думает", "Не отвечает", "Другое"];
const rejectReasons = () => {
  const list = getSetting("calc.rejectReasons").split("\n").map((s) => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_REJECT_REASONS;
};

// Реквизиты для счёта и акта; не заполнено — пустая строка.
const COMPANY = ["name", "code", "iban", "bank", "tax"];
const company = () => Object.fromEntries(COMPANY.map((key) => [key, getSetting(`company.${key}`)]));

async function loadSettings() {
  for (const { key, value } of await models.Setting.findAll()) cache.set(key, value);
}

// Пустое значение — удалить из CRM (вернуться к .env / стандарту).
async function saveSettings(values) {
  for (const [key, value] of Object.entries(values)) {
    if (value) await models.Setting.upsert({ key, value });
    else await models.Setting.destroy({ where: { key } });
    if (value) cache.set(key, value);
    else cache.delete(key);
  }
  applySettings();
}

// Служебное значение без перезапуска ботов (например, день последней сводки).
async function setSetting(key, value) {
  await models.Setting.upsert({ key, value });
  cache.set(key, value);
}

function applySettings() {
  configureBots({
    tokens: { status: getSetting("telegram.status"), orders: getSetting("telegram.orders"), warehouse: getSetting("telegram.warehouse") },
    allowedChatIds: getSetting("telegram.allowedChatIds"),
  });
  configureClientBot(getSetting("telegram.client"));
}

module.exports = { getSetting, setSetting, COMPANY, company, rejectReasons, DEFAULT_REJECT_REASONS, loadSettings, saveSettings, applySettings };
