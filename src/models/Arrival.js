const { Sequelize } = require("sequelize");
const money = require("./money");

module.exports = (sequelize) => {
  const Arrival = sequelize.define("Arrival", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },

    materialId: Sequelize.CHAR(36),
    name: Sequelize.STRING,
    length: Sequelize.STRING,
    width: Sequelize.STRING,
    thickness: Sequelize.STRING,
    priceM2: money("priceM2"),
    price: money("price"),
    weight: Sequelize.STRING,
    quantity: Sequelize.FLOAT,
    defective: Sequelize.FLOAT,
    note: Sequelize.STRING, // откуда строка: камень из отменённого, архивного или изменённого заказа

    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  return Arrival;
};
