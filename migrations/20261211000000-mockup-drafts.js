"use strict";

// Черновики конструктора макета: собранный макет (JSON, фото — ссылки на S3) и кто его делает.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("MockupDrafts", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: false },
      name: { type: Sequelize.STRING(255), allowNull: false },
      data: { type: Sequelize.JSON, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("MockupDrafts", ["userId", "updatedAt"]);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("MockupDrafts");
  },
};
