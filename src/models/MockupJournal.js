const { Sequelize } = require("sequelize");

// ИИ-фото, которое менеджер сам сохранил в журнал: промт, аксессуары, картинка в mockups/journal/. Общий для всех.
module.exports = (sequelize) =>
  sequelize.define("MockupJournal", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: { type: Sequelize.CHAR(36), allowNull: false },
    prompt: { type: Sequelize.STRING(1000), allowNull: false, defaultValue: "" },
    accessories: { type: Sequelize.JSON, allowNull: false },
    fileKey: { type: Sequelize.STRING(100), allowNull: false },
  }, { tableName: "MockupJournal" });
