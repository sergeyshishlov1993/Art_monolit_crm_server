const { models } = require("../models");
const { configureBots } = require("../middleware/bots");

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

function applySettings() {
  configureBots({
    tokens: { status: getSetting("telegram.status"), orders: getSetting("telegram.orders"), warehouse: getSetting("telegram.warehouse") },
    allowedChatIds: getSetting("telegram.allowedChatIds"),
  });
}

module.exports = { getSetting, loadSettings, saveSettings, applySettings };
