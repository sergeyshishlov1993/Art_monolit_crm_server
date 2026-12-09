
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

const router = Router();

router.get("/", async (req, res) => {
  try {
    const orders = await getOrders(req.query);
    res.status(200).json(orders);
  } catch (error) {
    console.error("Ошибка при получении заказов:", error);
    res.status(500).json({ message: "Ошибка при получении заказов" });
  }
});

router.get("/calc-orders", async (req, res) => {
  try {
    const result = await getOrdersWithTotal(req.query);
    res.json(result);
  } catch (error) {
    console.error("Ошибка при получении заказов:", error);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const order = await getOrderById(id);
    if (!order) {
      return res.status(404).json({ message: `Заказ с ID ${id} не найден` });
    }
    res.status(200).json({ message: "Успешно (Заказ)", order });
  } catch (error) {
    console.error("Ошибка при получении данных заказа:", error);
    res.status(500).json({ message: "Ошибка при получении данных заказа" });
  }
});

router.post("/create", upload.array("photos"), async (req, res) => {
  try {
    const {
      orderData,
      orderDeads,
      orderMaterials,
      orderWorks,
      orderServices,
      rowsPhotos,
    } = req.body;

    const sanitizedMaterials = orderMaterials.map(material => ({
      ...material,
      thickness: material.thickness === '' ? null : material.thickness,
      length: material.length === '' ? null : material.length,
      width: material.width === '' ? null : material.width,
    }));

    const result = await createOrder(
      orderData,
      orderDeads,
        sanitizedMaterials,
      orderWorks,
      orderServices,
      rowsPhotos
    );
    res
      .status(200)
      .json({ message: "Успешно создан заказ", order: result.order });
  } catch (error) {
    console.error("Ошибка при создании заказа:", error);
    res.status(500).json({ message: "Ошибка при создании заказа" });
  }
});

router.put("/update/:id", upload.array("photos"), async (req, res) => {
  try {
    const { id } = req.params;
    const {
      orderData,
      orderDeads,
      orderMaterials,
      orderWorks,
      orderServices,
      rowsPhotos,
    } = req.body;

    const sanitizedMaterials = orderMaterials.map(material => ({
      ...material,
      thickness: material.thickness === '' ? null : material.thickness,
      length: material.length === '' ? null : material.length,
      width: material.width === '' ? null : material.width,
    }));

    const result = await updateOrder(
      id,
      orderData,
      orderDeads,
        sanitizedMaterials,
      orderWorks,
      orderServices,
      rowsPhotos
    );
    if (result.success) {
      return res
        .status(200)
        .json({ message: "Заказ успішно оновлено", order: result.order });
    }
    return res.status(400).json({ message: result.error });
  } catch (error) {
    console.error("Помилка при оновленні замовлення:", error);
    res.status(500).json({ message: "Помилка при оновленні замовлення" });
  }
});

router.put("/change-status-order", async (req, res) => {
  try {
    const { orderId, statuses, name } = req.body;
    if (!orderId || !isValidStatuses(statuses)) {
      return res.status(400).json({ message: "orderId и statuses (массив известных статусов) обязательны" });
    }
    const newStatus = await updateOrderStatus(orderId, statuses, name);

    res.status(200).json({ message: "Статус заказа обновлен", newStatus });
  } catch (error) {
    console.error("Ошибка при смене статуса заказа:", error);
    res.status(500).json({ message: "Ошибка при смене статуса заказа" });
  }
});

// Удаляет только несохранённую загрузку (фото убрали до сохранения заказа); сохранённые удаляет сохранение заказа.
router.delete("/delete-from-s3", async (req, res, next) => {
  try {
    const { fileKey } = req.query;
    const isUpload = /^uploads\/[\w.-]+$/.test(fileKey ?? "");
    if (!isUpload || (await models.OrderPhotoLinks.count({ where: { fileKey } }))) {
      return res.status(400).json({ message: "Нельзя удалить этот файл" });
    }
    await deleteFileFromS3(fileKey);
    res.json({ message: "Файл удалён" });
  } catch (error) {
    next(error);
  }
});

router.delete("/remove-order/:orderId", async (req, res) => {
  try {
    const { orderId } = req.params;
    const result = await deleteOrder(orderId);
    res.status(200).json(result);
  } catch (error) {
    console.error("Ошибка при удалении заказа:", error);
    res.status(500).json({ message: "Ошибка при удалении заказа" });
  }
});

module.exports = router;
