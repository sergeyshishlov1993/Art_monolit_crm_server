"use strict";

// Аналитика продаж: кто ведёт заказ/просчёт, расход на ИИ по людям, настройки CRM (токены ботов, мастер-промт).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Orders", "managerId", { type: Sequelize.CHAR(36), allowNull: true });
    await queryInterface.addIndex("Orders", ["managerId"]);
    await queryInterface.addColumn("PreOrders", "managerId", { type: Sequelize.CHAR(36), allowNull: true });
    await queryInterface.addIndex("PreOrders", ["managerId"]);

    await queryInterface.createTable("AiUsages", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: false },
      inputTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      outputTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      costUsd: { type: Sequelize.DECIMAL(10, 4), allowNull: false, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("AiUsages", ["userId", "createdAt"]);

    await queryInterface.createTable("Settings", {
      key: { type: Sequelize.STRING(60), primaryKey: true },
      value: { type: Sequelize.TEXT, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("Settings");
    await queryInterface.dropTable("AiUsages");
    await queryInterface.removeColumn("PreOrders", "managerId");
    await queryInterface.removeColumn("Orders", "managerId");
  },
};
