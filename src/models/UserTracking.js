const mongoose = require("mongoose");

const trackingEventSchema = new mongoose.Schema(
  {
    eventType: {
      type: String,
      enum: [
        "product_view",
        "category_visit",
        "compare",
        "wishlist",
        "cart_add",
        "search",
        "page_view",
        "module_click",
        "filter",
        "drawer_dismiss",
        "drawer_save",
        "coupon_copy",
        "coupon_apply",
        "checkout_dropoff",
        "ai_chat",
      ],
      required: true,
    },
    store: {
      type: String,
      enum: ["general", "gaming", "sports", "fitness"],
      required: true,
    },
    productId: { type: String, maxlength: 64 },
    categorySlug: { type: String, maxlength: 80 },
    pathname: { type: String, maxlength: 500 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    occurredAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const clientDetailsSchema = new mongoose.Schema(
  {
    browserName: { type: String, maxlength: 40 },
    ipAddress: { type: String, maxlength: 45 },
    location: {
      countryName: { type: String, maxlength: 100 },
      countryCode: { type: String, maxlength: 2 },
    },
    timeZone: { type: String, maxlength: 64 },
    lastSeenAt: { type: Date },
  },
  { _id: false },
);

const userTrackingSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    browserId: {
      type: String,
      required: true,
      unique: true,
      match: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    },
    consentedAt: { type: Date, required: true },
    consentVersion: { type: Number, default: 1 },
    clientDetails: { type: clientDetailsSchema, default: undefined },
    events: { type: [trackingEventSchema], default: [] },
  },
  { timestamps: true },
);

userTrackingSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

module.exports = mongoose.model("UserTracking", userTrackingSchema);
