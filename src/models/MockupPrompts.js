const { Sequelize } = require("sequelize");

// Быстрая фраза или шаблон (есть title) для ИИ-фото — общие для всех.
module.exports = (sequelize) =>
  sequelize.define("MockupPrompts", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: { type: Sequelize.CHAR(36), allowNull: false },
    title: { type: Sequelize.STRING(60), allowNull: true },
    text: { type: Sequelize.STRING(1000), allowNull: false, validate: { notEmpty: true } },
  });
