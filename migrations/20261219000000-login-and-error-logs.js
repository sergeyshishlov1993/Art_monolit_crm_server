"use strict";

// Журнал входов (кто, когда, IP, гео) и журнал ошибок сервера — вкладки владельца.
module.exports = {
  async up(queryInterface, Sequelize) {
    const timestamps = {
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    };

    await queryInterface.createTable("LoginLogs", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: true }, // null — такого пользователя нет
      name: { type: Sequelize.STRING(255), allowNull: false },
      success: { type: Sequelize.BOOLEAN, allowNull: false },
      ip: { type: Sequelize.STRING(45), allowNull: true },
      geo: { type: Sequelize.STRING(255), allowNull: true },
      userAgent: { type: Sequelize.STRING(500), allowNull: true },
      ...timestamps,
    });
    await queryInterface.addIndex("LoginLogs", ["createdAt"]);

    await queryInterface.createTable("ErrorLogs", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: true },
      method: { type: Sequelize.STRING(10), allowNull: false },
      path: { type: Sequelize.STRING(500), allowNull: false },
      message: { type: Sequelize.STRING(1000), allowNull: false },
      stack: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps,
    });
    await queryInterface.addIndex("ErrorLogs", ["createdAt"]);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("ErrorLogs");
    await queryInterface.dropTable("LoginLogs");
  },
};
