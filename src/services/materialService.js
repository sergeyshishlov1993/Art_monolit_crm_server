const { models } = require("../models/index");
const { Warehouse, Materials, OrderMaterials } = models;
const { sendLowStockNotification } = require("./notificationService");

const LOW_STOCK = 5; // порог из старого кода уведомлений

// Строка менеджера ищется только среди строк менеджера: ручные и дефицитные строки того же камня — отдельные.
async function findMaterial(material, transaction) {
  return await Materials.findOne({
    where: {
      isCreateMenedger: true,
      name: material.name,
      length: material.length || null,
      width: material.width || null,
      thickness: material.thickness || null,
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
}


async function handleCustomMaterial(material, transaction) {
  const existingMaterial = await findMaterial(material, transaction);
  const newQuantity = material.quantity;

  if (existingMaterial) {
    // Один кастомный материал может быть в нескольких заказах — суммируем.
    existingMaterial.quantity += newQuantity;
    await existingMaterial.save({ transaction });
    return existingMaterial;
  } 
    return await Materials.create({
      id: material.id || require("crypto").randomUUID(),
      name: material.name,
      length: material.length || null,
      width: material.width || null,
      thickness: material.thickness || null,
      price: material.price || 0,
      priceM2: material.priceM2,
      weight: material.weight,
      quantity: newQuantity,
      isCreateMenedger: true,
    }, { transaction });
  
}

async function reverseCustomMaterial(orderMaterials, transaction) {
  for (const material of orderMaterials) {
    if (material.isCreatedMenedger) {
      const materialToReverse = await findMaterial(material, transaction);
      if (materialToReverse) {
        const oldQuantity = parseFloat(material.quantity) || 0;
        materialToReverse.quantity -= oldQuantity;
        if (materialToReverse.quantity <= 0) {
          await materialToReverse.destroy({ transaction });
        } else {
          await materialToReverse.save({ transaction });
        }
      }
    }
  }
}

// Строка дефицита — по id склада: так её находят откат дефицита и приход.
async function createMissingMaterial(material, deficit, transaction) {
  const existingMaterial = await Materials.findByPk(material.id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!existingMaterial) {
    await Materials.create({
      id: material.id,
      name: material.name,
      length: material.length || null,
      width: material.width || null,
      thickness: material.thickness || null,
      price: material.price || 0,
      priceM2: material.priceM2,
      weight: material.weight,
      quantity: deficit,
      isCreateMenedger: false,
    }, { transaction });
  } else {
    existingMaterial.quantity += deficit;
    await existingMaterial.save({ transaction });
  }
}

async function returnMaterialsToWarehouse(orderMaterials, transaction) {
  for (const material of orderMaterials) {
    if (material.isCreatedMenedger || !material.warehouseId) continue;
    const warehouseItem = await Warehouse.findByPk(material.warehouseId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!warehouseItem) {
      console.warn(`Складской товар с ID ${material.warehouseId} не найден.`);
      continue;
    }
    const returnableQuantity = parseFloat(material.quantity) - parseFloat(material.deficit || 0);
    warehouseItem.quantity += returnableQuantity;
    await warehouseItem.save({ transaction });
  }
}

async function reverseMaterialDeficit(orderMaterials, transaction) {
  for (const material of orderMaterials) {
    if (material.isCreatedMenedger || !material.warehouseId || !(material.deficit > 0)) continue;
    const deficitMaterial = await Materials.findByPk(material.warehouseId, { transaction, lock: transaction.LOCK.UPDATE });
    if (deficitMaterial) {
      deficitMaterial.quantity -= material.deficit;
      if (deficitMaterial.quantity <= 0) {
        await deficitMaterial.destroy({ transaction });
      } else {
        await deficitMaterial.save({ transaction });
      }
    }
  }
}

async function handleOrderMaterials(
    orderMaterials,
    parentId,
    transaction,
    restoring = false
) {
  for (const material of orderMaterials) {
    let deficit = 0;
    if (material.isCreatedMenedger) {
      const customMaterial = await handleCustomMaterial(material, transaction);
      if (!restoring) {
        await OrderMaterials.create({ ...material, deficit, parentId, warehouseId: null, materialId: customMaterial.id }, { transaction });
      }
    } else {
      if (!material.warehouseId) {
        throw new Error(`Материал "${material.name}" не является кастомным, но у него отсутствует ID склада (warehouseId).`);
      }
      // Блокировка строки склада: параллельный заказ ждёт и читает уже списанный остаток.
      const warehouseItem = await Warehouse.findByPk(material.warehouseId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!warehouseItem) {
        const error = new Error(`Материал «${material.name}» больше не числится на складе`);
        error.code = "ORDER_WAREHOUSE_ITEM_MISSING";
        throw error;
      }
      const requiredQty = material.quantity;
      if (warehouseItem.quantity >= requiredQty) {
        warehouseItem.quantity -= requiredQty;
      } else {
        deficit = requiredQty - warehouseItem.quantity;
        warehouseItem.quantity = 0;
        await createMissingMaterial({ ...warehouseItem.toJSON(), id: warehouseItem.id }, deficit, transaction);
      }
      await warehouseItem.save({ transaction });
      if (warehouseItem.quantity < LOW_STOCK) {
        const { name, length, width, thickness, quantity } = warehouseItem;
        transaction.afterCommit(() => { void sendLowStockNotification(`${name} ${length}x${width}x${thickness}`, quantity); });
      }
      if (restoring) await material.update({ deficit }, { transaction });
      else await OrderMaterials.create({ ...material, deficit, parentId }, { transaction });
    }
  }
}

module.exports = {
  handleOrderMaterials,
  createMissingMaterial,
  returnMaterialsToWarehouse,
  reverseMaterialDeficit,
  reverseCustomMaterial,
};
