"use strict";

// Быстрые фразы и шаблоны для ИИ-фото: менеджер сохраняет удачную формулировку, ею пользуются все.
// title есть — шаблон (заменяет описание целиком), нет — фраза (дописывается).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("MockupPrompts", {
      id: { type: Sequelize.CHAR(36), primaryKey: true },
      userId: { type: Sequelize.CHAR(36), allowNull: false },
      title: { type: Sequelize.STRING(60), allowNull: true },
      text: { type: Sequelize.STRING(1000), allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("MockupPrompts");
  },
};
