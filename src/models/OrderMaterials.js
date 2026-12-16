const { Sequelize } = require("sequelize");
const money = require("./money");

module.exports = (sequelize) => {
  const OrderMaterials = sequelize.define("OrderMaterials", {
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
    materialId: { type: Sequelize.CHAR(36), allowNull: true }, // свой материал: строка «Материалов», по которой его заказывают
    name: Sequelize.STRING,
    price: money("price"),
    length: {
      type: Sequelize.FLOAT,
      allowNull: true,
    },
    width: {
      type: Sequelize.FLOAT,
      allowNull: true,
    },
    thickness: {
      type: Sequelize.FLOAT,
      allowNull: true,
    },
    quantity: Sequelize.FLOAT,
    // Склад: сколько не хватило. Свой материал: сколько ещё не приехало.
    deficit: {
      type: Sequelize.FLOAT,
      allowNull: false,
      defaultValue: 0,
    },
    isCreatedMenedger: Sequelize.BOOLEAN,
    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  OrderMaterials.associate = (models) => {
    OrderMaterials.belongsTo(models.Orders, { foreignKey: "parentId" });
  };

  return OrderMaterials;
};
