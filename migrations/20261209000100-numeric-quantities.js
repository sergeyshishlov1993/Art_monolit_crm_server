"use strict";

// Количества хранились строками → "5" + 3 = "53". Переводим в FLOAT.
// Пустые строки → NULL. Если есть нечисловые значения — миграция падает и показывает их, данные не теряются.
const COLUMNS = [
  ["Arrivals", "quantity"],
  ["Arrivals", "defective"],
  ["Defectives", "quantity"],
  ["Warehouses", "defective"],
];
const NUMBER = "^-?[0-9]+([.,][0-9]+)?$";

module.exports = {
  async up(queryInterface, Sequelize) {
    const q = (sql) => queryInterface.sequelize.query(sql, { type: Sequelize.QueryTypes.SELECT });

    for (const [table, column] of COLUMNS) {
      const bad = await q(
        `SELECT id, \`${column}\` AS value FROM \`${table}\` WHERE TRIM(\`${column}\`) <> '' AND TRIM(\`${column}\`) NOT REGEXP '${NUMBER}'`
      );
      if (bad.length) throw new Error(`${table}.${column}: нечисловые значения ${JSON.stringify(bad)}`);
    }

    for (const [table, column] of COLUMNS) {
      await queryInterface.sequelize.query(
        `UPDATE \`${table}\` SET \`${column}\` = NULLIF(REPLACE(TRIM(\`${column}\`), ',', '.'), '')`
      );
      await queryInterface.changeColumn(table, column, { type: Sequelize.FLOAT });
    }
  },

  async down(queryInterface, Sequelize) {
    for (const [table, column] of COLUMNS) {
      await queryInterface.changeColumn(table, column, { type: Sequelize.STRING });
    }
  },
};
