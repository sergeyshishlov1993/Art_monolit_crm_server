"use strict";

// О каком сроке менеджеру уже напомнили: сроки перенесли — дата другая, напомним снова.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Orders", "readyNotifiedFor", { type: Sequelize.DATEONLY, allowNull: true });
    await queryInterface.addColumn("Orders", "installNotifiedFor", { type: Sequelize.DATEONLY, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("Orders", "installNotifiedFor");
    await queryInterface.removeColumn("Orders", "readyNotifiedFor");
  },
};
