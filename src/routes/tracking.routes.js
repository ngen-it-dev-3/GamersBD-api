const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const {
  deleteTrackingData,
  getCustomerJourney,
  getCustomerJourneyByUser,
  recordEvent,
  updateConsent,
} = require("../controllers/tracking.controller");

const router = express.Router();

router.post("/consent", updateConsent);
router.post("/events", recordEvent);
router.delete("/data/:browserId", deleteTrackingData);
router.get("/journey/:browserId", protect, authorizePermission("marketing:manage"), getCustomerJourney);
router.get("/journey/user/:userId", protect, authorizePermission("marketing:manage"), getCustomerJourneyByUser);

module.exports = router;
