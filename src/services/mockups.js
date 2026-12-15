const { deleteFileFromS3 } = require("./photoService");

const keyOf = (url) => String(url ?? "").match(/mockups\/[0-9a-f-]{36}\.[a-z]+$/)?.[0];

// Макет удаляется вместе со своими фото в хранилище.
async function removeMockup(draft) {
  await draft.destroy();
  await Promise.all((draft.data?.photos ?? []).map((p) => keyOf(p.url)).filter(Boolean).map(deleteFileFromS3));
}

module.exports = { removeMockup };
