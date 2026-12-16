"use strict";

// Свой материал заказа (isCreatedMenedger): materialId — строка «Материалов», по которой его заказывают,
// deficit — сколько ещё не приехало. Arrivals.note — откуда взялась строка прихода (камень из отменённого заказа).
const SIZES = ["length", "width", "thickness"];
const same = (a, b) => a.name === b.name && SIZES.every((k) => Number(a[k] ?? 0) === Number(b[k] ?? 0));

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("OrderMaterials", "materialId", { type: Sequelize.CHAR(36), allowNull: true });
    await queryInterface.addColumn("Arrivals", "note", { type: Sequelize.STRING, allowNull: true });

    // Активные заказы связываем со строками «Материалов»: сначала по названию и размерам, иначе по названию
    // (у старых заказов размеров нет). Приход закрывает заказы от старых к новым, значит ждут последние — идём с конца.
    const select = { type: Sequelize.QueryTypes.SELECT };
    const materials = await queryInterface.sequelize.query("SELECT id, name, length, width, thickness, quantity FROM Materials WHERE isCreateMenedger = 1", select);
    const rows = await queryInterface.sequelize.query(
      "SELECT m.id, m.name, m.length, m.width, m.thickness, m.quantity FROM OrderMaterials m JOIN Orders o ON o.id = m.parentId " +
        "WHERE m.isCreatedMenedger = 1 AND o.archivedAt IS NULL AND (o.status IS NULL OR o.status NOT IN ('completed', 'cancelled')) ORDER BY o.createdAt DESC",
      select
    );
    for (const row of rows) {
      const ordered = materials.find((m) => m.quantity > 0 && same(m, row)) ?? materials.find((m) => m.quantity > 0 && m.name === row.name);
      if (!ordered) continue; // строки в «Материалах» нет — уже приехал
      const deficit = Math.min(row.quantity, ordered.quantity);
      ordered.quantity -= deficit;
      await queryInterface.bulkUpdate("OrderMaterials", { materialId: ordered.id, deficit }, { id: row.id });
    }
  },
  async down(queryInterface) {
    await queryInterface.bulkUpdate("OrderMaterials", { deficit: 0 }, { isCreatedMenedger: true });
    await queryInterface.removeColumn("Arrivals", "note");
    await queryInterface.removeColumn("OrderMaterials", "materialId");
  },
};
