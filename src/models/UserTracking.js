const mongoose = require("mongoose");

const trackingEventSchema = new mongoose.Schema(
  {
    eventType: {
      type: String,
      enum: ["product_view", "category_visit", "compare", "wishlist", "cart_add", "search"],
      required: true,
    },
    store: {
      type: String,
      enum: ["general", "gaming", "sports", "fitness"],
      required: true,
    },
    productId: { type: String, maxlength: 64 },
    categorySlug: { type: String, maxlength: 80 },
    occurredAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const userTrackingSchema = new mongoose.Schema(
  {
    browserId: {
      type: String,
      required: true,
      unique: true,
      match: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    },
    consentedAt: { type: Date, required: true },
    events: { type: [trackingEventSchema], default: [] },
  },
  { timestamps: true },
);

userTrackingSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

module.exports = mongoose.model("UserTracking", userTrackingSchema);
