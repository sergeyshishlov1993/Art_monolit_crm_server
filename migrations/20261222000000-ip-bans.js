"use strict";

// Заблокированные IP: бан переживает перезапуск сервера и виден владельцу в «Журналах».
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("IpBans", {
      ip: { type: Sequelize.STRING(45), primaryKey: true },
      kind: { type: Sequelize.STRING(20), allowNull: false }, // login | notFound | manual
      geo: { type: Sequelize.STRING(255), allowNull: true },
      bannedUntil: { type: Sequelize.DATE, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("IpBans");
  },
};
