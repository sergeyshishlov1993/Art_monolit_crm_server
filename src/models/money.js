const { Sequelize } = require("sequelize");
const { round2 } = require("../utils/orderTotals");

const MAX = 9999999999.99; // предел DECIMAL(12,2)
const LABELS = { prepayment: "Предоплата", pay: "Остаток", totalPrice: "Сумма", sale: "Скидка", price: "Цена", priceM2: "Цена м2", amount: "Сумма" };

// Денежное поле: DECIMAL(12,2). Ввод "1 000,50" → 1000.5, пусто → NULL, до копеек — как считает итог заказа,
// не число или больше предела → ошибка валидации (400).
// Наружу — строкой без лишних нулей ("500", "1000.5"), как было при текстовой колонке.
module.exports = (field) => ({
  type: Sequelize.DECIMAL(12, 2),
  set(value) {
    const s = String(value ?? "").replace(/\s/g, "").replace(",", ".");
    this.setDataValue(field, s === "" ? null : Number.isFinite(Number(s)) ? round2(Number(s)) : value);
  },
  get() {
    const v = this.getDataValue(field);
    return v == null ? v : String(Number(v));
  },
  validate: {
    isDecimal: { msg: `${LABELS[field]}: нужно число` },
    max: { args: [MAX], msg: `${LABELS[field]}: не больше 9 999 999 999,99` },
    min: { args: [-MAX], msg: `${LABELS[field]}: не меньше −9 999 999 999,99` },
  },
});
