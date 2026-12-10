"use strict";

// Время заказа с миллисекундами: заказы, созданные в одну секунду, различаются по порядку (приход закрывает дефицит от старых к новым).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn("Orders", "createdAt", { type: Sequelize.DATE(3), allowNull: false });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.changeColumn("Orders", "createdAt", { type: Sequelize.DATE, allowNull: false });
  },
};
