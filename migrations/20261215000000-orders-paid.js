"use strict";

// Отметка «Оплачен»: когда клиент доплатил остаток. Без неё получено только предоплата.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Orders", "paidAt", { type: Sequelize.DATE, allowNull: true });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("Orders", "paidAt");
  },
};
