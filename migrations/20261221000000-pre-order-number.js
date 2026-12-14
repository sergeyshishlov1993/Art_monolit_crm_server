"use strict";

// Постоянный номер просчёта: старым — по дате создания (самый старый №1), новым — AUTO_INCREMENT.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("PreOrders", "number", { type: Sequelize.INTEGER, allowNull: true });
    // Без оконных функций — работает и на MySQL 5.7. Derived table материализуется, поэтому UPDATE той же таблицы разрешён.
    await queryInterface.sequelize.query(`
      UPDATE PreOrders p
      JOIN (
        SELECT a.id, (SELECT COUNT(*) FROM PreOrders b WHERE b.createdAt < a.createdAt OR (b.createdAt = a.createdAt AND b.id <= a.id)) AS n
        FROM PreOrders a
      ) r ON r.id = p.id
      SET p.number = r.n`);
    await queryInterface.sequelize.query("ALTER TABLE PreOrders MODIFY number INT NOT NULL AUTO_INCREMENT UNIQUE");
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("PreOrders", "number");
  },
};
