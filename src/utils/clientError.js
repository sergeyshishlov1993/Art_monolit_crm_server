const { FIELDS } = require("../services/orderLog");

// Текст ошибки в данных от клиента (не число, слишком длинно) → ответ 400; null — ошибка сервера.
function clientError(error) {
  if (error.name === "SequelizeValidationError") return error.errors.map((e) => e.message).join("; ");
  if (error.original?.code === "ER_DATA_TOO_LONG") {
    const label = FIELDS[error.original.sqlMessage?.match(/column '(\w+)'/)?.[1]];
    return label ? `${label}: слишком длинный текст` : "Слишком длинный текст в одном из полей";
  }
  return null;
}

module.exports = { clientError };
