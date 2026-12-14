const { Router } = require("express");
const { wrap } = require("../middleware/auth");

// Миниатюра памятника по ссылке на сайт (поле «Памятник на сайте» заказа, ссылка из заявки).
const router = Router();
const SITE_API = (process.env.SITE_API_URL || "https://art-monolit.com.ua/api").replace(/\/$/, "");
const HOSTS = new Set(["art-monolit.com.ua", "www.art-monolit.com.ua"]);
const TTL_MS = 60 * 60 * 1000;
// ponytail: кэш в памяти процесса, чистится целиком при переполнении — хватает для сотни-другой товаров.
const cache = new Map(); // slug → { at, thumb }

// https://art-monolit.com.ua/catalog/<категория>/<slug> → slug; чужая или кривая ссылка → null.
const slugOf = (url) => {
  try {
    const { hostname, pathname } = new URL(url);
    const [, catalog, , slug] = pathname.split("/");
    return HOSTS.has(hostname) && catalog === "catalog" && slug ? decodeURIComponent(slug) : null;
  } catch {
    return null;
  }
};

// ?url=… → { title, imageUrl } или 404, если товара нет или ссылка не на каталог сайта.
router.get("/thumb", wrap(async (req, res) => {
  const slug = slugOf(String(req.query.url ?? ""));
  if (!slug) return res.status(404).json({ message: "Не ссылка на товар сайта" });

  const hit = cache.get(slug);
  if (!hit || Date.now() - hit.at > TTL_MS) {
    let thumb = null;
    try {
      const response = await fetch(`${SITE_API}/products/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(5000) });
      if (response.ok) {
        const product = await response.json();
        const image = product.images?.find((i) => i.isMain) ?? product.images?.[0];
        if (image?.url?.startsWith("https://")) thumb = { title: product.title ?? "", imageUrl: image.url };
      } else if (response.status !== 404) {
        return res.status(502).json({ message: "Сайт не ответил" }); // сбой сайта не кэшируем
      }
    } catch {
      return res.status(502).json({ message: "Сайт не ответил" });
    }
    if (cache.size > 1000) cache.clear();
    cache.set(slug, { at: Date.now(), thumb });
  }

  const { thumb } = cache.get(slug);
  return thumb ? res.json(thumb) : res.status(404).json({ message: "Товар не найден" });
}));

module.exports = router;
