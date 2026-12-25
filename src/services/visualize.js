const { randomUUID } = require("crypto");
const { s3, fileUrl } = require("../s3Config");
const { deleteFileFromS3 } = require("./photoService");
const { getSetting } = require("./settings");
const { models } = require("../models");

// Визуализация памятника на кладбище через OpenAI — картинка «для вдохновения», не макет.
// Генерация идёт ~30–60 с, а nginx рвёт запрос через 60 с, поэтому: запустили → вернули id → клиент спрашивает статус.
// ponytail: задачи в памяти одного процесса; при нескольких инстансах — в БД или Redis.
const jobs = new Map();
const VARIANT_COUNTS = [1, 2, 4];
const JOB_TTL = 10 * 60 * 1000;
const GENERATE_TIMEOUT = 8 * 60 * 1000; // 4 варианта рисуются дольше одного

// Картинки аксессуаров — из каталога сайта или загруженные в CRM ресурсы.
const IMAGE_PREFIXES = ["https://crm-art-monolit-photos-bucket.s3.eu-north-1.amazonaws.com/products/", fileUrl("mockups/resources/")];

// Мастер-промт (сцена, погода, размеры) — стандартный; владелец может заменить его в «Настройках».
const BASE_PROMPT = [
  "Photorealistic photo for a client: the granite memorial from the first image installed on a grave at a cemetery.",
  "Keep the memorial exactly as in the first image: shape, proportions, stone colour, portrait, engraved text and ornaments. Do not add or change any text.",
  "Clear sunny weather, clean blue sky without clouds, soft natural daylight, realistic shadows, camera at eye level, slight 3/4 angle.",
  "Keep realistic real-world proportions: the memorial stele is about 100–120 cm tall; a flower bed is about 100 × 50 cm, low, inside the grave border and not wider than the memorial base;",
  "vases and lamps are small: 25, 30 or 40 cm tall — a quarter to a third of the stele height;",
  "a bench is about 100 cm long; paving covers a plot of about 2 × 2 m. Never make the flower bed or the accessories oversized: a vase or a lamp is never knee-high or as tall as the stele.",
].join(" ");

function buildPrompt({ hasPlot, accessories, prompt }) {
  // Картинки аксессуаров идут после макета (и фото участка) в том же порядке, что список.
  const first = hasPlot ? 3 : 2;
  const listed = (group) =>
    accessories.map((a, i) => ({ ...a, image: first + i })).filter((a) => (a.group === "landscaping") === group)
      .map((a) => `${a.name} (image ${a.image})`).join(", ");
  const items = listed(false);
  const landscape = listed(true);
  return [
    getSetting("ai.masterPrompt") || BASE_PROMPT,
    hasPlot
      ? "Place it on the grave plot from the second image and keep that surrounding."
      : "Neat cemetery surroundings: green grass, tidy neighbouring graves, trees in the background.",
    items && `Also place these items next to the memorial, matching their reference images and keeping their real small sizes from above: ${items}.`,
    landscape &&
      `Landscape the grave plot with these elements, matching their reference images: ${landscape}. A fence goes around the perimeter of the grave; slabs, paving and platforms lie flat on the ground of the plot.`,
    prompt && `Manager's wishes (in Russian or Ukrainian): ${prompt}`,
  ].filter(Boolean).join("\n");
}

const fromS3 = async (key) => {
  const object = await s3.getObject({ Bucket: process.env.S3_BUCKET_NAME, Key: key }).promise();
  return new Blob([object.Body], { type: object.ContentType });
};
const fromSite = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Картинка аксессуара не загрузилась: ${response.status}`);
  return new Blob([await response.arrayBuffer()], { type: response.headers.get("content-type") || "image/webp" });
};

// count — сколько вариантов за один запрос (OpenAI отдаёт до 10, мы разрешаем 1, 2 или 4).
async function generate({ mockupKey, plotKey, accessories, prompt, count = 1 }) {
  const form = new FormData();
  form.append("model", "gpt-image-2.6-sunburst"); // gpt-image-2 отключают 10.02.2027
  form.append("n", String(count));
  form.append("size", "1024x1536");
  form.append("quality", "medium");
  form.append("prompt", buildPrompt({ hasPlot: !!plotKey, accessories, prompt }));
  const images = [await fromS3(mockupKey), ...(plotKey ? [await fromS3(plotKey)] : []), ...(await Promise.all(accessories.map((a) => fromSite(a.url))))];
  images.forEach((image, i) => form.append("image[]", image, `image-${i}.${image.type.split("/")[1]}`));

  const response = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(GENERATE_TIMEOUT),
  }).catch((cause) => {
    throw new Error("Нет связи с OpenAI", { cause });
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `OpenAI ответил ${response.status}`);
  return { images: body.data.map((d) => `data:image/png;base64,${d.b64_json}`), usage: body.usage };
}

// Цены gpt-image-2.6-sunburst, $ за 1M токенов (developers.openai.com/api/docs/pricing): текст на входе, картинки на входе, выход.
const PRICE = { text: 5, image: 8, output: 30 };
function costOf(usage = {}) {
  const { text_tokens = 0, image_tokens = 0 } = usage.input_tokens_details ?? {};
  return (text_tokens * PRICE.text + image_tokens * PRICE.image + (usage.output_tokens ?? 0) * PRICE.output) / 1e6;
}

// Запускает генерацию, возвращает id задачи. Временные файлы (макет, фото участка) удаляются после.
// Удачная генерация записывается в расход ИИ того, кто её запустил.
function startVisualization(input, userId) {
  const id = randomUUID();
  jobs.set(id, { status: "pending" });
  setTimeout(() => jobs.delete(id), JOB_TTL).unref();
  generate(input)
    .then(({ images, usage }) => {
      jobs.set(id, { status: "done", images, image: images[0] }); // image — для вкладок со старой версией CRM
      models.AiUsage.create({
        userId,
        inputTokens: usage?.input_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
        costUsd: costOf(usage).toFixed(4),
      }).catch((error) => console.error("Расход ИИ не записан:", error));
    })
    .catch((error) => {
      console.error("Ошибка визуализации:", error);
      jobs.set(id, { status: "error", message: error.message });
    })
    .finally(() => Promise.all([input.mockupKey, input.plotKey].filter(Boolean).map(deleteFileFromS3)).catch(console.error));
  return id;
}

const visualizationJob = (id) => jobs.get(id);

// Аксессуары — картинки каталога сайта или ресурсов CRM: [{ name, url }]; иначе null.
const siteAccessories = (list, max) =>
  (list ?? []) instanceof Array &&
  (list ?? []).every((a) => typeof a?.name === "string" && IMAGE_PREFIXES.some((p) => String(a.url).startsWith(p)))
    ? (list ?? []).slice(0, max).map((a) => ({ name: a.name.slice(0, 100), url: String(a.url), ...(a.group === "landscaping" && { group: "landscaping" }) }))
    : null;

module.exports = { siteAccessories, startVisualization, visualizationJob, buildPrompt, costOf, BASE_PROMPT, VARIANT_COUNTS };
