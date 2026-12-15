const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { Defective, Warehouse } = models;
const { Op } = require("sequelize");
const { setDefective } = require("../services/defectiveService");
const { wrap } = require("../middleware/auth");

router.get("/", wrap(async (req, res) => {
  const { search } = req.query;
  const where = search ? { [Op.or]: [{ name: { [Op.like]: `%${search}%` } }] } : {};
  const defective = await Defective.findAll({ where });
  res.status(200).json({ message: "Успешно (Брак)", defective });
}));

router.put("/update-quantity/:id", wrap(async (req, res) => {
  const defectiveItem = await Defective.findByPk(req.params.id);
  if (!defectiveItem) return res.status(404).json({ message: "Запись не найдена" });

  const warehouseItem = await Warehouse.findByPk(defectiveItem.warehouseId);
  if (!warehouseItem) return res.status(404).json({ message: "Склад не найден" });

  await sequelize.transaction((transaction) => {
    transaction.stockReason = "Брак";
    return setDefective(warehouseItem, Number(req.body.quantity) || 0, transaction);
  });
  res.status(200).json({ message: "Количество успешно обновлено", warehouseItem });
}));

router.delete("/delete/:id", wrap(async (req, res) => {
  const defectiveItem = await Defective.findByPk(req.params.id);
  if (!defectiveItem) return res.status(404).json({ message: "Запись не найдена" });

  // Удаление брака = списание: остаток склада не меняется, брак на складе обнуляется.
  await sequelize.transaction(async (transaction) => {
    await Warehouse.update({ defective: 0 }, { where: { id: defectiveItem.warehouseId }, transaction });
    await defectiveItem.destroy({ transaction });
  });
  res.status(200).json({ message: "Запись успешно удалена" });
}));

module.exports = router;
