require("dotenv").config();

// Одинаковый конфиг для всех окружений, имя БД только из .env.
const db = {
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  host: process.env.DB_HOST,
  dialect: "mysql",
  port: process.env.DB_PORT || 3306,
};

module.exports = { development: db, test: db, production: db };
