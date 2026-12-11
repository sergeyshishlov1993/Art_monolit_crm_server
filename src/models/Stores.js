const { Sequelize } = require("sequelize");

module.exports = (sequelize) => {
  const Stores = sequelize.define("Stores", {
    id: {
      type: Sequelize.CHAR(36),
      primaryKey: true,
      defaultValue: Sequelize.UUIDV4,
    },
    name: Sequelize.STRING,
    phone: Sequelize.STRING(40), // для страницы клиента; пусто — общий номер из «Настроек»
    createdAt: {
      type: Sequelize.DATE,
      allowNull: false,
      defaultValue: Sequelize.NOW,
    },
    updatedAt: {
      type: Sequelize.DATE,
      allowNull: false,
      defaultValue: Sequelize.NOW,
    },
  });

  return Stores;
};
