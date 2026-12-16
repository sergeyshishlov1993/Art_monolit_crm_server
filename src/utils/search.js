const { Op, col, fn, where } = require("sequelize");

// Поиск по заказам и просчётам: каждое слово — в любом из полей («Ірина Мельник»), телефон — и просто цифрами («0501234567»).
function searchWhere(Model, search, fields) {
  const words = String(search).trim().split(/\s+/);
  const or = [{ [Op.and]: words.map((word) => ({ [Op.or]: fields.map((field) => ({ [field]: { [Op.like]: `%${word}%` } })) })) }];
  const digits = /^[\d\s()+-]+$/.test(search) ? String(search).replace(/\D/g, "") : "";
  if (digits.length >= 3) {
    const phone = ["+", "(", ")", "-", " "].reduce((value, char) => fn("REPLACE", value, char, ""), col(`${Model.name}.phone`));
    or.push(where(phone, { [Op.like]: `%${digits}%` }));
  }
  return or;
}

module.exports = { searchWhere };
