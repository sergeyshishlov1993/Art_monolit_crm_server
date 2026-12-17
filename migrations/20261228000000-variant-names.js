"use strict";

// Названия вариантов просчёта: { "1": "С установкой", "3": "Самовывоз" }; null — без названий.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("PreOrders", "variantNames", { type: Sequelize.JSON, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("PreOrders", "variantNames");
  },
};
