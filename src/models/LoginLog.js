const { Sequelize } = require("sequelize");

// Попытка входа: имя, как ввели, успех, IP, страна/город по IP.
module.exports = (sequelize) =>
  sequelize.define("LoginLog", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: Sequelize.CHAR(36),
    name: { type: Sequelize.STRING(255), allowNull: false },
    success: { type: Sequelize.BOOLEAN, allowNull: false },
    ip: Sequelize.STRING(45),
    geo: Sequelize.STRING(255),
    userAgent: Sequelize.STRING(500),
  });
