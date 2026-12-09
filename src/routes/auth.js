const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const { models } = require("../models/index");
const { authenticate, wrap } = require("../middleware/auth");
const { User, RefreshToken, Role, Permission } = models;

const router = express.Router();
const SECRET_KEY = process.env.SECRET_KEY;
const REFRESH_SECRET_KEY = `${SECRET_KEY}_refresh`;

// ponytail: лимит попыток в памяти процесса по имени (сбрасывается при рестарте); один инстанс — хватает.
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map();

const signAccess = (id) => jwt.sign({ id }, SECRET_KEY, { expiresIn: "1h" });

router.post("/login", wrap(async (req, res) => {
  const { name, password } = req.body;
  const attempt = failedLogins.get(name);
  if (attempt?.count >= MAX_ATTEMPTS && Date.now() - attempt.at < WINDOW_MS) {
    return res.status(429).json({ error: "Слишком много попыток, попробуйте через 15 минут" });
  }

  const user = await User.unscoped().findOne({
    where: { name },
    include: { model: Role, include: Permission },
  });

  if (!user || !(await bcrypt.compare(password ?? "", user.password))) {
    failedLogins.set(name, { count: (attempt?.count ?? 0) + 1, at: Date.now() });
    return res.status(401).json({ error: "Неверное имя или пароль" });
  }
  failedLogins.delete(name);

  const permissions = user.Roles.flatMap((role) => role.Permissions.map((p) => p.key));
  const refreshToken = jwt.sign({ id: user.id }, REFRESH_SECRET_KEY, { expiresIn: "7d" });
  await RefreshToken.create({ token: refreshToken, userId: user.id });

  const { password: _, Roles, ...safeUser } = user.toJSON();
  res.json({ accessToken: signAccess(user.id), refreshToken, permissions, user: safeUser });
}));

router.post("/logout", wrap(async (req, res) => {
  if (req.body.refreshToken) await RefreshToken.destroy({ where: { token: req.body.refreshToken } });
  res.json({ message: "Logged out successfully" });
}));

router.post("/refresh", async (req, res) => {
  const { refreshToken } = req.body;
  try {
    const { id } = jwt.verify(refreshToken, REFRESH_SECRET_KEY);
    if (!(await RefreshToken.findOne({ where: { token: refreshToken } }))) throw new Error("revoked");
    res.json({ accessToken: signAccess(id) });
  } catch {
    res.status(401).json({ error: "Invalid or expired Refresh Token" });
  }
});

router.get("/me", authenticate, wrap(async (req, res) => {
  const user = await User.findByPk(req.user.id);
  user ? res.json(user) : res.status(404).json({ error: "User not found" });
}));

module.exports = router;
