// Варианты просчёта: номера 1..20 в порядке показа. Номер не меняется при удалении соседних — по нему привязаны макеты и ИИ-фото.
const MAX = 20;
const isVariant = (n) => Number.isInteger(n) && n >= 1 && n <= MAX;
const variantOf = (n) => (isVariant(n) ? n : 1);
// Не список или мусор — null («вариант один»).
const variantList = (list) => {
  const clean = Array.isArray(list) ? [...new Set(list.filter(isVariant))] : [];
  return clean.length ? clean : null;
};

module.exports = { variantOf, variantList };
