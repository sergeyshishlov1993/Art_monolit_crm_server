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

// Категории сайта держим 10 минут: новая подкатегория «Благоустрою» появится без перезапуска. Не вышло — спросим в следующий раз.
const CATEGORIES_TTL = 10 * 60 * 1000;
let categories = null;
const siteCategories = () => {
  if (!categories) {
    categories = site("/categories").catch((error) => {
      categories = null;
      throw error;
    });
    setTimeout(() => (categories = null), CATEGORIES_TTL).unref();
  }
  return categories;
};
const categoryId = async (slug) => {
  const id = (await siteCategories()).find((c) => c.slug === slug)?.id;
  if (!id) throw siteError(new Error(`На сайте нет категории ${slug}`));
  return id;
};
// Подкатегории «Благоустрою» (плиты, ограды, майданчики) — для ИИ-фото, в порядке сайта.
const LANDSCAPING = "blagoustrij";
const landscaping = async () => {
  const list = await siteCategories();
  const parentId = list.find((c) => c.slug === LANDSCAPING)?.id;
  return parentId
    ? list.filter((c) => c.parentId === parentId && c.isActive !== false).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    : [];
};

router.get("/site/landscaping", wrap(async (req, res) => {
  try {
    res.json({ categories: (await landscaping()).map((c) => ({ slug: c.slug, name: c.name })) });
  } catch (error) {
    if (!error.site) throw error;
    console.error(error);
    res.status(502).json({ message: "Сайт не отдал каталог" });
  }
}));

// ?category=single&search=151&page=2 → { products, hasMore }; category=landscaping&sub=ogorozhi — подкатегория «Благоустрою».
router.get("/site", wrap(async (req, res) => {
  const category = String(req.query.category);
  const search = String(req.query.search ?? "").trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const sub = String(req.query.sub ?? "");
  if (!Object.hasOwn(SLUGS, category) && category !== "landscaping") return res.status(400).json({ message: "Неизвестная категория" });
  try {
    let id;
    if (category === "landscaping") {
      id = (await landscaping()).find((c) => c.slug === sub)?.id;
      if (!id) return res.status(400).json({ message: "Неизвестная категория" });
    } else id = await categoryId(SLUGS[category]);
    const query = new URLSearchParams({ categoryId: id, page, limit: PAGE_SIZE });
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
