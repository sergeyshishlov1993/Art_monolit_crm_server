const { Sequelize } = require("sequelize");

// Уведомление в колокольчике пользователя CRM.
module.exports = (sequelize) =>
  sequelize.define("Notification", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: { type: Sequelize.CHAR(36), allowNull: false },
    type: { type: Sequelize.STRING(30), allowNull: false }, // callback | stuck | opened | newOrder | overdue | install
    title: { type: Sequelize.STRING(300), allowNull: false },
    link: Sequelize.STRING(255), // путь в CRM
    readAt: Sequelize.DATE,
    createdAt: Sequelize.DATE(3), // с миллисекундами: порядок записей внутри одной секунды
  });
