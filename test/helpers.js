const app = require("../src");
const { sequelize } = require("../src/models");

// Поднимает app на случайном порту, отдаёт base URL и функции запроса/логина.
async function startServer() {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const request = async (method, path, { body, token } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()); // BOM у CSV не срезать
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = res.headers.get("content-type")?.startsWith("text/csv") ? text : null;
    }
    return { status: res.status, headers: res.headers, body: parsed };
  };

  const login = async (name = "Владелец", password = "123456") =>
    (await request("POST", "/auth/login", { body: { name, password } })).body.accessToken;

  const stop = async () => {
    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
  };

  return { base, request, login, stop };
}

module.exports = { startServer };
