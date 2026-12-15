const { Sequelize } = require("sequelize");

// Заблокированный IP: за что (login — перебор паролей, notFound — сканирование адресов, manual — вручную) и до какого времени.
module.exports = (sequelize) =>
  sequelize.define("IpBan", {
    ip: { type: Sequelize.STRING(45), primaryKey: true },
    kind: { type: Sequelize.STRING(20), allowNull: false },
    geo: Sequelize.STRING(255),
    bannedUntil: { type: Sequelize.DATE, allowNull: false },
  });
