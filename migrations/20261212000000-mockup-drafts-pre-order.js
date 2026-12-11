"use strict";

// Черновик макета можно привязать к просчёту: менеджер собирает предварительный макет, дизайнер видит его в заказе.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("MockupDrafts", "preOrderId", { type: Sequelize.CHAR(36), allowNull: true });
    await queryInterface.addIndex("MockupDrafts", ["preOrderId"]);
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("MockupDrafts", "preOrderId");
  },
};
