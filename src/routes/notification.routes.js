const express = require("express");
const {
  addPushSubscription,
  deletePushSubscription,
  getNotificationPreferences,
  unsubscribeAction,
  updatePromotionalPreference,
} = require("../controllers/notification.controller");
const { protect } = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/unsubscribe", unsubscribeAction);
router.post("/unsubscribe", unsubscribeAction);
router.post("/push-subscriptions", protect, addPushSubscription);
router.delete("/push-subscriptions", protect, deletePushSubscription);
router.get("/preferences", protect, getNotificationPreferences);
router.put("/preferences", protect, updatePromotionalPreference);

module.exports = router;
