const { models } = require("../models/index");
const { Warehouse, Materials, OrderMaterials, Arrival } = models;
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


// Свой материал заказа: change — на сколько изменить заказанное в «Материалах». Возвращает id строки.
// Сначала по materialId: размеры и название в «Материалах» могли поправить.
async function changeOrdered(material, change, materialId, transaction) {
  if (!change) return materialId ?? null;
  const row =
    (materialId && (await Materials.findByPk(materialId, { transaction, lock: transaction.LOCK.UPDATE }))) ||
    (await findMaterial(material, transaction));
  if (row) {
    row.quantity += change;
    await (row.quantity > 0 ? row.save({ transaction }) : row.destroy({ transaction }));
    return row.id;
  }
  if (change < 0) return materialId ?? null;
  const { name, length, width, thickness, price, priceM2, weight } = material;
  const created = await Materials.create({
    name,
    length: length || null,
    width: width || null,
    thickness: thickness || null,
    price: price || 0,
    priceM2,
    weight,
    quantity: change,
    isCreateMenedger: true,
  }, { transaction });
  return created.id;
}

const arrivedOf = (material) => material.quantity - material.deficit;

// Приехавшее под заказ и больше ему не нужное ждёт в «Приходе», пока его не внесут на склад вручную.
// materialId строки — id позиции заказа: по нему камень возвращается, если заказ достали из архива.
async function releaseToArrival(material, quantity, note, transaction) {
  if (quantity <= 0) return;
  const row = await Arrival.findOne({ where: { materialId: material.id }, transaction, lock: transaction.LOCK.UPDATE });
  if (row) return row.update({ quantity: row.quantity + quantity, note }, { transaction });
  const { name, length, width, thickness, price } = material;
  await Arrival.create({ materialId: material.id, name, length, width, thickness, price, quantity, defective: 0, note }, { transaction });
}

async function takeFromArrival(material, transaction) {
  const row = await Arrival.findOne({ where: { materialId: material.id }, transaction, lock: transaction.LOCK.UPDATE });
  if (!row) return 0;
  const taken = Math.min(row.quantity ?? 0, material.quantity);
  await (row.quantity > taken ? row.update({ quantity: row.quantity - taken }, { transaction }) : row.destroy({ transaction }));
  return taken;
}

// Отмена, архив, строку убрали из заказа: ещё не приехавшее больше не заказываем, приехавшее — в «Приход».
async function reverseCustomMaterial(orderMaterials, note, transaction) {
  for (const material of orderMaterials) {
    if (!material.isCreatedMenedger) continue;
    await changeOrdered(material, -material.deficit, material.materialId, transaction);
    await releaseToArrival(material, arrivedOf(material), note, transaction);
  }
}

const SIZES = ["length", "width", "thickness"];
const sameStone = (a, b) => a.name === b.name && SIZES.every((k) => Number(a[k] || 0) === Number(b[k] || 0));

// Прежняя строка заказа с тем же своим материалом; забирает её из previous.
function takePrevious(previous, material) {
  const same = previous.filter((row) => row.isCreatedMenedger && sameStone(row, material));
  const row = same.find((r) => r.id === material.id) ?? same[0];
  if (row) previous.splice(previous.indexOf(row), 1);
  return row;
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

// previous — строки заказа до правки: приехавший свой материал остаётся за заказом и заново не заказывается.
async function handleOrderMaterials(orderMaterials, parentId, transaction, { restoring = false, previous = [], note } = {}) {
  previous = [...previous];
  for (const material of orderMaterials) {
    let deficit = 0;
    if (material.isCreatedMenedger) {
      const old = restoring ? null : takePrevious(previous, material);
      const arrived = restoring ? await takeFromArrival(material, transaction) : old ? arrivedOf(old) : 0;
      deficit = Math.max(material.quantity - arrived, 0);
      const materialId = await changeOrdered(material, deficit - (old?.deficit ?? 0), (old ?? material).materialId, transaction);
      if (restoring) await material.update({ deficit, materialId }, { transaction });
      else await OrderMaterials.create({ ...material, deficit, parentId, warehouseId: null, materialId }, { transaction });
      if (old) await releaseToArrival(old, arrived - material.quantity, note, transaction);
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
      else await OrderMaterials.create({ ...material, deficit, parentId, materialId: null }, { transaction });
    }
  }
  await reverseCustomMaterial(previous, note, transaction);
}

module.exports = {
  LOW_STOCK,
  handleOrderMaterials,
  createMissingMaterial,
  returnMaterialsToWarehouse,
  reverseMaterialDeficit,
  reverseCustomMaterial,
};
