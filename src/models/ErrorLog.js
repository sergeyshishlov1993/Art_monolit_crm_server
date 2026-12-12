const { Sequelize } = require("sequelize");

// Ошибка 500: какой запрос, кто, текст и стек. Тело запроса не пишем — там бывают пароли.
module.exports = (sequelize) =>
  sequelize.define("ErrorLog", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: Sequelize.CHAR(36),
    method: { type: Sequelize.STRING(10), allowNull: false },
    path: { type: Sequelize.STRING(500), allowNull: false },
    message: { type: Sequelize.STRING(1000), allowNull: false },
    stack: Sequelize.TEXT,
  });
