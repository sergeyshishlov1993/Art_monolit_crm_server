const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { Materials, Arrival } = models;
const { Op } = require("sequelize");
const { wrap } = require("../middleware/auth");

router.get("/", wrap(async (req, res) => {
  const { search } = req.query;
  const where = search ? { [Op.or]: [{ name: { [Op.like]: `%${search}%` } }] } : {};
  const materials = await Materials.findAll({ where });
  res.status(200).json({ message: "Успешно (Заказ материалов)", materials });
}));

router.post("/create", wrap(async (req, res) => {
  const materials = await Materials.create(req.body.materialsData);
  res.status(200).json({ message: "Успішно добавленно", materials });
}));

router.post("/transfer-to-arrival", wrap(async (req, res) => {
  const materials = await Materials.findAll();
  if (!materials.length) return res.status(404).json({ message: "Нет данных для переноса" });

  const added = await sequelize.transaction(async (transaction) => {
    let count = 0;
    for (const material of materials) {
      const { id, name, length, width, thickness, weight, priceM2, price, quantity, createdAt, updatedAt } = material;
      const arrivalData = { materialId: id, name, length, width, thickness, weight, priceM2, price, quantity, defective: 0, createdAt, updatedAt };

      // Строку, которая уже в приходе, не трогаем: её могли исправить (приехало меньше, брак)
      const [, created] = await Arrival.findOrCreate({ where: { materialId: id }, defaults: arrivalData, transaction });
      if (created) count++;
    }
    return count;
  });
  if (!added) return res.status(409).json({ message: "Все эти материалы уже в приходе" });
  res.status(200).json({ message: "Данные успешно перенесены в приход" });
}));

router.put("/update/:id", wrap(async (req, res) => {
  const material = await Materials.findByPk(req.params.id);
  if (!material) return res.status(404).json({ message: "Материал не найден" });
  await material.update(req.body.materialsData);
  res.status(200).json({ message: "Материал успешно обновлён", material });
}));

router.delete("/delete/:id", wrap(async (req, res) => {
  const material = await Materials.findByPk(req.params.id);
  if (!material) return res.status(404).json({ message: "Материал не найден" });
  await material.destroy();
  res.status(200).json({ message: "Материал успешно удалён" });
}));

router.delete("/clear", wrap(async (req, res) => {
  await Materials.destroy({ where: {} });
  res.status(200).json({ message: "Таблица Materials успешно очищена" });
}));

module.exports = router;
