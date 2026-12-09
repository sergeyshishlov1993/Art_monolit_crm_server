const { Router } = require("express");
const router = Router();

const { models } = require("../models/index");
const { Arrival, Warehouse, Defective } = models;
const { Op } = require("sequelize");
const { v4: uuidv4 } = require('uuid');

router.get("/", async (req, res) => {
  const { search } = req.query;
  try {
    const where = {};
    if (search) {
      where[Op.or] = [{ name: { [Op.like]: `%${search}%` } }];
    }
    const arrival = await Arrival.findAll({ where });
    res.status(200).json({
      message: "Успешно (Приход)",
      arrival,
    });
  } catch (error) {
    console.error("Ошибка при получении данных:", error);
    res.status(500).json({ message: "Ошибка при получении данных" });
  }
});

router.post("/create", async (req, res) => {
  const { arrivalData } = req.body;
  const transaction = await Arrival.sequelize.transaction();
  try {

    const generatedMaterialId = uuidv4();

    const dataToCreate = {
      ...arrivalData,
      materialId: generatedMaterialId
    };

    const materials = await Arrival.create(dataToCreate, { transaction });

    await transaction.commit();
    res.status(200).json({
      message: "Успешно добавленно",
      materials,
    });
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при создании:", error);
    res.status(500).json({ message: "Ошибка при создании" });
  }
});

router.post("/transfer-to-warehouse", async (req, res) => {
  const transaction = await Arrival.sequelize.transaction();
  try {
    const arrivals = await Arrival.findAll({ transaction, lock: transaction.LOCK.UPDATE });
    if (!arrivals.length) {
      await transaction.rollback();
      return res.status(404).json({ message: "Нет данных для переноса" });
    }

    for (const arrival of arrivals) {
      const { name, length, width, thickness, weight, priceM2, price } = arrival;
      // Сначала по id (материал, заказанный под дефицит склада), иначе — тот же камень по названию, размерам и цене.
      const warehouseItem =
        (await Warehouse.findByPk(arrival.materialId, { transaction })) ||
        (await Warehouse.findOne({ where: { name, length, width, thickness, priceM2, price }, transaction })) ||
        Warehouse.build({ id: arrival.materialId, name, length, width, thickness, weight, priceM2, price, quantity: 0 });

      warehouseItem.quantity = (warehouseItem.quantity ?? 0) + (arrival.quantity ?? 0);
      await warehouseItem.save({ transaction });

      // Брак из прихода сразу в брак склада (сверх уже имеющегося).
      if (arrival.defective > 0) {
        const record = await Defective.findOne({ where: { warehouseId: warehouseItem.id }, transaction });
        const defective = (record?.quantity ?? 0) + arrival.defective;
        warehouseItem.defective = defective;
        await warehouseItem.save({ transaction });
        record
          ? await record.update({ quantity: defective }, { transaction })
          : await Defective.create({ warehouseId: warehouseItem.id, name, length, width, thickness, priceM2, price, weight, quantity: defective }, { transaction });
      }
    }

    // Приход очищается в той же транзакции — повторный клик ничего не удвоит.
    await Arrival.destroy({ where: {}, transaction });
    await transaction.commit();

    res.status(200).json({ message: "Данные перенесены на склад, приход очищен" });
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при переносе данных:", error);
    res.status(500).json({ message: "Ошибка при переносе данных" });
  }
});

router.put("/update/:id", async (req, res) => {
  const { id } = req.params;
  const { arrivalData } = req.body;
  const transaction = await Arrival.sequelize.transaction();
  try {
    const arrival = await Arrival.findByPk(id);
    if (!arrival) {
      await transaction.rollback();
      return res.status(404).json({ message: "Материал не найден" });
    }
    const updatedArrival = await arrival.update(arrivalData, { transaction });
    await transaction.commit();
    res.status(200).json({
      message: "Материал успешно обновлён",
      arrival: updatedArrival,
    });
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при обновлении:", error);
    res.status(500).json({ message: "Ошибка при обновлении" });
  }
});

router.delete("/delete/:id", async (req, res) => {
  const { id } = req.params;
  const transaction = await Arrival.sequelize.transaction();
  try {
    const arrival = await Arrival.findByPk(id);
    if (!arrival) {
      await transaction.rollback();
      return res.status(404).json({ message: "Материал не найден" });
    }
    await arrival.destroy({ transaction });
    await transaction.commit();
    res.status(200).json({ message: "Материал успешно удалён" });
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при удалении:", error);
    res.status(500).json({ message: "Ошибка при удалении" });
  }
});

router.delete("/clear", async (req, res) => {
  const transaction = await Arrival.sequelize.transaction();
  try {
    await Arrival.destroy({ where: {}, transaction });
    await transaction.commit();
    res.status(200).json({
      message: "Таблица Arrival успешно очищена",
    });
  } catch (error) {
    await transaction.rollback();
    console.error("Ошибка при очистке таблицы:", error);
    res.status(500).json({
      message: "Ошибка при очистке таблицы",
    });
  }
});

module.exports = router;

