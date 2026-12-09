const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { Warehouse } = models;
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
  const item = await Warehouse.create(req.body.item);
  res.status(201).json({ message: "Товар успешно создан!", item });
}));

router.put("/update/:id", wrap(async (req, res) => {
  const item = await Warehouse.findByPk(req.params.id);
  if (!item) return res.status(404).json({ message: "Товар не найден" });

  const { defective, ...fields } = req.body.item;
  await sequelize.transaction(async (transaction) => {
    await item.update(fields, { transaction });
    if (defective !== undefined) await setDefective(item, Number(defective) || 0, transaction);
  });

  res.status(200).json({ message: "Товар успешно обновлён!", item });
}));

router.delete("/delete/:id", wrap(async (req, res) => {
  const item = await Warehouse.findByPk(req.params.id);
  if (!item) return res.status(404).json({ message: "Товар не найден" });
  await item.destroy();
  res.status(200).json({ message: "Товар успешно удалён!" });
}));

module.exports = router;
