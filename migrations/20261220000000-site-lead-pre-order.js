"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("PreOrders", "siteLeadId", { type: Sequelize.CHAR(36), allowNull: true });
    await queryInterface.addColumn("PreOrders", "siteLeadAttribution", { type: Sequelize.JSON, allowNull: true });
    await queryInterface.addIndex("PreOrders", ["siteLeadId"], { unique: true, name: "pre_orders_site_lead_id_unique" });
  },
  async down(queryInterface) {
    await queryInterface.removeIndex("PreOrders", "pre_orders_site_lead_id_unique");
    await queryInterface.removeColumn("PreOrders", "siteLeadAttribution");
    await queryInterface.removeColumn("PreOrders", "siteLeadId");
  },
};
