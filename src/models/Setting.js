const { Sequelize } = require("sequelize");

// Настройка CRM «ключ → значение», меняет владелец на экране «Настройки».
module.exports = (sequelize) =>
  sequelize.define("Setting", {
    key: { type: Sequelize.STRING(60), primaryKey: true },
    value: { type: Sequelize.TEXT, allowNull: false },
  }, { tableName: "Settings" });
