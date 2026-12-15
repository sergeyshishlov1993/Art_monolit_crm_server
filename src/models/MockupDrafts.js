const { Sequelize } = require("sequelize");

// Черновик конструктора макета.
module.exports = (sequelize) =>
  sequelize.define("MockupDrafts", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: { type: Sequelize.CHAR(36), allowNull: false },
    name: { type: Sequelize.STRING(255), allowNull: false, validate: { notEmpty: true } },
    data: { type: Sequelize.JSON, allowNull: false },
    preOrderId: { type: Sequelize.CHAR(36), allowNull: true }, // предварительный макет просчёта
    variant: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 }, // номер варианта просчёта
  });
