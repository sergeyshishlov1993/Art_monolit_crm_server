const TelegramBot = require("node-telegram-bot-api");
require("dotenv").config();

// Без токена бот не опрашивает Telegram (локально/в тестах не перехватываем прод-бота).
const createBot = (envToken) => {
  const token = process.env.NODE_ENV === "test" ? "" : envToken;
  const bot = new TelegramBot(token || "disabled", { polling: !!token });
  bot.on("polling_error", (error) => console.error("Telegram polling error:", error.message));
  return bot;
};

module.exports = {
  botStatus: createBot(process.env.BOT_STATUS_TOKEN),
  botOrders: createBot(process.env.BOT_ORDERS_TOKEN),
  botWarehouse: createBot(process.env.BOT_WAREHOUSE_TOKEN),
  statusChatIds: new Set(),
  orderChatIds: new Set(),
  warehouseChatIds: new Set(),
};
