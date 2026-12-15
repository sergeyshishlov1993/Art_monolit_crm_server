const { Sequelize } = require("sequelize");

// Предложение клиенту — одно на просчёт. Пока не отправлено, token и data пустые.
module.exports = (sequelize) =>
  sequelize.define("Offer", {
    id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.UUIDV4 },
    preOrderId: { type: Sequelize.CHAR(36), allowNull: false },
    photos: { type: Sequelize.JSON, allowNull: false, defaultValue: [] }, // ключи ИИ-фото в S3, добавленных менеджером
    photoVariants: Sequelize.JSON, // к какому варианту просчёта относится ИИ-фото: { ключ: номер }
    accessories: Sequelize.JSON, // выбранные аксессуары с сайта: [{ name, url }]
    token: Sequelize.STRING(32), // ссылка клиенту /offer/<token>
    data: Sequelize.JSON, // что видит клиент: снимок просчёта на момент отправки
    publishedAt: Sequelize.DATE,
    openedAt: Sequelize.DATE, // клиент впервые открыл ссылку
  });
