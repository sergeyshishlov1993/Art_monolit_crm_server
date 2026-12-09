const TelegramBot = require("node-telegram-bot-api");
require("dotenv").config();

// Кому можно слать уведомления (имена/телефоны клиентов): TELEGRAM_ALLOWED_CHAT_IDS="123,456".
// Пусто → старое поведение (подписывается любой, кто нажал /start) + предупреждение в лог.
const allowed = (process.env.TELEGRAM_ALLOWED_CHAT_IDS || "").split(",").map(Number).filter(Boolean);
if (!allowed.length) console.warn("TELEGRAM_ALLOWED_CHAT_IDS не задан: уведомления получит любой, кто напишет боту /start");

// Без токена (локально/в тестах) бот не опрашивает Telegram — прод-бот не перехватывается.
const createBot = (envToken, welcome) => {
  const token = process.env.NODE_ENV === "test" ? "" : envToken;
  const bot = new TelegramBot(token || "disabled", { polling: !!token });
  const chatIds = new Set(allowed);

  bot.on("polling_error", (error) => console.error("Telegram polling error:", error.message));
  bot.onText(/\/start/, ({ chat }) => {
    if (allowed.length && !allowed.includes(chat.id)) {
      return bot.sendMessage(chat.id, `Нет доступа. Передайте владельцу ваш chat id: ${chat.id}`);
    }
    chatIds.add(chat.id);
    bot.sendMessage(chat.id, welcome);
  });

  return { bot, chatIds };
};

const status = createBot(process.env.BOT_STATUS_TOKEN, "👋 Вы будете получать уведомления о статусах заказов.");
const orders = createBot(process.env.BOT_ORDERS_TOKEN, "👋 Вы будете получать уведомления о новых заказах.");
const warehouse = createBot(process.env.BOT_WAREHOUSE_TOKEN, "👋 Вы будете получать уведомления об остатках на складе.");

module.exports = {
  botStatus: status.bot,
  botOrders: orders.bot,
  botWarehouse: warehouse.bot,
  statusChatIds: status.chatIds,
  orderChatIds: orders.chatIds,
  warehouseChatIds: warehouse.chatIds,
};
