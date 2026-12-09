const { Router } = require("express");
const upload = require("multer")({
  storage: require("multer").memoryStorage(),
});
const {
  createOrder,
  getOrders,
  getOrderById,
  deleteOrder,
  getOrdersWithTotal,
} = require("../services/orderService");
const { updateOrder } = require("../services/updateOrder");
const { updateOrderStatus, isValidStatuses } = require("../services/statusService");
const { deleteFileFromS3 } = require("../services/photoService");
const { models } = require("../models");
const { wrap } = require("../middleware/auth");

const router = Router();

router.get("/", wrap(async (req, res) => {
  res.status(200).json(await getOrders(req.query));
}));

router.get("/calc-orders", wrap(async (req, res) => {
  res.json(await getOrdersWithTotal(req.query));
}));

router.get("/:id", wrap(async (req, res) => {
  const { id } = req.params;
  const order = await getOrderById(id);
  if (!order) return res.status(404).json({ message: `Заказ с ID ${id} не найден` });
  res.status(200).json({ message: "Успешно (Заказ)", order });
}));

router.post("/create", upload.array("photos"), wrap(async (req, res) => {
  const { orderData, orderDeads, orderMaterials, orderWorks, orderServices, rowsPhotos } = req.body;
  const sanitizedMaterials = orderMaterials.map((material) => ({
    ...material,
    thickness: material.thickness === '' ? null : material.thickness,
    length: material.length === '' ? null : material.length,
    width: material.width === '' ? null : material.width,
  }));
  const { order } = await createOrder(orderData, orderDeads, sanitizedMaterials, orderWorks, orderServices, rowsPhotos);
  res.status(200).json({ message: "Успешно создан заказ", order });
}));

router.put("/update/:id", upload.array("photos"), wrap(async (req, res) => {
  const { orderData, orderDeads, orderMaterials, orderWorks, orderServices, rowsPhotos } = req.body;
  const sanitizedMaterials = orderMaterials.map((material) => ({
    ...material,
    thickness: material.thickness === '' ? null : material.thickness,
    length: material.length === '' ? null : material.length,
    width: material.width === '' ? null : material.width,
  }));
  const result = await updateOrder(req.params.id, orderData, orderDeads, sanitizedMaterials, orderWorks, orderServices, rowsPhotos);
  if (!result.success) return res.status(400).json({ message: result.error });
  res.status(200).json({ message: "Заказ успішно оновлено", order: result.order });
}));

router.put("/change-status-order", wrap(async (req, res) => {
  const { orderId, statuses, name } = req.body;
  if (!orderId || !isValidStatuses(statuses)) {
    return res.status(400).json({ message: "orderId и statuses (массив известных статусов) обязательны" });
  }
  const newStatus = await updateOrderStatus(orderId, statuses, name);
  res.status(200).json({ message: "Статус заказа обновлен", newStatus });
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

router.delete("/remove-order/:orderId", wrap(async (req, res) => {
  res.status(200).json(await deleteOrder(req.params.orderId));
}));

module.exports = router;
