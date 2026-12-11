"use strict";

// Колокольчик менеджера, «Перезвонить» по просчёту, журнал изменений заказа, бот для клиентов,
// ссылка на памятник с сайта в заказе.
module.exports = {
  async up(queryInterface, Sequelize) {
    // Миллисекунды: несколько записей журнала за одну секунду идут в своём порядке.
    const timestamps = {
      createdAt: { type: Sequelize.DATE(3), allowNull: false },
      updatedAt: { type: Sequelize.DATE(3), allowNull: false },
    };
    const orderRef = { type: Sequelize.CHAR(36), allowNull: false, references: { model: "Orders", key: "id" }, onDelete: "CASCADE" };

    await queryInterface.createTable("Notifications", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: false },
      type: { type: Sequelize.STRING(30), allowNull: false },
      title: { type: Sequelize.STRING(300), allowNull: false },
      link: { type: Sequelize.STRING(255), allowNull: true },
      readAt: { type: Sequelize.DATE, allowNull: true },
      ...timestamps,
    });
    await queryInterface.addIndex("Notifications", ["userId", "createdAt"]);

    await queryInterface.createTable("OrderLogs", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      orderId: orderRef,
      userId: { type: Sequelize.CHAR(36), allowNull: true },
      text: { type: Sequelize.STRING(1000), allowNull: false },
      ...timestamps,
    });
    await queryInterface.addIndex("OrderLogs", ["orderId", "createdAt"]);

    await queryInterface.createTable("OrderSubscribers", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      orderId: orderRef,
      chatId: { type: Sequelize.BIGINT, allowNull: false },
      ...timestamps,
    });
    await queryInterface.addIndex("OrderSubscribers", ["orderId", "chatId"], { unique: true });

    await queryInterface.addColumn("PreOrders", "callbackAt", { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn("PreOrders", "callbackNotifiedAt", { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn("Orders", "siteUrl", { type: Sequelize.STRING(500), allowNull: true });
    await queryInterface.addColumn("Orders", "clientOpenedAt", { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn("Orders", "stuckNotifiedAt", { type: Sequelize.DATE, allowNull: true });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("Orders", "stuckNotifiedAt");
    await queryInterface.removeColumn("Orders", "clientOpenedAt");
    await queryInterface.removeColumn("Orders", "siteUrl");
    await queryInterface.removeColumn("PreOrders", "callbackNotifiedAt");
    await queryInterface.removeColumn("PreOrders", "callbackAt");
    await queryInterface.dropTable("OrderSubscribers");
    await queryInterface.dropTable("OrderLogs");
    await queryInterface.dropTable("Notifications");
  },
};
