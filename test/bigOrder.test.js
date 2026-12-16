const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer } = require("./helpers");

let api, token;
before(async () => {
  api = await startServer();
  token = await api.login();
});
after(() => api.stop());

const rows = (make) => Array.from({ length: 25 }, (_, i) => make(i));

// При общем JOIN 25×25×25×25 = 390 625 строк: сервер зависал.
test("заказ с 25 строками в каждой таблице открывается целиком и быстро", { timeout: 20000 }, async () => {
  const created = await api.request("POST", "/orders/create", {
    token,
    body: {
      orderData: { name: "Большой заказ", prepayment: 10 },
      orderDeads: rows((i) => ({ deadName: `Имя ${i}`, deadSecondName: "Ф", deadSurName: "О", deadDateBirth: "01.01.1950", deadDateDeath: "01.01.2020" })),
      orderMaterials: rows((i) => ({ name: `Плита ${i}`, quantity: 1, price: 10, isCreatedMenedger: true })),
      orderWorks: rows((i) => ({ name: `Работа ${i}`, price: 10, parentTitle: "На стелі" })),
      orderServices: rows((i) => ({ name: `Услуга ${i}`, price: 10 })),
    },
  });
  const start = Date.now();
  const { order } = (await api.request("GET", `/orders/${created.body.order.id}`, { token })).body;
  assert.ok(Date.now() - start < 2000, "дольше 2 секунд");
  for (const key of ["OrderDeads", "OrderMaterials", "OrderWorks", "OrderServices"]) assert.equal(order[key].length, 25, key);
  assert.equal((await api.request("GET", "/orders", { token })).status, 200);
});
