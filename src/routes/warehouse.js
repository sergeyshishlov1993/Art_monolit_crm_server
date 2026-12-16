const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { Warehouse, Defective } = models;
const { setDefective } = require("../services/defectiveService");
const { Op } = require("sequelize");
const { wrap } = require("../middleware/auth");

router.get("/", wrap(async (req, res) => {
  const { search } = req.query;
  const where = {};

  // Каждое слово поиска должно найтись хотя бы в одном из полей.
  if (search) {
    where[Op.and] = search
      .split(" ")
      .filter((term) => term.trim() !== "")
      .map((term) => ({
        [Op.or]: [
          { name: { [Op.like]: `%${term}%` } },
          { length: { [Op.like]: `%${term}%` } },
          { width: { [Op.like]: `%${term}%` } },
          { thickness: { [Op.like]: `%${term}%` } },
        ],
      }));
  }

  const warehouse = await Warehouse.findAll({ where });
  res.status(200).json({ message: "Успешно (Склад)", warehouse });
}));

router.post("/create", wrap(async (req, res) => {
  const item = await sequelize.transaction((transaction) => {
    transaction.stockReason = "Добавлено на складе";
    return Warehouse.create(req.body.item, { transaction });
  });
  res.status(201).json({ message: "Товар успешно создан!", item });
}));

router.put("/update/:id", wrap(async (req, res) => {
  const item = await Warehouse.findByPk(req.params.id);
  if (!item) return res.status(404).json({ message: "Товар не найден" });

  const { defective, ...fields } = req.body.item;
  await sequelize.transaction(async (transaction) => {
    const isDefect = defective !== undefined && (Number(defective) || 0) !== (item.defective ?? 0);
    transaction.stockReason = isDefect ? "Правка на складе: брак" : "Правка на складе";
    await item.update(fields, { transaction });
    if (defective !== undefined) await setDefective(item, Number(defective) || 0, transaction);
    // В записи брака — те же название, размеры и цены, что у камня на складе
    const { name, length, width, thickness, priceM2, price, weight } = item;
    await Defective.update({ name, length, width, thickness, priceM2, price, weight }, { where: { warehouseId: item.id }, transaction });
  });

  res.status(200).json({ message: "Товар успешно обновлён!", item });
}));

router.delete("/delete/:id", wrap(async (req, res) => {
  const item = await Warehouse.findByPk(req.params.id);
  if (!item) return res.status(404).json({ message: "Товар не найден" });
  if (await Defective.count({ where: { warehouseId: item.id } })) return res.status(409).json({ message: "Сначала спишите брак этого камня в разделе «Брак»" });
  await sequelize.transaction((transaction) => {
    transaction.stockReason = "Удалено со склада";
    return item.destroy({ transaction });
  });
  res.status(200).json({ message: "Товар успешно удалён!" });
}));

module.exports = router;
