const { Sequelize } = require("sequelize");
const money = require("./money");
const { trackStock } = require("../services/stockLog");

module.exports = (sequelize) => {
  const Warehouse = sequelize.define("Warehouse", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },
    name: Sequelize.STRING,
    length: Sequelize.STRING,
    width: Sequelize.STRING,
    thickness: Sequelize.STRING,
    priceM2: money("priceM2"),
    price: money("price"),
    earnings: {
      type: Sequelize.FLOAT,
      allowNull: true,
      validate: {
        min: 0,
        max: 1000,
      },
      defaultValue: 0,
    },
    weight: Sequelize.STRING,
    quantity: Sequelize.FLOAT,
    defective: Sequelize.FLOAT,

    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  trackStock(Warehouse);

  return Warehouse;
};
