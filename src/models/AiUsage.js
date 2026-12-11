const { Sequelize } = require("sequelize");

// Одна генерация ИИ-фото: кто, сколько токенов, сколько стоило ($).
module.exports = (sequelize) =>
  sequelize.define("AiUsage", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: { type: Sequelize.CHAR(36), allowNull: false },
    inputTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
    outputTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
    costUsd: { type: Sequelize.DECIMAL(10, 4), allowNull: false, defaultValue: 0 },
  });
