const { Router } = require("express");
const { wrap } = require("../middleware/auth");
const { homeFor } = require("../services/home");

// Главная: в ответе только блоки, на которые у сотрудника есть права.
const router = Router();
router.get("/", wrap(async (req, res) => res.json(await homeFor(req.currentUser))));

module.exports = router;
