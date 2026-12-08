const express = require("express");
const { bkashCallback } = require("../controllers/bkash.controller");

const router = express.Router();

router.get("/callback", bkashCallback);

module.exports = router;
