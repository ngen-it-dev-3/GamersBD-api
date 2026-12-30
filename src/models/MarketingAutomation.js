const mongoose = require("mongoose");

const marketingAutomationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    triggerType: {
      type: String,
      required: true,
      enum: [
        "first_visit",
        "repeat_visit",
        "returning_visitor",
        "wishlist",
        "abandoned_cart",
        "purchase",
        "inactive_customer",
        "weekly_event",
      ],
    },
    targetAudience: {
      type: String,
      enum: ["all", "guest", "logged_in", "customer", "adult"],
      default: "all",
    },
    categoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Category" }],
    productIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
    offerType: {
      type: String,
      enum: ["Promo", "Coupon", "Buy & get free", "Stock clearance", "Festival", "Flash deal", "Bundle"],
      default: "Promo",
    },
    discountType: {
      type: String,
      enum: ["percentage", "fixed", "bogo", "bundle"],
      default: "percentage",
    },
    discountValue: { type: Number, min: 0, default: 0 },
    couponCode: { type: String, trim: true, uppercase: true, default: "" },
    drawerPosition: {
      type: String,
      enum: ["left", "right", "bottom"],
      default: "right",
    },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    stockLimit: { type: Number, min: 0, default: null },
    minimumMargin: { type: Number, min: 0, max: 100, default: null },
    optInRequired: { type: Boolean, default: false },
    isActive: { type: Boolean, default: false, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

marketingAutomationSchema.index({ isActive: 1, triggerType: 1, startsAt: 1, endsAt: 1 });

module.exports = mongoose.model("MarketingAutomation", marketingAutomationSchema);
