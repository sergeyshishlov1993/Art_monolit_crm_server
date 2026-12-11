const TelegramBot = require("node-telegram-bot-api");

// Три бота уведомлений. Токены и разрешённые чаты — из «Настроек» CRM (или .env), меняются без перезапуска.
const WELCOME = {
  status: "👋 Вы будете получать уведомления о статусах заказов.",
  orders: "👋 Вы будете получать уведомления о новых заказах.",
  warehouse: "👋 Вы будете получать уведомления об остатках на складе.",
};
const bots = {}; // name → { bot, token, chatIds }
let allowed = []; // кому можно слать (имена/телефоны клиентов); пусто — любой, кто нажал /start

const parseChatIds = (value) => String(value ?? "").split(/[\s,]+/).map(Number).filter(Number.isInteger).filter(Boolean);

// Без токена (локально/в тестах) бот не опрашивает Telegram — прод-бот не перехватывается.
function startBot(name, token) {
  const live = process.env.NODE_ENV === "test" ? "" : token || "";
  const current = bots[name];
  if (current && current.token === live) return;
  if (current?.token) current.bot.stopPolling({ cancel: true }).catch(() => {});

  const bot = new TelegramBot(live || "disabled", { polling: !!live });
  const chatIds = new Set(current?.chatIds ?? allowed);
  bot.on("polling_error", (error) => console.error(`Telegram (${name}) polling error:`, error.message));
  bot.onText(/\/start/, ({ chat }) => {
    if (allowed.length && !allowed.includes(chat.id)) {
      return bot.sendMessage(chat.id, `Нет доступа. Передайте владельцу ваш chat id: ${chat.id}`);
    }
    chatIds.add(chat.id);
    bot.sendMessage(chat.id, WELCOME[name]);
  });
  bots[name] = { bot, token: live, chatIds };
}

// tokens: { status, orders, warehouse }; allowedChatIds: "123, 456".
function configureBots({ tokens, allowedChatIds }) {
  allowed = parseChatIds(allowedChatIds);
  if (!allowed.length) console.warn("Разрешённые чаты Telegram не заданы: уведомления получит любой, кто напишет боту /start");
  for (const name of Object.keys(WELCOME)) {
    startBot(name, tokens[name]);
    const { chatIds } = bots[name];
    if (allowed.length) for (const id of chatIds) if (!allowed.includes(id)) chatIds.delete(id);
    allowed.forEach((id) => chatIds.add(id));
  }
}

async function sendToChats(name, message) {
  const target = bots[name];
  if (!target?.token) return;
  for (const chatId of target.chatIds) {
    try {
      await target.bot.sendMessage(chatId, message, { parse_mode: "HTML" });
    } catch (error) {
      console.error(`Ошибка отправки сообщения в чат ${chatId}:`, error.message);
    }
  }
}

// Проверка токена до сохранения: Telegram отвечает именем бота или ошибкой.
const checkBotToken = (token) => new TelegramBot(token, { polling: false }).getMe();

module.exports = { configureBots, sendToChats, checkBotToken, parseChatIds };
