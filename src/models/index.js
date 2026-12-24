const { Sequelize, DataTypes } = require("sequelize");
const sequelize = new Sequelize(
  process.env.DB_DATABASE,
  process.env.DB_USERNAME,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    dialect: "mysql",
    logging: false,
  }
);

const models = {};

models.Warehouse = require("./Warehouse")(sequelize, DataTypes);
models.Arrival = require("./Arrival")(sequelize, DataTypes);
models.Defective = require("./Defective")(sequelize, DataTypes);
models.Materials = require("./Materials")(sequelize, DataTypes);
models.Orders = require("./Orders")(sequelize, DataTypes);
models.OrderMaterials = require("./OrderMaterials")(sequelize, DataTypes);
models.OrderWorks = require("./OrderWorks")(sequelize, DataTypes);
models.OrderServices = require("./OrderServices")(sequelize, DataTypes);
models.OrderDeads = require("./OrderDeads")(sequelize, DataTypes);
models.OrderStatuses = require("./OrderStatuses")(sequelize, DataTypes);
models.OrderPhotoLinks = require("./OrderPhotoLinks")(sequelize, DataTypes);
models.PreOrders = require("./PreOrders")(sequelize, DataTypes);
models.PreOrderMaterials = require("./PreOrderMaterials")(sequelize, DataTypes);
models.PreOrderServices = require("./PreOrderServices")(sequelize, DataTypes);
models.PreOrderWorks = require("./PreOrderWorks")(sequelize, DataTypes);
models.User = require("./User")(sequelize, DataTypes);
models.RefreshToken = require("./RefreshToken")(sequelize, DataTypes);
models.Permission = require("./Permission")(sequelize, DataTypes);
models.Role = require("./Role")(sequelize, DataTypes);
models.UserRole = require("./UserRole")(sequelize, DataTypes);
models.RolePermission = require("./RolePermission")(sequelize, DataTypes);
models.Stores = require("./Stores")(sequelize, DataTypes);
models.MockupDrafts = require("./MockupDrafts")(sequelize, DataTypes);
models.MockupPrompts = require("./MockupPrompts")(sequelize, DataTypes);
models.MockupResources = require("./MockupResources")(sequelize, DataTypes);
models.MockupJournal = require("./MockupJournal")(sequelize, DataTypes);
models.AiUsage = require("./AiUsage")(sequelize, DataTypes);
models.Setting = require("./Setting")(sequelize, DataTypes);
models.OrderPayment = require("./OrderPayment")(sequelize, DataTypes);
models.SalesPlan = require("./SalesPlan")(sequelize, DataTypes);
models.Notification = require("./Notification")(sequelize, DataTypes);
models.OrderLog = require("./OrderLog")(sequelize, DataTypes);
models.OrderSubscriber = require("./OrderSubscriber")(sequelize, DataTypes);
models.LoginLog = require("./LoginLog")(sequelize, DataTypes);
models.ErrorLog = require("./ErrorLog")(sequelize, DataTypes);
models.StockLog = require("./StockLog")(sequelize, DataTypes);
models.Offer = require("./Offer")(sequelize, DataTypes);
models.IpBan = require("./IpBan")(sequelize, DataTypes);

models.User.belongsToMany(models.Role, {
  through: models.UserRole,
  foreignKey: "userId",
  otherKey: "roleId",
});

models.Role.belongsToMany(models.User, {
  through: models.UserRole,
  foreignKey: "roleId",
  otherKey: "userId",
});

models.Role.belongsToMany(models.Permission, {
  through: models.RolePermission,
  foreignKey: "roleId",
  otherKey: "permissionId",
});

models.Permission.belongsToMany(models.Role, {
  through: models.RolePermission,
  foreignKey: "permissionId",
  otherKey: "roleId",
});

models.MockupDrafts.belongsTo(models.User, { foreignKey: "userId", as: "author" });
models.MockupJournal.belongsTo(models.User, { foreignKey: "userId", as: "author" });

Object.values(models).forEach((model) => {
  if (model.associate) {
    model.associate(models);
  }
});

module.exports = { sequelize, models };
