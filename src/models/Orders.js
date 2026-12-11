const { Sequelize } = require("sequelize");
const money = require("./money");

module.exports = (sequelize) => {
  const Orders = sequelize.define("Orders", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },
    first_name: Sequelize.STRING,
    second_name: Sequelize.STRING,
    phone: Sequelize.STRING,
    comment: Sequelize.TEXT,
    name: Sequelize.STRING,
    address: Sequelize.STRING,
    prepayment: money("prepayment"),
    pay: money("pay"),
    totalPrice: money("totalPrice"),
    sale: money("sale"),
    status: Sequelize.STRING,
    source: Sequelize.STRING,
    storeAddress: Sequelize.STRING,
    isPublic: Sequelize.BOOLEAN,
    preOrderId: Sequelize.CHAR(36),
    managerId: Sequelize.CHAR(36), // кому засчитана продажа: автор просчёта или кто создал заказ
    archivedAt: Sequelize.DATE,
    paidAt: Sequelize.DATE, // «Оплачен полностью»: ставится сам, когда оплаты покрыли сумму заказа (services/payments)
    statusChangedAt: Sequelize.DATE, // для «застрявших» заказов
    publicToken: Sequelize.STRING(40), // ссылка для клиента /status/<token>
    siteUrl: {
      type: Sequelize.STRING(500),
      set(value) { this.setDataValue("siteUrl", String(value ?? "").trim() || null); },
      validate: { is: { args: /^https?:\/\/\S+$/i, msg: "Ссылка на сайт: нужен адрес вида https://…" } },
    }, // памятник с сайта
    clientOpenedAt: Sequelize.DATE, // клиент впервые открыл ссылку
    stuckNotifiedAt: Sequelize.DATE, // менеджеру уже сообщили, что заказ застрял (сброс при смене статуса)

    order_number: {
      type: Sequelize.STRING,
      allowNull: false,
    },

    createdAt: {
      type: Sequelize.DATE(3),
      allowNull: false,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
    },
  });

  Orders.associate = (models) => {
    Orders.hasMany(models.OrderMaterials, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    Orders.hasMany(models.OrderWorks, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    Orders.hasMany(models.OrderServices, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    Orders.hasMany(models.OrderDeads, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });

    Orders.hasMany(models.OrderStatuses, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });

    Orders.hasMany(models.OrderPayment, { foreignKey: "orderId", onDelete: "CASCADE" });

    Orders.hasMany(models.OrderPhotoLinks, {
      foreignKey: "parentId",
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
  };

  return Orders;
};
