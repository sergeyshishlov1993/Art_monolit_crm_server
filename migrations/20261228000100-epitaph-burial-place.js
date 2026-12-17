"use strict";

// Для наряда в цех: эпитафия у каждого умершего и место захоронения у заказа. Всё необязательное.
const BURIAL = ["burialCemetery", "burialSection", "burialRow", "burialPlot"];

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("OrderDeads", "epitaph", { type: Sequelize.TEXT, allowNull: true });
    for (const name of BURIAL) await queryInterface.addColumn("Orders", name, { type: Sequelize.STRING, allowNull: true });
  },
  async down(queryInterface) {
    for (const name of BURIAL) await queryInterface.removeColumn("Orders", name);
    await queryInterface.removeColumn("OrderDeads", "epitaph");
  },
};
