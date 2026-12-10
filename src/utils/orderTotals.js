// Суммы заказа считает сервер по тем же правилам, что форма (фронт: useCalcTotalPrice + utils/money):
// материалы — цена × количество (пустое = 1), услуги и работы — по цене; скидка не больше итога,
// предоплата не больше итога за вычетом скидки. Суммам с клиента не верим.
const toNumber = (value) => {
  const n = parseFloat(String(value ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
// До копеек, половина — вверх (от нуля), как округляет база DECIMAL: 10.555 → 10.56.
// toPrecision(15) снимает двоичный шум умножения (10.555 * 100 = 1055.4999999999998).
const round2 = (n) => {
  const r = Math.round(Number((Math.abs(n) * 100).toPrecision(15))) / 100;
  return n < 0 ? -r : r;
};
// Деньги из поля → число до копеек (то же, что сохранит база).
const toMoney = (value) => round2(toNumber(value));
const quantity = (value) => (value === "" || value == null ? 1 : toNumber(value));
// Одинаковые строки и количества для расчёта, записи позиций и движения склада.
const normalizeOrderMaterials = (rows) => rows.map((row) => ({
  ...row,
  quantity: quantity(row.quantity),
  thickness: row.thickness === "" ? null : row.thickness,
  length: row.length === "" ? null : row.length,
  width: row.width === "" ? null : row.width,
})).filter((row) => row.name && row.quantity > 0);

const sum = (rows = [], withQuantity = false) =>
  rows.reduce((acc, row) => acc + toMoney(row.price) * (withQuantity ? row.quantity : 1), 0);

function orderTotals(orderData, materials, services, works) {
  const totalPrice = round2(sum(materials, true) + sum(services) + sum(works));
  const sale = Math.min(toMoney(orderData.sale), totalPrice);
  const prepayment = Math.min(toMoney(orderData.prepayment), round2(totalPrice - sale));
  return { totalPrice, sale, prepayment, pay: round2(totalPrice - sale - prepayment) };
}

module.exports = { normalizeOrderMaterials, orderTotals, round2 };
