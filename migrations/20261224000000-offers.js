"use strict";

// Предложение клиенту по просчёту: ИИ-фото и снимок того, что отправили (правка просчёта его не меняет).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("Offers", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      preOrderId: { type: Sequelize.CHAR(36), allowNull: false, unique: true },
      photos: { type: Sequelize.JSON, allowNull: false },
      token: { type: Sequelize.STRING(32), allowNull: true, unique: true },
      data: { type: Sequelize.JSON, allowNull: true },
      publishedAt: { type: Sequelize.DATE, allowNull: true },
      openedAt: { type: Sequelize.DATE, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable("Offers");
  },
};
