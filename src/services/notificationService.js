const { sendToChats } = require("../middleware/bots");

const sendOrderUpdateMessage = (message, type) => sendToChats(type === "status" ? "status" : "orders", message);

const sendLowStockNotification = (materialName, requiredQuantity) =>
  sendToChats(
    "warehouse",
    `
    ⚠️ <b>На складе заканчивается:</b> ${materialName}\n 
    ⚠️ <b>Остаток меньше:</b> ${requiredQuantity}\n 
  `
  );

module.exports = {
  sendOrderUpdateMessage,
  sendLowStockNotification,
};
