const {
  getPromotionalPreferences,
  removePushSubscription,
  savePushSubscription,
  setPromotionalPreference,
  unsubscribe,
} = require("../services/notification.service");

const getNotificationPreferences = async (req, res) => {
  try {
    const preferences = await getPromotionalPreferences({
      userId: req.user._id,
      email: req.user.email,
    });
    return res.json({ success: true, data: preferences });
  } catch (error) {
    console.error("Notification preference retrieval failed:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load notification preferences",
    });
  }
};

const unsubscribeAction = async (req, res) => {
  try {
    const token = req.method === "GET" ? req.query.token : req.body.token;
    const unsubscribed = await unsubscribe(token);
    if (!unsubscribed) {
      return req.method === "GET"
        ? res.status(400).type("html").send("<h1>Invalid unsubscribe link</h1>")
        : res.status(400).json({ success: false, message: "Invalid unsubscribe link" });
    }

    if (req.method === "GET") {
      return res
        .status(200)
        .type("html")
        .send(
          "<main><h1>You are unsubscribed</h1><p>You will no longer receive promotional notifications on this channel.</p></main>",
        );
    }
    return res.json({ success: true, unsubscribed: true });
  } catch (error) {
    console.error("Notification unsubscribe failed:", error);
    return res.status(500).json({
      success: false,
      message: "Could not update notification preferences",
    });
  }
};

const addPushSubscription = async (req, res) => {
  try {
    const subscription = await savePushSubscription(
      req.user._id,
      req.body.subscription,
    );
    return res.status(201).json({
      success: true,
      data: { id: subscription._id },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This push subscription belongs to another account",
      });
    }
    if (error.message === "Push subscription belongs to another account") {
      return res.status(409).json({ success: false, message: error.message });
    }
    if (
      typeof error.message === "string" &&
      /subscription|required|endpoint|public HTTPS/i.test(error.message)
    ) {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Push subscription could not be saved:", error);
    return res.status(500).json({
      success: false,
      message: "Could not save push subscription",
    });
  }
};

const deletePushSubscription = async (req, res) => {
  try {
    if (typeof req.body.endpoint !== "string") {
      return res.status(400).json({
        success: false,
        message: "Push subscription endpoint is required",
      });
    }
    await removePushSubscription(req.user._id, req.body.endpoint);
    return res.json({ success: true, deleted: true });
  } catch (error) {
    console.error("Push subscription could not be deleted:", error);
    return res.status(500).json({
      success: false,
      message: "Could not delete push subscription",
    });
  }
};

const updatePromotionalPreference = async (req, res) => {
  try {
    const result = await setPromotionalPreference({
      userId: req.user._id,
      email: req.user.email,
      channel: req.body.channel,
      enabled: req.body.enabled,
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    if (
      typeof error.message === "string" &&
      /required|boolean|channel/i.test(error.message)
    ) {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Notification preference update failed:", error);
    return res.status(500).json({
      success: false,
      message: "Could not update notification preferences",
    });
  }
};

module.exports = {
  addPushSubscription,
  deletePushSubscription,
  getNotificationPreferences,
  unsubscribeAction,
  updatePromotionalPreference,
};
