// Бан IP за сканирование и перебор паролей: 30 запросов на несуществующие адреса или 20 неудачных входов
// за 10 минут — час отвечаем 403 на всё.
// ponytail: счётчики в памяти процесса — сбрасываются при перезапуске; общий store понадобится, если процессов станет несколько.
const WINDOW_MS = 10 * 60 * 1000;
const BAN_MS = 60 * 60 * 1000;
const LIMITS = { notFound: 30, login: 20 };
const hits = new Map(); // ip → { notFound, login, at, bannedUntil }

const ipOf = (req) => req.ip?.replace(/^::ffff:/, "") ?? "";
// Без X-Forwarded-For от nginx все запросы приходят с 127.0.0.1 — забанить его значит забанить всех.
const isLocal = (ip) => !ip || ip === "127.0.0.1" || ip === "::1";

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
  }
  hits.set(ip, h);
}

const blockBanned = (req, res, next) =>
  hits.get(ipOf(req))?.bannedUntil > Date.now() ? res.status(403).json({ message: "Доступ временно закрыт" }) : next();

module.exports = { strike, blockBanned, LIMITS };
