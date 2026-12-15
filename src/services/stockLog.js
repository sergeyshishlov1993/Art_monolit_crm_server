const { AsyncLocalStorage } = require("async_hooks");

// Журнал склада. Любое изменение остатка идёт через save/destroy строки Warehouse — их и слушаем.
// Кто — из текущего запроса (кладёт authenticate), почему — transaction.stockReason (ставит тот, кто меняет склад).
const requestUser = new AsyncLocalStorage();

const num = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const label = ({ name, length, width, thickness }) =>
  [name, [length, width, thickness].filter(Boolean).join("×")].filter(Boolean).join(" ").slice(0, 500) || "Без названия";

// Ошибка журнала не ломает основное действие: оно уже закоммичено.
const write = (sequelize, rows) =>
  sequelize.models.StockLog.bulkCreate(rows).catch((error) => console.error("Журнал склада не записан:", error.message));

// Правка заказа возвращает весь камень и списывает заново — поэтому пишем итог транзакции, а не каждый шаг.
function record(item, before, after, transaction, always) {
  const row = {
    warehouseId: item.id, userId: requestUser.getStore()?.userId ?? null, item: label(item), before: num(before), after: num(after),
  };
  if (!transaction) return before === after && !always ? undefined : write(item.sequelize, [{ ...row, reason: "Склад" }]);
  if (!transaction.stockChanges) {
    transaction.stockChanges = new Map();
    transaction.afterCommit(() => {
      const rows = [...transaction.stockChanges.values()].filter((r) => r.always || r.before !== r.after);
      return rows.length ? write(item.sequelize, rows.map((r) => ({ ...r, reason: transaction.stockReason ?? "Склад" }))) : undefined;
    });
  }
  const first = transaction.stockChanges.get(item.id);
  transaction.stockChanges.set(item.id, { ...row, before: first?.before ?? row.before, always: always || first?.always });
}

function trackStock(Warehouse) {
  Warehouse.addHook("beforeSave", (item, { transaction }) => {
    if (item.isNewRecord) return record(item, 0, item.quantity, transaction, true);
    if (item.changed("quantity")) return record(item, item.previous("quantity"), item.quantity, transaction);
  });
  Warehouse.addHook("beforeDestroy", (item, { transaction }) => record(item, item.quantity, 0, transaction, true));
}

module.exports = { requestUser, trackStock };
