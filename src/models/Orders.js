const { Sequelize } = require("sequelize");
const money = require("./money");

// Дата без времени (ГГГГ-ММ-ДД), необязательная: пустая строка из формы → NULL.
const day = (field, label) => ({
  type: Sequelize.DATEONLY,
  set(value) { this.setDataValue(field, value || null); },
  validate: {
    // 2026-02-31 по формату подходит, но такого дня нет
    isDay(value) {
      const date = new Date(`${value}T00:00:00Z`);
      if (isNaN(date) || date.toISOString().slice(0, 10) !== value) throw new Error(`${label}: неверная дата`);
    },
  },
});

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
    // место захоронения для наряда в цех, всё необязательное
    burialCemetery: Sequelize.STRING,
    burialSection: Sequelize.STRING,
    burialRow: Sequelize.STRING,
    burialPlot: Sequelize.STRING,
    prepayment: money("prepayment"),
    pay: money("pay"),
    totalPrice: money("totalPrice"),
    sale: money("sale"),
    status: Sequelize.STRING,
    source: Sequelize.STRING,
    storeAddress: Sequelize.STRING,
    isPublic: Sequelize.BOOLEAN,
    preOrderId: Sequelize.CHAR(36),
    variants: Sequelize.JSON, // какие варианты просчёта вошли в заказ; null — все
    managerId: Sequelize.CHAR(36), // кому засчитана продажа: автор просчёта или кто создал заказ
    archivedAt: Sequelize.DATE,
    readyDate: day("readyDate", "Готовность"), // обещанная готовность
    installDate: day("installDate", "Установка"), // день установки
    installTime: {
      type: Sequelize.STRING(5), // ЧЧ:ММ, обязательно вместе с днём установки
      set(value) { this.setDataValue("installTime", value || null); },
      validate: { is: { args: /^([01]\d|2[0-3]):[0-5]\d$/, msg: "Время установки: неверное время" } },
    },
    readyNotifiedFor: Sequelize.DATEONLY, // о каком сроке менеджеру уже напомнили (перенесли — напомним снова)
    installNotifiedFor: Sequelize.STRING(30), // последнее напоминание: «день время today|tomorrow»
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
  }, {
    validate: {
      // Только при смене дня или времени: старая установка без времени не мешает менять статус.
      installTimeRequired() {
        if (this.installDate && !this.installTime && (this.changed("installDate") || this.changed("installTime"))) throw new Error("Укажите время установки");
      },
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
