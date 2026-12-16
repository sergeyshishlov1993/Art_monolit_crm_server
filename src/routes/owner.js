const express = require("express");
const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const { sequelize, models } = require("../models/index");
const { User, Role, Permission, Stores } = models;
const { wrap } = require("../middleware/auth");
const { activeBans, banManually, unban } = require("../middleware/ipBan");

const router = express.Router();

router.use("/settings", require("./settings"));
router.use("/analytics", require("./analytics"));

// Вход идёт по имени сотрудника, а доступ к заказам — по названию магазина: повторов быть не должно.
const USER_EXISTS = "Сотрудник с таким именем уже есть";
const STORE_EXISTS = "Магазин с таким названием уже есть";
const nameTaken = (Model, name, exceptId = "") => Model.count({ where: { name: name ?? "", id: { [Op.ne]: exceptId } } });

router.get("/users", wrap(async (req, res) => {
  const users = await User.findAll({ include: { model: Role, include: { model: Permission } } });

  const formattedUsers = users.map((user) => ({
    id: user.id,
    name: user.name,
    address: user.address,
    createdAt: user.createdAt,
    roles: user.Roles.map((role) => ({
      id: role.id,
      name: role.name,
      permissions: role.Permissions.map((perm) => ({ id: perm.id, name: perm.name, key: perm.key })),
    })),
  }));

  res.status(200).json(formattedUsers);
}));

router.post("/create-user", wrap(async (req, res) => {
  const { name, password, roleId, address } = req.body;
  if (await nameTaken(User, name)) return res.status(409).json({ message: USER_EXISTS });
  const hashedPassword = await bcrypt.hash(password, 10);

  // Роль проверяем до записи: без неё пользователь не создаётся.
  const role = roleId && (await Role.findByPk(roleId));
  if (roleId && !role) return res.status(404).json({ error: "Role not found" });

  const user = await sequelize.transaction(async (transaction) => {
    const user = await User.create({ name, password: hashedPassword, address }, { transaction });
    if (role) await user.addRole(role, { transaction });
    return user;
  });

  const { password: _, ...safeUser } = user.toJSON();
  res.status(201).json({ message: "User created successfully", user: safeUser });
}));

router.put("/update-user/:id", wrap(async (req, res) => {
  const { name, password, roleId, address } = req.body;

  const user = await User.findByPk(req.params.id);
  if (!user) return res.status(404).json({ error: "User not found" });

  if (name && name !== user.name && (await nameTaken(User, name, user.id))) return res.status(409).json({ message: USER_EXISTS });

  if (name) user.name = name;
  if (address) user.address = address;
  if (password) user.password = await bcrypt.hash(password, 10);

  // Роль проверяем до записи: без неё пользователь не меняется.
  const role = roleId && (await Role.findByPk(roleId));
  if (roleId && !role) return res.status(404).json({ error: "Role not found" });

  await sequelize.transaction(async (transaction) => {
    await user.save({ transaction });
    if (role) await user.setRoles([role], { transaction });
  });

  const { password: _, ...safeUser } = user.toJSON();
  res.status(200).json({ message: "User updated successfully", user: safeUser });
}));

router.delete("/delete-user/:id", wrap(async (req, res) => {
  const user = await User.findByPk(req.params.id);
  if (!user) return res.status(404).json({ error: "Role not found" });
  await user.destroy();
  res.status(200).json({ message: "Role deleted successfully" });
}));

// Завершить все сеансы сотрудника. Свой текущий не трогаем — иначе владелец выкинет сам себя.
router.delete("/user-sessions/:id", wrap(async (req, res) => {
  await models.RefreshToken.destroy({ where: { userId: req.params.id, id: { [Op.ne]: req.user.sid } } });
  res.json({ message: "Сеансы завершены" });
}));

router.get("/roles", wrap(async (req, res) => {
  const roles = await Role.findAll({ include: { model: Permission } });

  const formattedRoles = roles.map((role) => ({
    id: role.id,
    name: role.name,
    createdAt: role.createdAt,
    permissions: role.Permissions.map((perm) => ({ id: perm.id, name: perm.name, key: perm.key })),
  }));

  res.status(200).json(formattedRoles);
}));

router.post("/create-role-with-permissions", wrap(async (req, res) => {
  const { name, permissionIds } = req.body;

  // Права проверяем до записи: без них роль не создаётся.
  const permissions = permissionIds?.length ? await Permission.findAll({ where: { key: permissionIds } }) : [];
  if (permissions.length !== (permissionIds?.length || 0)) {
    return res.status(404).json({ error: "Some permissions not found in the database" });
  }

  const role = await sequelize.transaction(async (transaction) => {
    const role = await Role.create({ name }, { transaction });
    if (permissions.length) await role.addPermissions(permissions, { transaction });
    return role;
  });

  res.status(201).json({ message: "Role created successfully with permissions", role });
}));

router.put("/update-role-permissions", wrap(async (req, res) => {
  const { roleId, permissionIds } = req.body;

  const role = await Role.findByPk(roleId);
  if (!role) return res.status(404).json({ error: "Role not found" });

  const permissions = await Permission.findAll({ where: { key: permissionIds } });
  if (permissions.length !== permissionIds.length) {
    return res.status(404).json({ error: "Some permissions not found in the database" });
  }

  // setPermissions — несколько запросов (удалить старые связи, вставить новые).
  await sequelize.transaction((transaction) => role.setPermissions(permissions, { transaction }));
  res.status(200).json({ message: "Permissions updated successfully", role });
}));

router.delete("/delete-role/:id", wrap(async (req, res) => {
  const role = await Role.findByPk(req.params.id);
  if (!role) return res.status(404).json({ error: "Role not found" });
  await role.destroy();
  res.status(200).json({ message: "Role deleted successfully" });
}));

router.get("/stores", wrap(async (req, res) => {
  const stores = await Stores.findAll({});
  res.status(200).json({ stores });
}));

const storePhone = (value) => String(value ?? "").trim().slice(0, 40) || null;

router.post("/create-store", wrap(async (req, res) => {
  if (await nameTaken(Stores, req.body.name)) return res.status(409).json({ message: STORE_EXISTS });
  const stores = await Stores.create({ name: req.body.name, phone: storePhone(req.body.phone) });
  res.status(201).json({ message: "new Store created successfully", stores });
}));

router.put("/update-store/:id", wrap(async (req, res) => {
  const store = await Stores.findByPk(req.params.id);
  if (!store) return res.status(404).json({ error: "Store not found" });
  const { name: oldName } = store;
  const name = req.body.name || oldName;
  if (name !== oldName && (await nameTaken(Stores, name, store.id))) return res.status(409).json({ message: STORE_EXISTS });

  await sequelize.transaction(async (transaction) => {
    await store.update({ name, ...(req.body.phone !== undefined && { phone: storePhone(req.body.phone) }) }, { transaction });
    if (name === oldName) return;
    // Сотрудники, заказы, просчёты и план продаж связаны с магазином его названием
    const options = { transaction, silent: true };
    await User.update({ address: name }, { where: { address: oldName }, ...options });
    await models.Orders.update({ storeAddress: name }, { where: { storeAddress: oldName }, ...options });
    await models.PreOrders.update({ storeAddress: name }, { where: { storeAddress: oldName }, ...options });
    await models.SalesPlan.update({ targetKey: name }, { where: { kind: "store", targetKey: oldName }, ...options });
  });
  res.status(200).json({ message: "Store updated successfully", store });
}));

router.delete("/delete-store/:id", wrap(async (req, res) => {
  const store = await Stores.findByPk(req.params.id);
  if (!store) return res.status(404).json({ error: "Store not found" });
  await store.destroy();
  res.status(200).json({ message: "Store deleted successfully" });
}));

// Журналы входов и ошибок — последние записи сверху.
// ponytail: последние 500 без пагинации и без автоочистки; серверная пагинация — когда станет мало.
router.get("/login-logs", wrap(async (req, res) => {
  res.json(await models.LoginLog.findAll({ order: [["createdAt", "DESC"]], limit: 500 }));
}));

// Попытки входа по часам за 30 дней — для графика; в дни своего часового пояса их складывает фронт.
router.get("/login-stats", wrap(async (req, res) => {
  const [rows] = await sequelize.query(
    `SELECT DATE_FORMAT(createdAt, '%Y-%m-%dT%H:00:00Z') AS hour, SUM(success) AS ok, SUM(NOT success) AS failed
     FROM LoginLogs WHERE createdAt > ? GROUP BY 1 ORDER BY 1`,
    { replacements: [new Date(Date.now() - 30 * 864e5)] },
  );
  res.json(rows.map((r) => ({ hour: r.hour, ok: Number(r.ok), failed: Number(r.failed) })));
}));

router.get("/ip-bans", wrap(async (req, res) => {
  res.json(await activeBans());
}));

router.post("/ip-bans", wrap(async (req, res) => {
  const error = await banManually(req);
  error ? res.status(400).json({ message: error }) : res.status(201).json({ message: "IP заблокирован" });
}));

router.delete("/ip-bans/:ip", wrap(async (req, res) => {
  await unban(req.params.ip);
  res.json({ message: "IP разблокирован" });
}));

router.get("/stock-logs", wrap(async (req, res) => {
  res.json(await models.StockLog.findAll({ order: [["createdAt", "DESC"]], limit: 500 }));
}));

router.get("/error-logs", wrap(async (req, res) => {
  res.json(await models.ErrorLog.findAll({ order: [["createdAt", "DESC"]], limit: 500 }));
}));

module.exports = router;
