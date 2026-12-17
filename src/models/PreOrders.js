const { Sequelize } = require("sequelize");
const money = require("./money");

module.exports = (sequelize) => {
  const PreOrders = sequelize.define("PreOrders", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },
    number: Sequelize.INTEGER, // постоянный номер, ставит БД (AUTO_INCREMENT); не задаётся из запроса
    first_name: Sequelize.STRING,
    second_name: Sequelize.STRING,
    phone: Sequelize.STRING,
    comment: Sequelize.TEXT,
    name: Sequelize.STRING,
    address: Sequelize.STRING,
    storeAddress: Sequelize.STRING,
    totalPrice: money("totalPrice"),
    source: Sequelize.STRING,
    isDraft: Sequelize.BOOLEAN,
    isPublic: Sequelize.BOOLEAN,
    managerId: Sequelize.CHAR(36), // кто создал просчёт
    rejectedAt: Sequelize.DATE, // «Отказ»: клиент не купил
    rejectReason: Sequelize.STRING(100),
    rejectComment: Sequelize.STRING(500),
    callbackAt: Sequelize.DATE, // «Перезвонить»: когда напомнить менеджеру
    callbackNotifiedAt: Sequelize.DATE,
    callbackUserId: Sequelize.CHAR(36), // кто поставил «Перезвонить» — ему и напоминание
    siteLeadId: { type: Sequelize.UUID, allowNull: true, unique: true },
    siteLeadAttribution: Sequelize.JSON,
    variants: Sequelize.JSON, // номера вариантов по порядку; null — один
    variantNames: Sequelize.JSON, // названия вариантов { номер: название }; null — без названий
    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  PreOrders.associate = (models) => {
    PreOrders.hasMany(models.PreOrderMaterials, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
    });
    PreOrders.hasMany(models.PreOrderServices, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
    });
    PreOrders.hasMany(models.PreOrderWorks, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
    });
  };

  return PreOrders;
};
