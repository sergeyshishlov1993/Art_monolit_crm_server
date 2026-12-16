const { models } = require("../models");
const { Defective } = models;

const round = (v) => Math.round(v * 1000) / 1000; // 2.2 − 1.9 в JS — 0.30000000000000004

// Единое правило брака: брак берётся со склада и возвращается на склад, но не больше остатка.
async function setDefective(warehouseItem, requested, transaction) {
  const record = await Defective.findOne({ where: { warehouseId: warehouseItem.id }, transaction });
  const current = record?.quantity ?? 0;
  const taken = Math.min(Math.max(requested, 0) - current, warehouseItem.quantity ?? 0);
  const quantity = round(current + taken);

  warehouseItem.quantity = round((warehouseItem.quantity ?? 0) - taken);
  warehouseItem.defective = quantity;
  await warehouseItem.save({ transaction });

  if (quantity <= 0) return record?.destroy({ transaction });
  if (record) return record.update({ quantity }, { transaction });

  const { name, length, width, thickness, priceM2, price, weight } = warehouseItem;
  return Defective.create(
    { warehouseId: warehouseItem.id, name, length, width, thickness, priceM2, price, weight, quantity },
    { transaction }
  );
}

module.exports = { setDefective };
