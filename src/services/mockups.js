const { deleteFileFromS3 } = require("./photoService");

const keyOf = (url) => String(url ?? "").match(/mockups\/[0-9a-f-]{36}\.[a-z]+$/)?.[0];

// Макет удаляется вместе со своими фото в хранилище.
async function removeMockup(draft) {
  await draft.destroy();
  await Promise.all((draft.data?.photos ?? []).map((p) => keyOf(p.url)).filter(Boolean).map(deleteFileFromS3));
}

// Журнал ИИ-фото хранит 90 дней: старые записи удаляются вместе с картинкой. Запуск — раз в сутки.
const JOURNAL_DAYS = 90;
async function pruneJournal() {
  const { Op } = require("sequelize");
  const { models } = require("../models");
  const old = await models.MockupJournal.findAll({
    where: { createdAt: { [Op.lt]: new Date(Date.now() - JOURNAL_DAYS * 24 * 60 * 60 * 1000) } },
    attributes: ["id", "fileKey"],
  });
  for (const entry of old) {
    await entry.destroy();
    await deleteFileFromS3(entry.fileKey).catch(console.error);
  }
  return old.length;
}
function startJournalPrune() {
  const run = () => pruneJournal().catch((error) => console.error("Очистка журнала ИИ-фото:", error.message));
  run();
  setInterval(run, 24 * 60 * 60 * 1000).unref();
}

module.exports = { removeMockup, pruneJournal, startJournalPrune, JOURNAL_DAYS };
