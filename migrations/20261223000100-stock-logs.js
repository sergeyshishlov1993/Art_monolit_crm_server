"use strict";

// Журнал склада: кто, когда и почему изменил остаток камня.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("StockLogs", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      warehouseId: { type: Sequelize.CHAR(36), allowNull: false },
      userId: { type: Sequelize.CHAR(36), allowNull: true },
      item: { type: Sequelize.STRING(500), allowNull: false }, // название и размеры: позицию могут удалить
      before: { type: Sequelize.FLOAT, allowNull: false },
      after: { type: Sequelize.FLOAT, allowNull: false },
      reason: { type: Sequelize.STRING(255), allowNull: false },
      createdAt: { type: Sequelize.DATE(3), allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("StockLogs", ["createdAt"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("StockLogs");
  },
};
