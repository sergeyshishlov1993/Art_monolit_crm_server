"use strict";

// Картинки, загруженные в CRM, общие для всех.
// kind: part — ресурс поверх памятника (стекло, плиты), monument — свой памятник, не с сайта.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("MockupResources", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: false },
      kind: { type: Sequelize.STRING(10), allowNull: false },
      name: { type: Sequelize.STRING(120), allowNull: false },
      fileKey: { type: Sequelize.STRING(100), allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("MockupResources");
  },
};
