const { Router } = require("express");
const router = Router();

const { sequelize, models } = require("../models/index");
const { Arrival, Warehouse, Defective, Materials, OrderMaterials, Orders } = models;
const { Op } = require("sequelize");
const { v4: uuidv4 } = require('uuid');
const { wrap } = require("../middleware/auth");

router.get("/", wrap(async (req, res) => {
  const { search } = req.query;
  const where = search ? { [Op.or]: [{ name: { [Op.like]: `%${search}%` } }] } : {};
  const arrival = await Arrival.findAll({ where });
  res.status(200).json({ message: "Успешно (Приход)", arrival });
}));

router.post("/create", wrap(async (req, res) => {
  const materials = await Arrival.create({ ...req.body.arrivalData, materialId: uuidv4() });
  res.status(200).json({ message: "Успешно добавленно", materials });
}));

// Приход сначала закрывает дефицит заказов: нехватку со склада (warehouseId) или свой материал заказа (materialId).
// От старых заказов к новым, кроме завершённых и отменённых. Возвращает остаток для общего склада.
async function coverOrderDeficits(stone, quantity, transaction) {
  let available = quantity;
  const short = await OrderMaterials.findAll({
    where: { ...stone, deficit: { [Op.gt]: 0 } },
    include: { model: Orders, required: true, where: { archivedAt: null, [Op.or]: [{ status: null }, { status: { [Op.notIn]: ["completed", "cancelled"] } }] } },
    // При равном времени (старые заказы хранят время до секунды) — по числу в номере заказа: «te-9» раньше «te-10».
    order: [[Orders, "createdAt", "ASC"], [sequelize.literal("CAST(SUBSTRING_INDEX(`Order`.`order_number`, '-', -1) AS UNSIGNED)"), "ASC"]],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  for (const row of short) {
    if (available <= 0) break;
    const covered = Math.min(row.deficit, available);
    available -= covered;
    await row.update({ deficit: row.deficit - covered }, { transaction });
  }
  return available;
}

async function reduceMaterialOrder(id, quantity, transaction) {
  if (quantity <= 0) return;
  const ordered = await Materials.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!ordered) return;
  ordered.quantity -= quantity;
  await (ordered.quantity > 0 ? ordered.save({ transaction }) : ordered.destroy({ transaction }));
}

router.post("/transfer-to-warehouse", wrap(async (req, res) => {
  const moved = await sequelize.transaction(async (transaction) => {
    const arrivals = await Arrival.findAll({ transaction, lock: transaction.LOCK.UPDATE });
    if (!arrivals.length) return false;
    transaction.stockReason = "Приход";

    for (const arrival of arrivals) {
      const { name, length, width, thickness, weight, priceM2, price } = arrival;
      const arrived = arrival.quantity ?? 0;
      await reduceMaterialOrder(arrival.materialId, arrived, transaction);
      // Материал под заказ остаётся за заказом: на склад идёт только лишнее.
      const quantity = await coverOrderDeficits({ materialId: arrival.materialId }, arrived, transaction);
      if (arrived > 0 && !quantity && !(arrival.defective > 0)) continue;
      // Сначала по id (материал, заказанный под дефицит склада), иначе — тот же камень по названию, размерам и цене.
      const lock = transaction.LOCK.UPDATE;
      const warehouseItem =
        (await Warehouse.findByPk(arrival.materialId, { transaction, lock })) ||
        (await Warehouse.findOne({ where: { name, length, width, thickness, priceM2, price }, transaction, lock })) ||
        Warehouse.build({ id: arrival.materialId, name, length, width, thickness, weight, priceM2, price, quantity: 0 });

      const available = await coverOrderDeficits({ warehouseId: warehouseItem.id }, quantity, transaction);
      // У ручного прихода свой id. Закрытый им дефицит уменьшает закупку по id склада.
      if (arrival.materialId !== warehouseItem.id) {
        await reduceMaterialOrder(warehouseItem.id, quantity - available, transaction);
      }
      warehouseItem.quantity = (warehouseItem.quantity ?? 0) + available;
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
    return true;
  });

  if (!moved) return res.status(404).json({ message: "Нет данных для переноса" });
  res.status(200).json({ message: "Данные перенесены на склад, приход очищен" });
}));

router.put("/update/:id", wrap(async (req, res) => {
  const arrival = await Arrival.findByPk(req.params.id);
  if (!arrival) return res.status(404).json({ message: "Материал не найден" });
  await arrival.update(req.body.arrivalData);
  res.status(200).json({ message: "Материал успешно обновлён", arrival });
}));

router.delete("/delete/:id", wrap(async (req, res) => {
  const arrival = await Arrival.findByPk(req.params.id);
  if (!arrival) return res.status(404).json({ message: "Материал не найден" });
  await arrival.destroy();
  res.status(200).json({ message: "Материал успешно удалён" });
}));

router.delete("/clear", wrap(async (req, res) => {
  await Arrival.destroy({ where: {} });
  res.status(200).json({ message: "Таблица Arrival успешно очищена" });
}));

module.exports = router;
