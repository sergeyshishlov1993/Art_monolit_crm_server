const { Sequelize } = require("sequelize");

// Запись журнала заказа: кто (userId; null — клиент/система) и что сделал.
module.exports = (sequelize) =>
  sequelize.define("OrderLog", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    orderId: { type: Sequelize.CHAR(36), allowNull: false },
    userId: Sequelize.CHAR(36),
    text: { type: Sequelize.STRING(1000), allowNull: false },
    createdAt: Sequelize.DATE(3), // с миллисекундами: порядок записей внутри одной секунды
  });
