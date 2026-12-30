const mongoose = require("mongoose");

const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      minlength: 3,
      maxlength: 32,
      match: /^[A-Z0-9_-]+$/,
    },
    type: {
      type: String,
      enum: ["fixed", "percentage"],
      required: true,
    },
    value: {
      type: Number,
      required: true,
      min: 0.01,
    },
    minOrderAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxDiscount: {
      type: Number,
      default: null,
      min: 0.01,
    },
    startsAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 160,
      default: "",
    },
    zone: {
      type: String,
      enum: ["Sports", "Gym", "Kids", "Gaming", "All"],
      default: "All",
      index: true,
    },
    isCouponOfTheDay: {
      type: Boolean,
      default: false,
      index: true,
    },
    firstOrderOnly: {
      type: Boolean,
      default: false,
    },
    audienceZone: {
      type: String,
      enum: ["Sports", "Gym", "Kids", "Gaming", "All"],
      default: "All",
    },
    usageLimit: {
      type: Number,
      default: null,
      min: 1,
    },
    usedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
);

couponSchema.index({ isActive: 1, startsAt: 1, expiresAt: 1 });

module.exports = mongoose.model("Coupon", couponSchema);
