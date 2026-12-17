const { models } = require("../models");

// Журнал заказа: кто и что поменял. Ошибка записи журнала не ломает основное действие.
const logOrder = (orderId, userId, text) =>
  models.OrderLog.create({ orderId, userId: userId ?? null, text: text.slice(0, 1000) })
    .catch((error) => console.error("Журнал заказа не записан:", error.message));

const FIELDS = {
  name: "Название",
  first_name: "Имя",
  second_name: "Фамилия",
  phone: "Телефон",
  address: "Адрес",
  burialCemetery: "Кладбище",
  burialSection: "Участок",
  burialRow: "Линия",
  burialPlot: "Место",
  comment: "Примечание",
  source: "Источник",
  storeAddress: "Магазин",
  siteUrl: "Памятник на сайте",
  readyDate: "Готовность",
  installDate: "Установка",
  installTime: "Время установки",
  totalPrice: "Сумма",
  sale: "Скидка",
};
const show = (v) => (v == null || v === "" ? "—" : String(v).slice(0, 80));

// Что изменилось при сохранении формы: «Сумма: 1000 → 1200; Скидка: — → 100».
function diffOrder(before, after) {
  return Object.entries(FIELDS)
    .filter(([key]) => show(before[key]) !== show(after[key]))
    .map(([key, label]) => `${label}: ${show(before[key])} → ${show(after[key])}`)
    .join("; ");
}

module.exports = { logOrder, diffOrder, FIELDS };
