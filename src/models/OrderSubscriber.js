const { Sequelize } = require("sequelize");

// Чат клиента в Telegram, подписанный на статус заказа (бот для клиентов).
module.exports = (sequelize) =>
  sequelize.define("OrderSubscriber", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    orderId: { type: Sequelize.CHAR(36), allowNull: false },
    chatId: { type: Sequelize.BIGINT, allowNull: false },
  });
