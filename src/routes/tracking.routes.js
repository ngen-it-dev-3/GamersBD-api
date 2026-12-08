const express = require("express");
const {
  deleteTrackingData,
  recordEvent,
  updateConsent,
} = require("../controllers/tracking.controller");

const router = express.Router();

router.post("/consent", updateConsent);
router.post("/events", recordEvent);
router.delete("/data/:browserId", deleteTrackingData);

module.exports = router;
