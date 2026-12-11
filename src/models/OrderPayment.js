const { Sequelize } = require("sequelize");
const money = require("./money");

// Одна оплата клиента по заказу. Сумма всех оплат — Orders.prepayment («оплачено»).
module.exports = (sequelize) =>
  sequelize.define("OrderPayment", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    orderId: { type: Sequelize.CHAR(36), allowNull: false },
    amount: { ...money("amount"), allowNull: false },
    method: Sequelize.STRING(20), // cash | card | invoice; null — не указан (перенесённая предоплата)
    paidAt: { type: Sequelize.DATE, allowNull: false },
  });
