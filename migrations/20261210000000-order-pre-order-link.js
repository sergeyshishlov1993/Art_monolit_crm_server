"use strict";

// Заказ помнит просчёт, из которого создан: повторный перевод находит уже созданный заказ.
// Уникальный индекс — из одного просчёта не может быть двух заказов. Старые заказы — без связи (NULL).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("Orders", "preOrderId", { type: Sequelize.CHAR(36), allowNull: true });
    await queryInterface.addIndex("Orders", ["preOrderId"], { unique: true, name: "orders_pre_order_id_unique" });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex("Orders", "orders_pre_order_id_unique");
    await queryInterface.removeColumn("Orders", "preOrderId");
  },
};
