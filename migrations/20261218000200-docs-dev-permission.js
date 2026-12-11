"use strict";

const { randomUUID } = require("crypto");

// Право «Документация разработчика» — раздел API на экране «Документация». Никому не выдаётся: владелец видит и так.
module.exports = {
  async up(queryInterface) {
    const now = new Date();
    await queryInterface.bulkInsert("Permissions", [{ id: randomUUID(), name: "developer docs", key: "docs_dev", createdAt: now, updatedAt: now }]);
  },

  async down(queryInterface) {
    const [rows] = await queryInterface.sequelize.query("SELECT id FROM Permissions WHERE `key` = 'docs_dev'");
    if (rows.length) await queryInterface.bulkDelete("RolePermissions", { permissionId: rows.map((r) => r.id) });
    await queryInterface.bulkDelete("Permissions", { key: "docs_dev" });
  },
};
