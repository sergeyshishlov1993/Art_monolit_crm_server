const { Sequelize } = require("sequelize");
const money = require("./money");

// План продаж на месяц: менеджеру (targetKey — id пользователя) или магазину (targetKey — название).
module.exports = (sequelize) =>
  sequelize.define("SalesPlan", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    month: { type: Sequelize.CHAR(7), allowNull: false }, // ГГГГ-ММ
    kind: { type: Sequelize.STRING(10), allowNull: false }, // manager | store
    targetKey: { type: Sequelize.STRING(255), allowNull: false },
    amount: { ...money("amount"), allowNull: false },
  });
