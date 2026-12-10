"use strict";

// Деньги: текст → DECIMAL(12,2) (заказы, просчёты, склад). Суммы считаются точно, без хвостов 0.30000000000000004.
// Перед переводом: пробелы убираются, запятая → точка, пусто → NULL. Если что-то всё равно не число —
// миграция останавливается и показывает эти строки (ничего не обнуляем молча, данные не тронуты).
const COLUMNS = {
  Orders: ["totalPrice", "prepayment", "sale", "pay"],
  PreOrders: ["totalPrice"],
  OrderMaterials: ["price"],
  OrderServices: ["price"],
  OrderWorks: ["price"],
  PreOrderMaterials: ["price"],
  PreOrderServices: ["price"],
  PreOrderWorks: ["price"],
  Warehouses: ["price", "priceM2"],
  Arrivals: ["price", "priceM2"],
  Defectives: ["price", "priceM2"],
  Materials: ["price", "priceM2"],
};
const each = (fn) => Object.entries(COLUMNS).flatMap(([table, cols]) => cols.map((col) => fn(table, col)));
const clean = (col) => `REPLACE(REPLACE(TRIM(\`${col}\`), ' ', ''), ',', '.')`;

module.exports = {
  COLUMNS,
  async up(queryInterface, Sequelize) {
    const q = (sql) => queryInterface.sequelize.query(sql, { type: Sequelize.QueryTypes.SELECT });
    const bad = (
      await Promise.all(
        each((table, col) =>
          q(`SELECT '${table}' AS t, '${col}' AS c, id, \`${col}\` AS value FROM \`${table}\`
             WHERE TRIM(\`${col}\`) <> '' AND ${clean(col)} NOT REGEXP '^-?([0-9]+[.]?[0-9]*|[.][0-9]+)$' LIMIT 20`)
        )
      )
    ).flat();
    if (bad.length) {
      throw new Error(`Не числа в денежных полях, исправьте и повторите миграцию:\n${bad.map((r) => `${r.t}.${r.c} id=${r.id}: "${r.value}"`).join("\n")}`);
    }
    for (const [table, col] of each((t, c) => [t, c])) {
      await queryInterface.sequelize.query(`UPDATE \`${table}\` SET \`${col}\` = IF(TRIM(\`${col}\`) = '', NULL, ${clean(col)}) WHERE \`${col}\` IS NOT NULL`);
      await queryInterface.changeColumn(table, col, { type: Sequelize.DECIMAL(12, 2), allowNull: true });
    }
  },

  async down(queryInterface, Sequelize) {
    for (const [table, col] of each((t, c) => [t, c])) {
      await queryInterface.changeColumn(table, col, { type: Sequelize.STRING, allowNull: true });
    }
  },
};
