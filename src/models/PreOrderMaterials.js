const { Sequelize } = require("sequelize");
const money = require("./money");

module.exports = (sequelize) => {
  const PreOrderMaterials = sequelize.define("PreOrderMaterials", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },
    parentId: {
      type: Sequelize.CHAR(36),
      allowNull: false,
    },
    warehouseId: { type: Sequelize.CHAR(36), allowNull: true },
    variant: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 }, // номер варианта просчёта
    name: Sequelize.STRING,
    price: money("price"),
    quantity: Sequelize.FLOAT,
    isCreatedMenedger: {
      type: Sequelize.BOOLEAN,
      defaultValue: false
    },
    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  PreOrderMaterials.associate = (models) => {
    PreOrderMaterials.belongsTo(models.PreOrders, {
      foreignKey: "parentId",
    });
  };

  return PreOrderMaterials;
};
