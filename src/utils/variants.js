// Варианты просчёта: номера 1..20 в порядке показа. Номер не меняется при удалении соседних — по нему привязаны макеты и ИИ-фото.
const MAX = 20;
const isVariant = (n) => Number.isInteger(n) && n >= 1 && n <= MAX;
const variantOf = (n) => (isVariant(n) ? n : 1);
// Не список или мусор — null («вариант один»).
const variantList = (list) => {
  const clean = Array.isArray(list) ? [...new Set(list.filter(isVariant))] : [];
  return clean.length ? clean : null;
};
// Названия { номер: текст } — только у вариантов просчёта; пустые не храним.
const variantNames = (names, variants) => {
  const clean = (variants ?? [1])
    .map((n) => [n, typeof names?.[n] === "string" ? names[n].trim().slice(0, 60) : ""])
    .filter(([, name]) => name);
  return clean.length ? Object.fromEntries(clean) : null;
};

module.exports = { variantOf, variantList, variantNames };
