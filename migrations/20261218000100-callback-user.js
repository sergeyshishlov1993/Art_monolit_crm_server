"use strict";

// «Перезвонить»: кто поставил напоминание — тому и приходит (у старых просчётов автора нет).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("PreOrders", "callbackUserId", { type: Sequelize.CHAR(36), allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("PreOrders", "callbackUserId");
  },
};
