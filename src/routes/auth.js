const express = require("express");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("crypto");
const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const { models } = require("../models/index");
const { authenticate, wrap } = require("../middleware/auth");
const { User, RefreshToken, Role, Permission, LoginLog } = models;
const { strike, geoOf } = require("../middleware/ipBan");

const router = express.Router();
const SECRET_KEY = process.env.SECRET_KEY;
const REFRESH_SECRET_KEY = `${SECRET_KEY}_refresh`;

// ponytail: лимит попыток в памяти процесса по имени (сбрасывается при рестарте); один инстанс — хватает.
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map();

// sid — id сеанса (строки RefreshTokens), по нему authenticate проверяет, что сеанс не завершён.
const signAccess = (id, sid) => jwt.sign({ id, sid }, SECRET_KEY, { expiresIn: "1h" });

// Запись в журнал входов; её ошибка вход не ломает.
// Журнал хранит 30 дней: старые записи удаляются при каждой новой.
const LOG_DAYS = 30;
const logLogin = async (req, name, user, success) => {
  const ip = req.ip?.replace(/^::ffff:/, "") ?? null;
  await LoginLog.destroy({ where: { createdAt: { [Op.lt]: new Date(Date.now() - LOG_DAYS * 864e5) } } })
    .catch((error) => console.error("Журнал входов:", error.message));
  return LoginLog.create({
    userId: user?.id ?? null,
    name: String(name ?? "").slice(0, 255),
    success,
    ip,
    geo: geoOf(ip),
    userAgent: req.get("user-agent")?.slice(0, 500) ?? null,
  }).catch((error) => console.error("Журнал входов:", error.message));
};

router.post("/login", wrap(async (req, res) => {
  const { name, password } = req.body;
  const attempt = failedLogins.get(name);
  if (attempt?.count >= MAX_ATTEMPTS && Date.now() - attempt.at < WINDOW_MS) {
    strike(req, "login");
    await logLogin(req, name, null, false);
    return res.status(429).json({ error: "Слишком много попыток, попробуйте через 15 минут" });
  }

  const user = await User.unscoped().findOne({
    where: { name },
    include: { model: Role, include: Permission },
  });

  if (!user || !(await bcrypt.compare(password ?? "", user.password))) {
    failedLogins.set(name, { count: (attempt?.count ?? 0) + 1, at: Date.now() });
    strike(req, "login");
    await logLogin(req, name, user, false);
    return res.status(401).json({ error: "Неверное имя или пароль" });
  }
  failedLogins.delete(name);
  await logLogin(req, name, user, true);

  const permissions = user.Roles.flatMap((role) => role.Permissions.map((p) => p.key));
  const sid = randomUUID();
  const refreshToken = jwt.sign({ id: user.id, sid }, REFRESH_SECRET_KEY, { expiresIn: "7d" });
  // Сотрудник работает с одного устройства: новый вход завершает прежние. Владельцу можно несколько.
  if (!user.isOwner) await RefreshToken.destroy({ where: { userId: user.id } });
  await RefreshToken.create({ id: sid, token: refreshToken, userId: user.id });

  const { password: _, Roles, ...safeUser } = user.toJSON();
  res.json({ accessToken: signAccess(user.id, sid), refreshToken, permissions, user: safeUser });
}));

router.post("/logout", wrap(async (req, res) => {
  if (req.body.refreshToken) await RefreshToken.destroy({ where: { token: req.body.refreshToken } });
  res.json({ message: "Logged out successfully" });
}));

router.post("/refresh", async (req, res) => {
  const { refreshToken } = req.body;
  try {
    const { id } = jwt.verify(refreshToken, REFRESH_SECRET_KEY);
    const session = await RefreshToken.findOne({ where: { token: refreshToken } });
    if (!session) throw new Error("revoked");
    res.json({ accessToken: signAccess(id, session.id) });
  } catch {
    res.status(401).json({ error: "Invalid or expired Refresh Token" });
  }
});

router.get("/me", authenticate, wrap(async (req, res) => {
  const user = await User.findByPk(req.user.id);
  user ? res.json(user) : res.status(404).json({ error: "User not found" });
}));

module.exports = router;
