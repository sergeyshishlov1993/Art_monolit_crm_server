const { Sequelize } = require("sequelize");

// Картинка, загруженная в CRM, общая для всех; файл лежит в mockups/resources/.
// part — ресурс поверх памятника (стекло, плиты), monument — свой памятник, не с сайта, ai — картинка для ИИ-фото.
module.exports = (sequelize) =>
  sequelize.define("MockupResources", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    userId: { type: Sequelize.CHAR(36), allowNull: false },
    kind: { type: Sequelize.STRING(10), allowNull: false, validate: { isIn: [["part", "monument", "ai"]] } },
    name: { type: Sequelize.STRING(120), allowNull: false, validate: { notEmpty: true } },
    fileKey: { type: Sequelize.STRING(100), allowNull: false },
  });
