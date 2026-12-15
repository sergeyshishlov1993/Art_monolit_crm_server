"use strict";

// Аксессуары с сайта в предложении клиенту: [{ name, url }].
module.exports = {
  up: (queryInterface, Sequelize) => queryInterface.addColumn("Offers", "accessories", { type: Sequelize.JSON, allowNull: true }),
  down: (queryInterface) => queryInterface.removeColumn("Offers", "accessories"),
};
