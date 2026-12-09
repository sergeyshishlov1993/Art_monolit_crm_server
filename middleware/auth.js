const jwt = require("jsonwebtoken");
const { models } = require("../models");

const authenticate = (req, res, next) => {
  try {
    req.user = jwt.verify(req.headers.authorization?.split(" ")[1], process.env.SECRET_KEY);
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized" });
  }
};

// Права читаются из БД на каждый запрос — изменения ролей действуют сразу. Owner может всё.
const loadUser = (id) =>
  models.User.findByPk(id, { include: { model: models.Role, include: models.Permission } });

const can = (...keys) => (req, res, next) =>
  loadUser(req.user.id)
    .then((user) => {
      // Пользователя удалили, а токен ещё жив → 401, фронт разлогинит.
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      user.isOwner || user.Roles.some((role) => role.Permissions.some((p) => keys.includes(p.key)))
        ? next()
        : res.status(403).json({ error: "Forbidden" });
    })
    .catch(next);

// Async-роут: ошибка уходит в общий обработчик 500, а не роняет процесс.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const ownerOnly = can();

module.exports = { authenticate, can, ownerOnly, wrap };
