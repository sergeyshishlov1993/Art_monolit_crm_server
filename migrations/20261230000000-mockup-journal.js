"use strict";

// Журнал ИИ-фото: сохраняется по кнопке, общий для всех, записи старше 90 дней удаляются вместе с файлом.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("MockupJournal", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: false },
      prompt: { type: Sequelize.STRING(1000), allowNull: false, defaultValue: "" },
      accessories: { type: Sequelize.JSON, allowNull: false },
      fileKey: { type: Sequelize.STRING(100), allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("MockupJournal", ["createdAt"]);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("MockupJournal");
  },
};
