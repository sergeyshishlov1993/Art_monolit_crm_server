const { Router } = require("express");
const { Op } = require("sequelize");
const { models } = require("../models/index");
const { wrap, storeOf } = require("../middleware/auth");
const { siteApi } = require("../services/siteApi");

// Экран «Заявки с сайта»: заявки и их статусы живут на сайте, CRM читает и меняет их через API сайта.
const router = Router();
const STATUSES = ["NEW", "IN_PROGRESS", "CALCULATION", "OFFER", "ORDERED", "REJECTED"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Магазин CRM → город сайта (id из настроек сайта). Магазин не в списке (и владелец) — видит все города.
const STORE_CITY = {};
const cityOf = (req) => STORE_CITY[storeOf(req.currentUser)];

const fail = (res, error) => res.status(error.status || 502).json({ message: error.message || "Сайт не ответил" });

// ?status=NEW&search=…&page=2&limit=25 → { items, total, page, totalPages }; у заявки с просчётом — preOrderId.
router.get("/", wrap(async (req, res) => {
  const query = new URLSearchParams({
    page: String(Math.max(1, parseInt(req.query.page, 10) || 1)),
    limit: String(Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20))),
  });
  if (STATUSES.includes(req.query.status)) query.set("status", req.query.status);
  const search = String(req.query.search ?? "").trim().slice(0, 100);
  if (search) query.set("search", search);
  if (cityOf(req)) query.set("city", cityOf(req));

  let data;
  try { data = await siteApi(`/leads/crm/list?${query}`); } catch (error) { return fail(res, error); }

  const ids = data.items.map((lead) => lead.id);
  const linked = ids.length
    ? await models.PreOrders.findAll({ where: { siteLeadId: { [Op.in]: ids } }, attributes: ["id", "siteLeadId"] })
    : [];
  const preOrderOf = Object.fromEntries(linked.map((p) => [p.siteLeadId, p.id]));

  res.json({
    items: data.items.map((lead) => ({
      id: lead.id,
      number: lead.number,
      createdAt: lead.createdAt,
      name: lead.name,
      phone: lead.phone,
      message: lead.message,
      source: lead.source,
      status: lead.status,
      rejectReason: lead.rejectReason ?? null,
      adminComment: lead.adminComment,
      city: lead.city,
      utmSource: lead.utmSource,
      utmCampaign: lead.utmCampaign,
      productTitle: lead.product?.title ?? null,
      productImageUrl: lead.product?.images?.[0]?.url?.startsWith("https://") ? lead.product.images[0].url : null,
      preOrderId: preOrderOf[lead.id] ?? null,
    })),
    total: data.total,
    page: data.page,
    totalPages: data.totalPages,
  });
}));

// { status?, rejectReason?, adminComment? } — то же, что правка заявки в админке сайта.
router.put("/:id", wrap(async (req, res) => {
  const { id } = req.params;
  if (!UUID.test(id)) return res.status(400).json({ message: "Неверный ID заявки" });
  const { status, rejectReason, adminComment } = req.body ?? {};
  if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ message: "Неверный статус" });
  if (adminComment !== undefined && typeof adminComment !== "string") return res.status(400).json({ message: "Неверный комментарий" });
  if (rejectReason !== undefined && rejectReason !== null && typeof rejectReason !== "string") return res.status(400).json({ message: "Неверная причина отказа" });

  try {
    // Заявку чужого города не показываем — и не меняем.
    if (cityOf(req) && (await siteApi(`/leads/crm/${id}`)).city !== cityOf(req)) return res.status(404).json({ message: "Заявка не найдена" });
    const lead = await siteApi(`/leads/crm/${id}`, {
      method: "PUT",
      body: {
        ...(status && { status }),
        ...(rejectReason !== undefined && { rejectReason: rejectReason?.trim().slice(0, 1000) || null }),
        ...(adminComment !== undefined && { adminComment: adminComment.slice(0, 1000) }),
      },
    });
    res.json({ status: lead.status, rejectReason: lead.rejectReason ?? null, adminComment: lead.adminComment });
  } catch (error) {
    fail(res, error);
  }
}));

module.exports = router;
