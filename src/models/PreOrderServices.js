const { Sequelize } = require("sequelize");
const money = require("./money");

module.exports = (sequelize) => {
  const PreOrderServices = sequelize.define("PreOrderServices", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },
    parentId: {
      type: Sequelize.CHAR(36),
      allowNull: false,
    },
    variant: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 }, // номер варианта просчёта
    name: Sequelize.STRING,
    price: money("price"),

    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  PreOrderServices.associate = (models) => {
    PreOrderServices.belongsTo(models.PreOrders, {
      foreignKey: "parentId",
    });
  };

  return PreOrderServices;
};
