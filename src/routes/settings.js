const express = require("express");
const { wrap } = require("../middleware/auth");
const { checkBotToken, parseChatIds } = require("../middleware/bots");
const { getSetting, saveSettings, COMPANY, company, rejectReasons, DEFAULT_REJECT_REASONS } = require("../services/settings");
const { stuckDays } = require("../services/stuckOrders");
const { BASE_PROMPT } = require("../services/visualize");

// «Настройки» владельца: токены ботов Telegram, разрешённые чаты, мастер-промт ИИ-фото.
// Токены наружу не отдаём — только последние 4 символа.
const router = express.Router();
const BOTS = ["status", "orders", "warehouse", "client"]; // client — бот для клиентов (статус заказа)
const TOKEN = /^\d{5,}:[\w-]{30,}$/;
const mask = (token) => (token ? `…${token.slice(-4)}` : null);

router.get("/", wrap(async (req, res) => {
  res.json({
    tokens: Object.fromEntries(BOTS.map((name) => [name, mask(getSetting(`telegram.${name}`))])),
    allowedChatIds: getSetting("telegram.allowedChatIds"),
    masterPrompt: getSetting("ai.masterPrompt") || BASE_PROMPT,
    defaultMasterPrompt: BASE_PROMPT,
    stuckDays: stuckDays(),
    rejectReasons: rejectReasons(),
    clientPhone: getSetting("client.phone"),
    clientSite: getSetting("client.site"),
    company: company(),
  });
}));

// Передаются только меняемые поля. Токен: новый — проверяем в Telegram; пустая строка — убрать из CRM.
router.put("/", wrap(async (req, res) => {
  const { tokens = {}, allowedChatIds, masterPrompt, stuckDays: days, rejectReasons: reasons, clientPhone, clientSite, company: requisites = {} } = req.body ?? {};
  const values = {};

  for (const name of BOTS) {
    if (tokens[name] === undefined) continue;
    const token = String(tokens[name]).trim();
    if (token && !TOKEN.test(token)) return res.status(400).json({ message: `Неверный формат токена (${name})` });
    if (token) {
      const ok = await checkBotToken(token).then(() => true, () => false);
      if (!ok) return res.status(400).json({ message: `Telegram не принял токен (${name})` });
    }
    values[`telegram.${name}`] = token;
  }
  if (allowedChatIds !== undefined) {
    const ids = parseChatIds(allowedChatIds);
    if (String(allowedChatIds).trim() && !ids.length) return res.status(400).json({ message: "ID чатов — числа через запятую" });
    values["telegram.allowedChatIds"] = ids.join(", ");
  }
  if (masterPrompt !== undefined) {
    const text = String(masterPrompt).trim().slice(0, 4000);
    values["ai.masterPrompt"] = text === BASE_PROMPT ? "" : text; // стандартный не храним
  }

  if (days !== undefined) {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 365) return res.status(400).json({ message: "Порог застрявших — целое число дней от 1 до 365" });
    values["orders.stuckDays"] = n === 7 ? "" : String(n); // 7 — стандарт, не храним
  }
  if (reasons !== undefined) {
    if (!Array.isArray(reasons)) return res.status(400).json({ message: "Причины отказа — список" });
    const list = [...new Set(reasons.map((r) => String(r).trim().slice(0, 100)).filter(Boolean))].slice(0, 30);
    values["calc.rejectReasons"] = list.join("\n") === DEFAULT_REJECT_REASONS.join("\n") ? "" : list.join("\n");
  }

  if (clientPhone !== undefined) values["client.phone"] = String(clientPhone).trim().slice(0, 40);
  if (clientSite !== undefined) {
    const site = String(clientSite).trim();
    if (site && !/^https?:\/\/[^\s]+$/.test(site)) return res.status(400).json({ message: "Сайт — адрес вида https://…" });
    values["client.site"] = site.slice(0, 200);
  }

  for (const key of COMPANY) {
    if (requisites[key] === undefined) continue;
    values[`company.${key}`] = String(requisites[key]).trim().slice(0, 200);
  }
  if (values["company.iban"]) {
    const iban = values["company.iban"].replace(/\s/g, "").toUpperCase();
    if (!/^UA\d{27}$/.test(iban)) return res.status(400).json({ message: "IBAN: UA и 27 цифр" });
    values["company.iban"] = iban;
  }

  await saveSettings(values);
  res.json({ message: "Настройки сохранены" });
}));

module.exports = router;
