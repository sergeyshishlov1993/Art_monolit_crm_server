const express = require("express");
const { wrap } = require("../middleware/auth");
const { checkBotToken, parseChatIds } = require("../middleware/bots");
const { getSetting, saveSettings } = require("../services/settings");
const { BASE_PROMPT } = require("../services/visualize");

// «Настройки» владельца: токены ботов Telegram, разрешённые чаты, мастер-промт ИИ-фото.
// Токены наружу не отдаём — только последние 4 символа.
const router = express.Router();
const BOTS = ["status", "orders", "warehouse"];
const TOKEN = /^\d{5,}:[\w-]{30,}$/;
const mask = (token) => (token ? `…${token.slice(-4)}` : null);

router.get("/", wrap(async (req, res) => {
  res.json({
    tokens: Object.fromEntries(BOTS.map((name) => [name, mask(getSetting(`telegram.${name}`))])),
    allowedChatIds: getSetting("telegram.allowedChatIds"),
    masterPrompt: getSetting("ai.masterPrompt") || BASE_PROMPT,
    defaultMasterPrompt: BASE_PROMPT,
  });
}));

// Передаются только меняемые поля. Токен: новый — проверяем в Telegram; пустая строка — убрать из CRM.
router.put("/", wrap(async (req, res) => {
  const { tokens = {}, allowedChatIds, masterPrompt } = req.body ?? {};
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

  await saveSettings(values);
  res.json({ message: "Настройки сохранены" });
}));

module.exports = router;
