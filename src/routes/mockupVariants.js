const { Router } = require("express");
const { wrap } = require("../middleware/auth");

const router = Router();

// Готовые памятники с сайта art-monolit.com.ua — вживую через его API, без копии в CRM:
// добавили на сайте — сразу видно в конструкторе. Сайт не пускает CRM по CORS, поэтому идём через бэк.
const SITE_API = process.env.SITE_API_URL || "https://art-monolit.com.ua/api";
const SLUGS = { single: "odinarni", double: "podvijni", complex: "kompleksi", military: "vijskovi", cross: "khresti", accessories: "aksesuari" };
const PAGE_SIZE = 24;

// Любая проблема со стороны сайта (недоступен, таймаут, не тот ответ) — помечаем, клиенту отдаём 502.
const siteError = (cause) => Object.assign(new Error("Сайт не отдал каталог", { cause }), { site: true });
const site = async (path) => {
  try {
    const response = await fetch(`${SITE_API}${path}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Сайт ответил ${response.status}`);
    return await response.json();
  } catch (error) {
    throw siteError(error);
  }
};

// id категорий на сайте не меняются — узнаём один раз; не вышло — спросим в следующий раз.
let categoryIds = null;
const categoryId = async (key) => {
  categoryIds ??= site("/categories")
    .then((list) => Object.fromEntries(list.map((c) => [c.slug, c.id])))
    .catch((error) => {
      categoryIds = null;
      throw error;
    });
  const id = (await categoryIds)[SLUGS[key]];
  if (!id) throw siteError(new Error(`На сайте нет категории ${SLUGS[key]}`));
  return id;
};

// ?category=single&search=151&page=2 → { products, hasMore }
router.get("/site", wrap(async (req, res) => {
  const category = String(req.query.category);
  const search = String(req.query.search ?? "").trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  if (!Object.hasOwn(SLUGS, category)) return res.status(400).json({ message: "Неизвестная категория" });
  try {
    const query = new URLSearchParams({ categoryId: await categoryId(category), page, limit: PAGE_SIZE });
    if (search) query.set("search", search);
    const { items, hasMore } = await site(`/products?${query}`);
    const products = items
      .map((p) => ({ id: p.id, name: p.title, imageUrl: (p.images.find((i) => i.isMain) ?? p.images[0])?.url }))
      .filter((p) => p.imageUrl);
    res.json({ products, hasMore });
  } catch (error) {
    if (!error.site) throw error;
    console.error(error);
    res.status(502).json({ message: "Сайт не отдал каталог" });
  }
}));

module.exports = router;
