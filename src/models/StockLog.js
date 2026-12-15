const { Sequelize } = require("sequelize");

// Изменение остатка на складе: кто (userId), что (item — название и размеры), было → стало и почему.
module.exports = (sequelize) =>
  sequelize.define("StockLog", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    warehouseId: { type: Sequelize.CHAR(36), allowNull: false },
    userId: Sequelize.CHAR(36),
    item: { type: Sequelize.STRING(500), allowNull: false },
    before: { type: Sequelize.FLOAT, allowNull: false },
    after: { type: Sequelize.FLOAT, allowNull: false },
    reason: { type: Sequelize.STRING(255), allowNull: false },
    createdAt: Sequelize.DATE(3), // с миллисекундами: порядок записей внутри одной секунды
  });
