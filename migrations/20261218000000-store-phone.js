"use strict";

// Телефон магазина — клиент видит его на странице заказа этого магазина.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Stores", "phone", { type: Sequelize.STRING(40), allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("Stores", "phone");
  },
};
