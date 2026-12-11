const TelegramBot = require("node-telegram-bot-api");
const { models } = require("../models");
const { logOrder } = require("./orderLog");

// Бот для клиентов: клиент жмёт «Получать статус в Telegram» на странице заказа → /start <token> → подписка.
// Отдельно от служебных ботов: клиент не видит уведомления сотрудников. Подписки — в БД (переживают рестарт).
let client = { bot: null, token: "", username: null };
const FRONTEND = process.env.FRONTEND_URL || "https://www.art-monolit-crm.vn.ua";
const html = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const statusLink = (order) => `${FRONTEND}/status/${order.publicToken}`;

function configureClientBot(token) {
  const live = process.env.NODE_ENV === "test" ? "" : token || "";
  if (client.token === live) return;
  if (client.bot) client.bot.stopPolling({ cancel: true }).catch(() => {});
  client = { bot: null, token: live, username: null };
  if (!live) return;

  const bot = new TelegramBot(live, { polling: true });
  client.bot = bot;
  bot.getMe().then((me) => client.bot === bot && (client.username = me.username)).catch((e) => console.error("Бот клиентов:", e.message));
  bot.on("polling_error", (error) => console.error("Telegram (client) polling error:", error.message));

  bot.onText(/^\/start(?:\s+([0-9a-f]{32}))?/, async ({ chat }, match) => {
    try {
      const order = match[1] && (await models.Orders.findOne({ where: { publicToken: match[1] } }));
      if (!order) {
        return bot.sendMessage(chat.id, "Откройте ссылку на заказ от менеджера и нажмите «Получать статус в Telegram».");
      }
      const [, created] = await models.OrderSubscriber.findOrCreate({ where: { orderId: order.id, chatId: chat.id } });
      if (created) logOrder(order.id, null, "Клиент подписался на статус в Telegram");
      const { selectStatus } = require("./statusService");
      await bot.sendMessage(
        chat.id,
        `✅ Вы подписаны на заказ <b>№${html(order.order_number.toUpperCase())}</b>.\nСейчас: <b>${selectStatus(order.status)}</b>.\nНапишем, когда статус изменится. Отписаться — /stop`,
        { parse_mode: "HTML" },
      );
    } catch (error) {
      console.error("Бот клиентов /start:", error.message);
    }
  });

  bot.onText(/^\/stop/, async ({ chat }) => {
    await models.OrderSubscriber.destroy({ where: { chatId: chat.id } }).catch(() => {});
    bot.sendMessage(chat.id, "Вы отписаны от уведомлений о заказах.").catch(() => {});
  });
}

// Смена статуса → сообщение всем подписанным чатам заказа.
async function notifyClients(order, statusLabel) {
  if (!client.bot) return;
  const subscribers = await models.OrderSubscriber.findAll({ where: { orderId: order.id } });
  const text = `🔔 Заказ <b>№${html(order.order_number.toUpperCase())}</b>: ${html(statusLabel)}\n${statusLink(order)}`;
  for (const { chatId } of subscribers) {
    await client.bot.sendMessage(String(chatId), text, { parse_mode: "HTML" }).catch((e) => console.error(`Бот клиентов, чат ${chatId}:`, e.message));
  }
}

const clientBotName = () => client.username;

module.exports = { configureClientBot, notifyClients, clientBotName };
