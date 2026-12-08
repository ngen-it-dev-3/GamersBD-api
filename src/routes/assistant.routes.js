const express = require("express");
const rateLimit = require("express-rate-limit");
const { chat } = require("../controllers/assistant.controller");

const router = express.Router();
const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many assistant requests. Please try again later.",
  },
});

router.post("/chat", chatLimiter, chat);

module.exports = router;
