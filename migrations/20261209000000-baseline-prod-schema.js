"use strict";

// Приводит схему «только миграции» к схеме прода (которую годами правил sync({ alter: true })).
// Идемпотентна: на проде, где схема уже такая, ничего не меняет.
// ponytail: ON UPDATE CASCADE у FK RefreshTokens/RolePermissions/UserRoles не выравниваем — id (uuid) не меняются.
module.exports = {
  async up(queryInterface, Sequelize) {
    const { STRING, BOOLEAN, FLOAT, DATE } = Sequelize;
    const dates = { createdAt: { type: DATE, allowNull: false }, updatedAt: { type: DATE, allowNull: false } };
    const change = async (table, columns) => {
      for (const [name, def] of Object.entries(columns)) await queryInterface.changeColumn(table, name, def);
    };

    if ((await queryInterface.describeTable("Arrivals")).warehouseId) {
      for (const fk of await queryInterface.getForeignKeyReferencesForTable("Arrivals")) {
        if (fk.columnName === "warehouseId") await queryInterface.removeConstraint("Arrivals", fk.constraintName);
      }
      await queryInterface.removeColumn("Arrivals", "warehouseId");
    }

    const photoFks = await queryInterface.getForeignKeyReferencesForTable("OrderPhotoLinks");
    if (!photoFks.some((fk) => fk.columnName === "parentId")) {
      await queryInterface.addConstraint("OrderPhotoLinks", {
        fields: ["parentId"],
        type: "foreign key",
        references: { table: "Orders", field: "id" },
        onDelete: "CASCADE",
        onUpdate: "CASCADE",
      });
    }

    await change("Materials", { isCreateMenedger: { type: BOOLEAN, allowNull: true } });
    await change("OrderMaterials", { deficit: { type: FLOAT, allowNull: false, defaultValue: 0 } });
    await change("Permissions", { name: { type: STRING }, key: { type: STRING }, ...dates });
    await change("PreOrderMaterials", { isCreatedMenedger: { type: BOOLEAN, defaultValue: false }, ...dates });
    for (const table of ["PreOrderServices", "PreOrderWorks", "PreOrders", "RolePermissions", "UserRoles", "Users"]) {
      await change(table, dates);
    }
    await change("Roles", { name: { type: STRING }, ...dates });
    await change("Warehouses", { earnings: { type: FLOAT, defaultValue: 0 } });
  },

  // Базовая миграция не откатывается: старая схема из миграций никогда не была на проде.
  async down() {},
};
