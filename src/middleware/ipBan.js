const net = require("net");
const geoip = require("geoip-lite");
const { Op } = require("sequelize");
const { models } = require("../models");

// Бан IP за сканирование и перебор паролей: 30 запросов на несуществующие адреса или 20 неудачных входов
// за 10 минут — час отвечаем 403 на всё.
// Баны лежат и в базе (IpBans): переживают перезапуск и видны владельцу.
// ponytail: счётчики попыток — в памяти процесса, сбрасываются при перезапуске; общий store понадобится, если процессов станет несколько.
const WINDOW_MS = 10 * 60 * 1000;
const BAN_MS = 60 * 60 * 1000;
const LIMITS = { notFound: 30, login: 20 };
const hits = new Map(); // ip → { notFound, login, at, bannedUntil }

const ipOf = (req) => req.ip?.replace(/^::ffff:/, "") ?? "";
// Страна и город по локальной базе geoip-lite (без внешних запросов).
const geoOf = (ip) => {
  const geo = ip && geoip.lookup(ip);
  return geo ? [geo.country, geo.city].filter(Boolean).join(", ") : null;
};
// Без X-Forwarded-For от nginx все запросы приходят с 127.0.0.1 — забанить его значит забанить всех.
const isLocal = (ip) => !ip || ip === "127.0.0.1" || ip === "::1";

// Старый бан этого IP и истёкшие — удаляем. Ошибка базы бан не отменяет: он уже действует в памяти.
const saveBan = async (ip, kind, bannedUntil) => {
  await models.IpBan.destroy({ where: { [Op.or]: [{ ip }, { bannedUntil: { [Op.lte]: new Date() } }] } });
  await models.IpBan.create({ ip, kind, geo: geoOf(ip), bannedUntil });
};

const activeBans = () => models.IpBan.findAll({ where: { bannedUntil: { [Op.gt]: new Date() } }, order: [["createdAt", "DESC"]] });

// При старте сервера — вернуть действующие баны в память.
async function loadBans() {
  for (const b of await activeBans()) hits.set(b.ip, { notFound: 0, login: 0, at: Date.now(), bannedUntil: b.bannedUntil.getTime() });
}

// Ручной бан владельцем. hours: null — навсегда. Возвращает текст ошибки или null.
const BAN_HOURS = [1, 24, 720, null];
const FOREVER = Date.UTC(9999, 11, 31);
async function banManually(req) {
  const { hours } = req.body;
  let ip = String(req.body.ip ?? "").trim().replace(/^::ffff:/i, "");
  if (!net.isIP(ip)) return "Неверный IP-адрес";
  // IPv6 — к той же записи, в какой адрес приходит в запросах (строчные, сжатые нули)
  if (net.isIPv6(ip)) ip = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  if (!BAN_HOURS.includes(hours)) return "Неверный срок";
  if (isLocal(ip)) return "Локальный адрес заблокировать нельзя";
  if (ip === ipOf(req)) return "Это ваш IP — вы заблокируете себя";
  const bannedUntil = hours === null ? FOREVER : Date.now() + hours * 36e5;
  await saveBan(ip, "manual", bannedUntil);
  hits.set(ip, { notFound: 0, login: 0, at: Date.now(), bannedUntil });
  return null;
}

// Снять бан и обнулить счётчики, иначе первая же ошибка вернула бы бан.
async function unban(ip) {
  await models.IpBan.destroy({ where: { ip } });
  hits.delete(ip);
}

function strike(req, kind) {
  const ip = ipOf(req);
  if (isLocal(ip)) return;
  const now = Date.now();
  if (hits.size > 10000) for (const [key, h] of hits) if (now - h.at > WINDOW_MS && h.bannedUntil < now) hits.delete(key);
  const prev = hits.get(ip);
  const h = prev && now - prev.at <= WINDOW_MS ? prev : { notFound: 0, login: 0, at: now, bannedUntil: prev?.bannedUntil ?? 0 };
  h[kind] += 1;
  if (h[kind] >= LIMITS[kind] && h.bannedUntil < now) {
    h.bannedUntil = now + BAN_MS;
    console.warn(`Бан IP ${ip} на час: ${kind === "login" ? "неудачные входы" : "несуществующие адреса"} ×${h[kind]}`);
    saveBan(ip, kind, h.bannedUntil).catch((error) => console.error("Бан IP не сохранён:", error.message));
  }
  hits.set(ip, h);
}

const blockBanned = (req, res, next) =>
  hits.get(ipOf(req))?.bannedUntil > Date.now() ? res.status(403).json({ message: "Доступ временно закрыт" }) : next();

module.exports = { strike, blockBanned, activeBans, banManually, loadBans, unban, geoOf, LIMITS };
