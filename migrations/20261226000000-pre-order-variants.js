"use strict";

// Варианты в одном просчёте: у строк и макетов — номер варианта, у просчёта — список номеров (null — один вариант).
// Orders.variants — какие варианты просчёта ушли в заказ; Offers.photoVariants — { ключ ИИ-фото: номер }.
const numbered = ["PreOrderMaterials", "PreOrderServices", "PreOrderWorks", "MockupDrafts"];
const json = [["PreOrders", "variants"], ["Orders", "variants"], ["Offers", "photoVariants"]];

module.exports = {
  async up(queryInterface, Sequelize) {
    for (const table of numbered) await queryInterface.addColumn(table, "variant", { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 });
    for (const [table, column] of json) await queryInterface.addColumn(table, column, { type: Sequelize.JSON, allowNull: true });
  },
  async down(queryInterface) {
    for (const [table, column] of json) await queryInterface.removeColumn(table, column);
    for (const table of numbered) await queryInterface.removeColumn(table, "variant");
  },
};
