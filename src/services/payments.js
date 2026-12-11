const { models } = require("../models");
const { round2 } = require("../utils/orderTotals");

const { Orders, OrderPayment } = models;
const METHODS = ["cash", "card", "invoice"];

// Оплачено = сумма оплат → Orders.prepayment, остаток → pay. «Оплачен полностью» (paidAt) ставится сам,
// когда оплаты покрыли сумму заказа минус скидка, и снимается, если сумма заказа выросла.
async function syncPaid(order, transaction) {
  const paid = round2(Number(await OrderPayment.sum("amount", { where: { orderId: order.id }, transaction })) || 0);
  const due = round2(Number(order.totalPrice || 0) - Number(order.sale || 0));
  const full = due > 0 && paid >= due;
  await order.update({ prepayment: paid, pay: Math.max(0, round2(due - paid)), paidAt: full ? order.paidAt ?? new Date() : null }, { transaction });
}

const paymentState = async (orderId) => {
  const order = await Orders.findByPk(orderId, { include: OrderPayment, order: [[OrderPayment, "paidAt", "ASC"]] });
  return { prepayment: order.prepayment, pay: order.pay, paidAt: order.paidAt, OrderPayments: order.OrderPayments };
};

// Возвращает { status, message } при ошибке, иначе { payment }.
async function addPayment(orderId, { amount, method, paidAt }) {
  const sum = round2(Number(String(amount ?? "").replace(/\s/g, "").replace(",", ".")));
  if (!(sum > 0)) return { status: 400, message: "Сумма оплаты больше нуля" };
  if (method != null && !METHODS.includes(method)) return { status: 400, message: "Неизвестный способ оплаты" };
  const date = paidAt ? new Date(paidAt) : new Date();
  if (Number.isNaN(date.getTime()) || date > new Date(Date.now() + 864e5)) return { status: 400, message: "Неверная дата оплаты" };

  return Orders.sequelize.transaction(async (transaction) => {
    const order = await Orders.findByPk(orderId, { transaction, lock: transaction.LOCK.UPDATE });
    if (order.status === "cancelled") return { status: 409, message: "Заказ отменён" };
    const left = round2(Number(order.totalPrice || 0) - Number(order.sale || 0) - Number(order.prepayment || 0));
    if (sum > left) return { status: 409, message: `Больше остатка: осталось ${left} ₴` };
    const payment = await OrderPayment.create({ orderId, amount: sum, method: method ?? null, paidAt: date }, { transaction });
    await syncPaid(order, transaction);
    return { payment };
  });
}

async function deletePayment(orderId, paymentId) {
  return Orders.sequelize.transaction(async (transaction) => {
    const order = await Orders.findByPk(orderId, { transaction, lock: transaction.LOCK.UPDATE });
    const removed = await OrderPayment.destroy({ where: { id: paymentId, orderId }, transaction });
    if (!removed) return { status: 404, message: "Оплата не найдена" };
    await syncPaid(order, transaction);
    return null;
  });
}

module.exports = { syncPaid, paymentState, addPayment, deletePayment };
