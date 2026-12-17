const { Router } = require("express");
const upload = require("multer")({
  storage: require("multer").memoryStorage(),
});
const {
  createOrder,
  getOrders,
  getInstallations,
  getInstallCandidates,
  getOrderById,
  setOrderArchived,
  getOrdersWithTotal,
} = require("../services/orderService");
const { updateOrder } = require("../services/updateOrder");
const { updateOrderStatus, isValidStatuses } = require("../services/statusService");
const { deleteFileFromS3 } = require("../services/photoService");
const { models } = require("../models");
const { wrap, hasPermission, storeOf } = require("../middleware/auth");
const { normalizeOrderMaterials } = require("../utils/orderTotals");
const { paymentState, addPayment, deletePayment } = require("../services/payments");
const { company } = require("../services/settings");
const { randomBytes } = require("crypto");
const { logOrder, diffOrder } = require("../services/orderLog");
const { notifyStore, safe } = require("../services/notifications");

const METHOD = { cash: "наличные", card: "карта", invoice: "счёт" };
const uah = (v) => `${Number(v).toLocaleString("ru-RU")} ₴`;

const router = Router();

// Пользователь с магазином работает только с заказами своего магазина; чужой заказ — как несуществующий.
const scoped = (req) => storeOf(req.currentUser);
const inStore = (req, record) => record && (!scoped(req) || record.storeAddress === scoped(req));
const findOwnOrder = async (req, id) => {
  const order = await models.Orders.findByPk(id);
  return inStore(req, order) ? order : null;
};
const notFound = (res) => res.status(404).json({ message: "Заказ не найден" });
const canDelete = (req) => hasPermission(req.currentUser, "can_delete_orders");
// В старых клиентах незаполненная строка выбора приходит как обычная позиция.
const selectedRows = (rows = []) => rows.filter((row) => row.name !== "Выбрать" || row.warehouseId || row.isCreatedMenedger);

router.get("/", wrap(async (req, res) => {
  res.status(200).json(await getOrders({ ...req.query, storeAddress: scoped(req) ?? req.query.storeAddress }));
}));

router.get("/calc-orders", wrap(async (req, res) => {
  res.json(await getOrdersWithTotal({ ...req.query, storeAddress: scoped(req) ?? req.query.storeAddress }));
}));

// Реквизиты компании для счёта и акта.
router.get("/company", (req, res) => res.json(company()));

router.get("/installations", wrap(async (req, res) => {
  const { from, to } = req.query;
  if (![from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d)))) return res.status(400).json({ message: "Период: from и to в формате ГГГГ-ММ-ДД" });
  res.json(await getInstallations({ from, to, storeAddress: scoped(req) }));
}));

router.get("/installations/candidates", wrap(async (req, res) => {
  res.json(await getInstallCandidates({ search: req.query.search, storeAddress: scoped(req) }));
}));

// День и время установки из календаря; installDate: null — убрать с календаря.
router.put("/:id/install-date", wrap(async (req, res) => {
  const order = await findOwnOrder(req, req.params.id);
  if (!order) return notFound(res);
  if (order.archivedAt || ["completed", "cancelled"].includes(order.status)) {
    return res.status(409).json({ message: "У завершённого, отменённого или архивного заказа день установки не меняется" });
  }
  const before = order.toJSON();
  const { installDate, installTime } = req.body;
  await order.update({ installDate, installTime: installDate ? installTime : null });
  const changes = diffOrder(before, order.toJSON());
  if (changes) logOrder(order.id, req.currentUser.id, `Календарь: ${changes}`);
  res.json({ installDate: order.installDate, installTime: order.installTime });
}));

router.get("/:id", wrap(async (req, res) => {
  const order = await getOrderById(req.params.id);
  if (!inStore(req, order)) return notFound(res);
  res.status(200).json({ message: "Успешно (Заказ)", order });
}));

router.post("/create", upload.array("photos"), wrap(async (req, res) => {
  const { orderDeads, orderMaterials, orderWorks, orderServices, rowsPhotos, preOrderId } = req.body;
  // Менеджера ставит сервер: кто создал (из просчёта — автор просчёта, см. createOrder).
  const orderData = { ...req.body.orderData, managerId: req.currentUser.id, paidAt: null, clientOpenedAt: null, stuckNotifiedAt: null, readyNotifiedFor: null, installNotifiedFor: null, ...(scoped(req) && { storeAddress: scoped(req) }) };
  if (preOrderId && scoped(req) && !inStore(req, await models.PreOrders.findByPk(preOrderId))) {
    return res.status(404).json({ message: "Просчёт не найден" });
  }
  const materials = normalizeOrderMaterials(selectedRows(orderMaterials));
  const result = await createOrder(orderData, orderDeads, materials, selectedRows(orderWorks), selectedRows(orderServices), rowsPhotos, preOrderId);
  if (!result.success) return res.status(result.status).json({ message: result.message });
  // Повтор перевода возвращает уже созданный заказ — он мог уйти в другой магазин.
  if (!inStore(req, result.order)) return notFound(res);
  const { order } = result;
  if (!(await models.OrderLog.count({ where: { orderId: order.id } }))) {
    logOrder(order.id, req.currentUser.id, preOrderId ? "Заказ создан из просчёта" : "Заказ создан");
    safe(notifyStore(order.storeAddress, req.currentUser.id, {
      type: "newOrder", title: `Новый заказ №${order.order_number.toUpperCase()}: ${order.name ?? ""}`, link: `/read-order?id=${order.id}`,
    }));
  }
  res.status(200).json({ message: "Успешно создан заказ", order });
}));

router.put("/update/:id", upload.array("photos"), wrap(async (req, res) => {
  const before = await findOwnOrder(req, req.params.id);
  if (!before) return notFound(res);
  const { orderData, orderDeads, orderMaterials, orderWorks, orderServices, rowsPhotos } = req.body;
  const materials = normalizeOrderMaterials(selectedRows(orderMaterials));
  const result = await updateOrder(req.params.id, orderData, orderDeads, materials, selectedRows(orderWorks), selectedRows(orderServices), rowsPhotos);
  if (!result.success) return res.status(result.status || 400).json({ message: result.error });
  logOrder(req.params.id, req.currentUser.id, `Сохранён${diffOrder(before.toJSON(), result.order.toJSON()) ? `: ${diffOrder(before.toJSON(), result.order.toJSON())}` : " (позиции, фото)"}`);
  res.status(200).json({ message: "Заказ успішно оновлено", order: result.order });
}));

router.put("/change-status-order", wrap(async (req, res) => {
  const { orderId, statuses, name } = req.body;
  if (orderId && Array.isArray(statuses) && !statuses.length) {
    return res.status(400).json({ message: "У заказа должен остаться хотя бы один статус" });
  }
  if (!orderId || !isValidStatuses(statuses)) {
    return res.status(400).json({ message: "orderId и statuses (массив известных статусов) обязательны" });
  }
  if (!(await findOwnOrder(req, orderId))) return notFound(res);
  if (statuses.includes("cancelled") && !canDelete(req)) return res.status(403).json({ message: "Нет права отменять заказы" });
  const newStatus = await updateOrderStatus(orderId, statuses, name);
  if (!newStatus) return res.status(409).json({ message: "Статус архивного или отменённого заказа нельзя изменить" });
  logOrder(orderId, req.currentUser.id, `Статус: ${newStatus}`);
  res.status(200).json({ message: "Статус заказа обновлен", newStatus });
}));

// Оплаты заказа (и архивного тоже: доплата бывает после архива). Ответ — новые оплачено/остаток/«Оплачен полностью».
router.post("/:id/payments", wrap(async (req, res) => {
  if (!(await findOwnOrder(req, req.params.id))) return notFound(res);
  const result = await addPayment(req.params.id, req.body ?? {});
  if (result.status) return res.status(result.status).json({ message: result.message });
  const state = await paymentState(req.params.id);
  const { amount, method } = result.payment;
  logOrder(req.params.id, req.currentUser.id, `Оплата +${uah(amount)}${method ? ` (${METHOD[method]})` : ""}${state.paidAt ? " — оплачен полностью" : ""}`);
  res.json(state);
}));

router.delete("/:id/payments/:paymentId", wrap(async (req, res) => {
  if (!(await findOwnOrder(req, req.params.id))) return notFound(res);
  const payment = await models.OrderPayment.findOne({ where: { id: req.params.paymentId, orderId: req.params.id } });
  const error = await deletePayment(req.params.id, req.params.paymentId);
  if (error) return res.status(error.status).json({ message: error.message });
  logOrder(req.params.id, req.currentUser.id, `Удалена оплата ${uah(payment.amount)} от ${payment.paidAt.toLocaleDateString("ru-RU")}`);
  res.json(await paymentState(req.params.id));
}));

// Журнал заказа: новые сверху, с именем сотрудника (null — клиент или система).
router.get("/:id/log", wrap(async (req, res) => {
  if (!(await findOwnOrder(req, req.params.id))) return notFound(res);
  const logs = await models.OrderLog.findAll({ where: { orderId: req.params.id }, order: [["createdAt", "DESC"]], limit: 200 });
  const users = await models.User.findAll({ where: { id: [...new Set(logs.map((l) => l.userId).filter(Boolean))] }, attributes: ["id", "name"] });
  const name = Object.fromEntries(users.map((u) => [u.id, u.name]));
  res.json({ items: logs.map((l) => ({ id: l.id, text: l.text, createdAt: l.createdAt, user: l.userId ? name[l.userId] ?? "Удалённый пользователь" : "Клиент / система" })) });
}));

// Ссылка для клиента: статус и макет без входа в CRM. Токен создаётся один раз.
router.post("/:id/public-link", wrap(async (req, res) => {
  const order = await findOwnOrder(req, req.params.id);
  if (!order) return notFound(res);
  if (!order.publicToken) {
    await order.update({ publicToken: randomBytes(16).toString("hex") });
    logOrder(order.id, req.currentUser.id, "Создана ссылка для клиента");
  }
  res.json({ token: order.publicToken });
}));

// Удаляет только несохранённую загрузку (фото убрали до сохранения заказа); сохранённые удаляет сохранение заказа.
router.delete("/delete-from-s3", wrap(async (req, res) => {
  const { fileKey } = req.query;
  const isUpload = /^uploads\/[\w.-]+$/.test(fileKey ?? "");
  if (!isUpload || (await models.OrderPhotoLinks.count({ where: { fileKey } }))) {
    return res.status(400).json({ message: "Нельзя удалить этот файл" });
  }
  await deleteFileFromS3(fileKey);
  res.json({ message: "Файл удалён" });
}));

async function changeArchive(req, res, archived) {
  if (!(await findOwnOrder(req, req.params.orderId))) return notFound(res);
  if (!canDelete(req)) return res.status(403).json({ message: "Нет права управлять архивом заказов" });
  try {
    const order = await setOrderArchived(req.params.orderId, archived, scoped(req));
    if (!order) return notFound(res);
    logOrder(order.id, req.currentUser.id, archived ? "Перенесён в архив" : "Восстановлен из архива");
    return res.json({ success: true, message: archived ? "Заказ перенесён в архив" : "Заказ восстановлен" });
  } catch (error) {
    if (error.code === "ORDER_WAREHOUSE_ITEM_MISSING") return res.status(409).json({ message: error.message });
    throw error;
  }
}

router.put("/archive/:orderId", wrap((req, res) => changeArchive(req, res, true)));
router.put("/restore/:orderId", wrap((req, res) => changeArchive(req, res, false)));
// Старые клиенты тоже переносят заказ в архив.
router.delete("/remove-order/:orderId", wrap((req, res) => changeArchive(req, res, true)));

module.exports = router;
