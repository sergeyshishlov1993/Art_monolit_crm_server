"use strict";

// Номер заказа «префикс-N»: счётчик на префикс (атомарно, без гонок) + уникальный индекс.
// Если в базе уже есть дубли номеров — миграция падает и показывает их (решать вручную).
module.exports = {
  async up(queryInterface, Sequelize) {
    const select = (sql) => queryInterface.sequelize.query(sql, { type: Sequelize.QueryTypes.SELECT });

    const duplicates = await select(
      "SELECT order_number, COUNT(*) AS count FROM Orders GROUP BY order_number HAVING count > 1"
    );
    if (duplicates.length) throw new Error(`Дубли номеров заказов: ${JSON.stringify(duplicates)}`);

    await queryInterface.createTable("OrderCounters", {
      prefix: { type: Sequelize.STRING(32), primaryKey: true },
      last: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
    });

    const last = {};
    for (const { order_number } of await select("SELECT order_number FROM Orders")) {
      const [, prefix, n] = order_number.match(/^(.*)-(\d+)$/) || [];
      if (prefix !== undefined) last[prefix] = Math.max(last[prefix] ?? 0, Number(n));
    }
    const rows = Object.entries(last).map(([prefix, n]) => ({ prefix, last: n }));
    if (rows.length) await queryInterface.bulkInsert("OrderCounters", rows);

    await queryInterface.addIndex("Orders", ["order_number"], { unique: true, name: "orders_order_number_unique" });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex("Orders", "orders_order_number_unique");
    await queryInterface.dropTable("OrderCounters");
  },
};
