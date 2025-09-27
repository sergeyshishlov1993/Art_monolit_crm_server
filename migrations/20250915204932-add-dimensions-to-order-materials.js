'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('OrderMaterials', 'length', {
      type: Sequelize.FLOAT,
      allowNull: true,
    });
    await queryInterface.addColumn('OrderMaterials', 'width', {
      type: Sequelize.FLOAT,
      allowNull: true,
    });
    await queryInterface.addColumn('OrderMaterials', 'thickness', {
      type: Sequelize.FLOAT,
      allowNull: true,
    });
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('OrderMaterials', 'length');
    await queryInterface.removeColumn('OrderMaterials', 'width');
    await queryInterface.removeColumn('OrderMaterials', 'thickness');
  }
};