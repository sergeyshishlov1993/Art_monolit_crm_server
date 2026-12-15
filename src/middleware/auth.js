const jwt = require("jsonwebtoken");
const { models } = require("../models");
const { requestUser } = require("../services/stockLog");

// sid — сеанс (строка RefreshTokens): сеанс завершили → токен сразу перестаёт работать.
const authenticate = async (req, res, next) => {
  try {
    req.user = jwt.verify(req.headers.authorization?.split(" ")[1], process.env.SECRET_KEY);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const { id, sid } = req.user;
    const active = sid && (await models.RefreshToken.count({ where: { id: sid, userId: id } }));
    active ? requestUser.run({ userId: id }, next) : res.status(401).json({ error: "Unauthorized" });
  } catch (error) {
    next(error);
  }
};

// Права читаются из БД на каждый запрос — изменения ролей действуют сразу. Owner может всё.
const loadUser = (id) =>
  models.User.findByPk(id, { include: { model: models.Role, include: models.Permission } });

const hasPermission = (user, ...keys) =>
  user.isOwner || user.Roles.some((role) => role.Permissions.some((p) => keys.includes(p.key)));

// Пользователь из БД кладётся в req.currentUser — роуты берут из него магазин и права.
const can = (...keys) => (req, res, next) =>
  loadUser(req.user.id)
    .then((user) => {
      // Пользователя удалили, а токен ещё жив → 401, фронт разлогинит.
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      req.currentUser = user;
      hasPermission(user, ...keys) ? next() : res.status(403).json({ error: "Forbidden" });
    })
    .catch(next);

// Магазин, которым ограничен пользователь; null — видит все (владелец и сотрудники без магазина, например цех).
const storeOf = (user) => (user.isOwner || !user.address || user.address === "Все магазины" ? null : user.address);

// Async-роут: ошибка уходит в общий обработчик 500, а не роняет процесс.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const ownerOnly = can();

module.exports = { authenticate, can, hasPermission, storeOf, ownerOnly, wrap };
