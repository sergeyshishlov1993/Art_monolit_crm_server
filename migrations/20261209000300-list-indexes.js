"use strict";

// Индексы под фильтры списков заказов и просчётов (по умолчанию сортировка по дате).
const indexes = [
  ["Orders", ["createdAt"]],
  ["Orders", ["storeAddress", "createdAt"]],
  ["PreOrders", ["createdAt"]],
];
const name = (table, cols) => `${table}_${cols.join("_")}_idx`.toLowerCase();

module.exports = {
  async up(queryInterface) {
    for (const [table, cols] of indexes) await queryInterface.addIndex(table, cols, { name: name(table, cols) });
  },
  async down(queryInterface) {
    for (const [table, cols] of indexes) await queryInterface.removeIndex(table, name(table, cols));
  },
};
