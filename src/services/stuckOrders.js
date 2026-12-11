const { Op } = require("sequelize");
const { models } = require("../models");
const { getSetting, setSetting } = require("./settings");
const { selectStatus } = require("./statusService");
const { sendToChats } = require("../middleware/bots");
const { notify } = require("./notifications");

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
    attributes: ["id", "order_number", "name", "status", "storeAddress", "statusChangedAt", "managerId", "stuckNotifiedAt"],
    order: [["statusChangedAt", "ASC"]],
  });
  return orders.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    name: o.name,
    status: selectStatus(o.status),
    storeAddress: o.storeAddress,
    days: Math.floor((Date.now() - o.statusChangedAt) / DAY),
    managerId: o.managerId,
    notified: Boolean(o.stuckNotifiedAt),
  }));
}

// Колокольчик менеджеру — один раз, пока заказ не сменит статус.
async function notifyStuck() {
  const fresh = (await findStuckOrders()).filter((o) => !o.notified);
  for (const o of fresh) {
    await notify(o.managerId, { type: "stuck", title: `Заказ №${o.orderNumber.toUpperCase()} застрял: «${o.status}» ${o.days} дн.`, link: `/read-order?id=${o.id}` });
  }
  if (fresh.length) await models.Orders.update({ stuckNotifiedAt: new Date() }, { where: { id: fresh.map((o) => o.id) } });
  return fresh.length;
}

// «Перезвонить» по просчёту: пришло время — колокольчик тому, кто поставил (старые записи — автору просчёта), один раз.
async function remindCallbacks(now = new Date()) {
  const due = await models.PreOrders.findAll({
    where: { callbackAt: { [Op.lte]: now }, callbackNotifiedAt: null, isDraft: true },
  });
  for (const p of due) {
    const who = [p.first_name, p.second_name, p.phone].filter(Boolean).join(" ");
    await notify(p.callbackUserId ?? p.managerId, { type: "callback", title: `Перезвонить: ${who || "клиент"} — ${p.name || "просчёт"}`, link: `/order-estimation?id=${p.id}&accountNumber=1&isCreated=false` });
    await p.update({ callbackNotifiedAt: now });
  }
  return due.length;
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

// «Перезвонить» — каждую минуту (звонок ко времени); застрявшие (колокольчик) и утренняя сводка в бот — раз в 5 минут.
function startStuckDigest() {
  const run = (name, job) => job().catch((error) => console.error(`${name}:`, error.message));
  const callbacks = () => run("Перезвонить", remindCallbacks);
  const stuck = () => {
    run("Застрявшие", notifyStuck);
    run("Сводка застрявших заказов", sendStuckDigest);
  };
  callbacks();
  stuck();
  setInterval(callbacks, 60 * 1000).unref();
  setInterval(stuck, 5 * 60 * 1000).unref();
}

module.exports = { findStuckOrders, sendStuckDigest, startStuckDigest, stuckDays, notifyStuck, remindCallbacks };
