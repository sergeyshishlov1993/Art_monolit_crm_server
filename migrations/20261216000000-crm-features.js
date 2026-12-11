"use strict";

// Оплаты заказа (история вместо одной галочки), дата смены статуса (застрявшие заказы), ссылка клиенту,
// причина отказа по просчёту, план продаж на месяц.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("OrderPayments", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      orderId: { type: Sequelize.CHAR(36), allowNull: false, references: { model: "Orders", key: "id" }, onDelete: "CASCADE" },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      method: { type: Sequelize.STRING(20), allowNull: true },
      paidAt: { type: Sequelize.DATE, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("OrderPayments", ["orderId"]);
    // Предоплата становится первой оплатой; у отмеченных «Оплачен» — ещё оплата остатка в день отметки.
    await queryInterface.sequelize.query(`INSERT INTO OrderPayments (id, orderId, amount, paidAt, createdAt, updatedAt)
      SELECT UUID(), id, prepayment, createdAt, NOW(), NOW() FROM Orders WHERE prepayment > 0`);
    await queryInterface.sequelize.query(`INSERT INTO OrderPayments (id, orderId, amount, paidAt, createdAt, updatedAt)
      SELECT UUID(), id, totalPrice - COALESCE(sale, 0) - COALESCE(prepayment, 0), paidAt, NOW(), NOW() FROM Orders
      WHERE paidAt IS NOT NULL AND totalPrice - COALESCE(sale, 0) - COALESCE(prepayment, 0) > 0`);
    await queryInterface.sequelize.query(`UPDATE Orders SET prepayment = totalPrice - COALESCE(sale, 0), pay = 0
      WHERE paidAt IS NOT NULL AND totalPrice - COALESCE(sale, 0) > 0`);

    await queryInterface.addColumn("Orders", "statusChangedAt", { type: Sequelize.DATE, allowNull: true });
    await queryInterface.sequelize.query("UPDATE Orders SET statusChangedAt = updatedAt");
    await queryInterface.addColumn("Orders", "publicToken", { type: Sequelize.STRING(40), allowNull: true, unique: true });

    await queryInterface.addColumn("PreOrders", "rejectedAt", { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn("PreOrders", "rejectReason", { type: Sequelize.STRING(100), allowNull: true });
    await queryInterface.addColumn("PreOrders", "rejectComment", { type: Sequelize.STRING(500), allowNull: true });

    await queryInterface.createTable("SalesPlans", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      month: { type: Sequelize.CHAR(7), allowNull: false },
      kind: { type: Sequelize.STRING(10), allowNull: false },
      targetKey: { type: Sequelize.STRING(255), allowNull: false },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("SalesPlans", ["month", "kind", "targetKey"], { unique: true });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("SalesPlans");
    await queryInterface.removeColumn("PreOrders", "rejectComment");
    await queryInterface.removeColumn("PreOrders", "rejectReason");
    await queryInterface.removeColumn("PreOrders", "rejectedAt");
    await queryInterface.removeColumn("Orders", "publicToken");
    await queryInterface.removeColumn("Orders", "statusChangedAt");
    await queryInterface.dropTable("OrderPayments");
  },
};
