"use strict";

// Сроки заказа: когда обещана готовность и на какой день назначена установка. Оба необязательны.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Orders", "readyDate", { type: Sequelize.DATEONLY, allowNull: true });
    await queryInterface.addColumn("Orders", "installDate", { type: Sequelize.DATEONLY, allowNull: true });
    await queryInterface.addIndex("Orders", ["installDate"]);
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("Orders", "installDate");
    await queryInterface.removeColumn("Orders", "readyDate");
  },
};
