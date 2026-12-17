// Границы дней фильтра по Киеву (БД хранит UTC). Пример: 2026-03-10 → [09.03 22:00Z, 10.03 21:59:59.999Z].
const offsetMs = (date) => new Date(date.toLocaleString("sv-SE", { timeZone: "Europe/Kyiv" }) + "Z") - date;
const kyivMidnight = (ymd) => {
  const utcMidnight = new Date(`${ymd}T00:00:00Z`);
  return new Date(utcMidnight - offsetMs(utcMidnight));
};
const DAY = 24 * 60 * 60 * 1000;

const kyivDayRange = (startDate, endDate) => [kyivMidnight(startDate), new Date(kyivMidnight(endDate).getTime() + DAY - 1)];

// «Сегодня» по Киеву, ГГГГ-ММ-ДД; plus — через сколько дней.
const kyivToday = (plus = 0, now = new Date()) =>
  new Date(Date.parse(now.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" })) + plus * DAY).toISOString().slice(0, 10);

module.exports = { kyivDayRange, kyivToday };
