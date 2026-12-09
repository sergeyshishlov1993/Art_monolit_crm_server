const { Router } = require("express");
const router = Router();

const { models } = require("../models/index");
const { Defective, Warehouse } = models;
const { Op } = require("sequelize");
const { setDefective } = require("../services/defectiveService");

router.get("/", async (req, res) => {
  const { search } = req.query;

  try {
    const where = {};

    if (search) {
      where[Op.or] = [{ name: { [Op.like]: `%${search}%` } }];
    }

    const defective = await Defective.findAll({ where });
    res.status(200).json({
      message: "Успешно (Брак)",
      defective,
    });
  } catch (error) {
    console.error("Ошибка при обновлении данных:", error);
    res.status(500).json({ message: "Ошибка при обновлении данных" });
  }
});

router.put("/update-quantity/:id", async (req, res) => {
  const transaction = await Defective.sequelize.transaction();

  try {
    const { id } = req.params;
    const { quantity } = req.body;

    const defectiveItem = await Defective.findByPk(id, { transaction });

    if (!defectiveItem) {
      await transaction.rollback();
      return res.status(404).json({ message: "Запись не найдена" });
    }

    const warehouseItem = await Warehouse.findByPk(defectiveItem.warehouseId, {
      transaction,
    });

    if (!warehouseItem) {
      await transaction.rollback();
      return res.status(404).json({ message: "Склад не найден" });
    }

    await setDefective(warehouseItem, Number(quantity) || 0, transaction);

    await transaction.commit();

    res.status(200).json({
      message: "Количество успешно обновлено",
      warehouseItem,
    });
  } catch (error) {
    await transaction.rollback();
    console.error("❌ Ошибка при обновлении количества:", error);
    res.status(500).json({ message: "Ошибка при обновлении количества" });
  }
});

router.delete("/delete/:id", async (req, res) => {
  const transaction = await Defective.sequelize.transaction();

  try {
    const { id } = req.params;

    const defectiveItem = await Defective.findByPk(id, { transaction });

    if (!defectiveItem) {
      await transaction.rollback();
      return res.status(404).json({ message: "Запись не найдена" });
    }

    // Удаление брака = списание: остаток склада не меняется, брак на складе обнуляется.
    await Warehouse.update({ defective: 0 }, { where: { id: defectiveItem.warehouseId }, transaction });
    await defectiveItem.destroy({ transaction });

    await transaction.commit();
    res.status(200).json({ message: "Запись успешно удалена" });
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при удалении записи:", error);
    res.status(500).json({ message: "Ошибка при удалении записи" });
  }
});

module.exports = router;
