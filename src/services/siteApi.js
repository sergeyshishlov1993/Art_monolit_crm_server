// Запросы CRM → API сайта под общим токеном интеграции (CRM_INTEGRATION_TOKEN на обоих серверах).
// Ошибка несёт status для ответа клиенту: 503 — нет токена, 504 — сайт не ответил, 404 — нет заявки, 502 — прочее.
async function siteApi(path, { method = "GET", body } = {}) {
  const token = process.env.CRM_INTEGRATION_TOKEN;
  if (!token) throw Object.assign(new Error("Не настроен токен CRM-интеграции"), { status: 503 });
  const base = (process.env.SITE_API_URL || "https://art-monolit.com.ua/api").replace(/\/$/, "");
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    throw Object.assign(new Error(error.name === "TimeoutError" ? "Сайт не ответил вовремя" : "Не удалось связаться с сайтом"), { status: error.name === "TimeoutError" ? 504 : 502 });
  }
  if (!response.ok) throw Object.assign(new Error(response.status === 404 ? "Заявка не найдена" : "Сайт вернул ошибку"), { status: response.status === 404 ? 404 : 502 });
  return response.json();
}

module.exports = { siteApi };
