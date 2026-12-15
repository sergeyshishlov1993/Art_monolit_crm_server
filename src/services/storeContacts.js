const { models } = require("../models");
const { getSetting } = require("./settings");

const SITE = "https://art-monolit.com.ua";

// Контакты для страниц клиента. Телефон магазина, иначе общий из «Настроек».
module.exports = async (storeAddress) => ({
  storeAddress: storeAddress && storeAddress !== "Все магазины" ? storeAddress : null,
  phone: (storeAddress && (await models.Stores.findOne({ where: { name: storeAddress } }))?.phone) || getSetting("client.phone") || null,
  site: getSetting("client.site") || SITE,
});
