"use strict";

// Время установки (ЧЧ:ММ). installNotifiedFor теперь хранит не день, а последнее напоминание: «день время когда».
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Orders", "installTime", { type: Sequelize.STRING(5), allowNull: true });
    await queryInterface.changeColumn("Orders", "installNotifiedFor", { type: Sequelize.STRING(30), allowNull: true });
  },
  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query("UPDATE Orders SET installNotifiedFor = LEFT(installNotifiedFor, 10)");
    await queryInterface.changeColumn("Orders", "installNotifiedFor", { type: Sequelize.DATEONLY, allowNull: true });
    await queryInterface.removeColumn("Orders", "installTime");
  },
};
