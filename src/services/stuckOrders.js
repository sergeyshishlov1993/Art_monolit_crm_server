const { Op } = require("sequelize");
const { models } = require("../models");
const { getSetting, setSetting } = require("./settings");
const { selectStatus } = require("./statusService");
const { sendToChats } = require("../middleware/bots");

// «Застрявшие» заказы: активный заказ дольше порога (дней, «Настройки») в одном статусе.
const DAY = 864e5;
const html = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const stuckDays = () => Math.max(1, parseInt(getSetting("orders.stuckDays"), 10) || 7);

async function findStuckOrders() {
  const orders = await models.Orders.findAll({
    where: {
      archivedAt: null,
      status: { [Op.notIn]: ["completed", "cancelled"] },
      statusChangedAt: { [Op.lt]: new Date(Date.now() - stuckDays() * DAY) },
    },
    attributes: ["id", "order_number", "name", "status", "storeAddress", "statusChangedAt"],
    order: [["statusChangedAt", "ASC"]],
  });
  return orders.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    name: o.name,
    status: selectStatus(o.status),
    storeAddress: o.storeAddress,
    days: Math.floor((Date.now() - o.statusChangedAt) / DAY),
  }));
}

// Сводка в бот «Статусы заказов» раз в день после 9:00 по Киеву. День отправки хранится в Settings — рестарт не дублирует.
async function sendStuckDigest(now = new Date()) {
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", hour12: false }));
  if (hour < 9 || getSetting("orders.stuckSentOn") === today) return false;
  await setSetting("orders.stuckSentOn", today);
  const stuck = await findStuckOrders();
  if (!stuck.length) return false;
  const lines = stuck.slice(0, 30).map((o) => `• ${html(o.orderNumber.toUpperCase())} ${html(o.name)} — «${o.status}» ${o.days} дн.`);
  const more = stuck.length > 30 ? `\n…и ещё ${stuck.length - 30}` : "";
  await sendToChats("status", `⏳ <b>Застряли (дольше ${stuckDays()} дн. в одном статусе): ${stuck.length}</b>\n${lines.join("\n")}${more}`);
  return true;
}

function startStuckDigest() {
  const tick = () => sendStuckDigest().catch((error) => console.error("Сводка застрявших заказов:", error.message));
  tick();
  setInterval(tick, 30 * 60 * 1000).unref();
}

module.exports = { findStuckOrders, sendStuckDigest, startStuckDigest, stuckDays };
