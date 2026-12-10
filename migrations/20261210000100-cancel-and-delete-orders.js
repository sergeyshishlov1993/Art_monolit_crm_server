"use strict";

const { randomUUID } = require("crypto");

// Статус «Отменён» (колонка в OrderStatuses) и право «Удаление и отмена заказов».
// Право никому не выдаётся: удаляет и отменяет владелец, пока сам не выдаст его ролям.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("OrderStatuses", "cancelled", { type: Sequelize.BOOLEAN, defaultValue: false });
    const now = new Date();
    await queryInterface.bulkInsert("Permissions", [
      { id: randomUUID(), name: "can delete orders", key: "can_delete_orders", createdAt: now, updatedAt: now },
    ]);
  },

  async down(queryInterface) {
    const [rows] = await queryInterface.sequelize.query("SELECT id FROM Permissions WHERE `key` = 'can_delete_orders'");
    if (rows.length) await queryInterface.bulkDelete("RolePermissions", { permissionId: rows.map((r) => r.id) });
    await queryInterface.bulkDelete("Permissions", { key: "can_delete_orders" });
    await queryInterface.removeColumn("OrderStatuses", "cancelled");
  },
};
