const mongoose = require("mongoose");

const variantPricingSnapshotSchema = new mongoose.Schema(
  {
    variantId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    discountPrice: {
      type: Number,
      default: null,
    },
  },
  { _id: false },
);

const productPricingSnapshotSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    discountPrice: {
      type: Number,
      default: null,
    },
    isOnSale: {
      type: Boolean,
      default: false,
    },
    variants: {
      type: [variantPricingSnapshotSchema],
      default: [],
    },
  },
  { _id: false },
);

const promotionSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 120,
    },
    summary: {
      type: String,
      trim: true,
      maxlength: 220,
      default: "",
    },
    description: {
      type: String,
      trim: true,
      maxlength: 3000,
      default: "",
    },
    bannerImage: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },
    template: {
      type: String,
      enum: ["classic", "hero", "countdown", "minimal"],
      default: "classic",
      index: true,
    },
    zone: {
      type: String,
      enum: ["Sports", "Gym", "Kids", "Gaming", "All"],
      default: "All",
      index: true,
    },
    offerType: {
      type: String,
      enum: ["Promo", "Coupon", "Buy & get free", "Stock clearance", "Festival", "Flash deal", "Bundle"],
      default: "Promo",
      index: true,
    },
    discountType: {
      type: String,
      enum: ["percentage", "fixed", "bogo", "bundle"],
      required: true,
    },
    discountValue: {
      type: Number,
      required: true,
      min: 0.01,
    },
    bigBadge: {
      type: String,
      trim: true,
      maxlength: 40,
      default: "",
    },
    couponCode: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 32,
      default: "",
    },
    startsAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    endsAt: {
      type: Date,
      default: null,
      index: true,
    },
    stockLeft: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    featured: {
      type: Boolean,
      default: false,
      index: true,
    },
    isCouponOfTheDay: {
      type: Boolean,
      default: false,
      index: true,
    },
    isFlashDeal: {
      type: Boolean,
      default: false,
      index: true,
    },
    categories: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Category" }],
      default: [],
    },
    products: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
      default: [],
    },
    productDiscounts: [
      {
        productId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
          required: true,
        },
        discountType: {
          type: String,
          enum: ["percentage", "fixed"],
          required: true,
        },
        discountValue: {
          type: Number,
          required: true,
          min: 0.01,
        },
        _id: false,
      },
    ],
    pricingSnapshots: {
      type: [productPricingSnapshotSchema],
      default: [],
    },
    isActive: {
      type: Boolean,
      default: false,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
);

promotionSchema.index({ isActive: 1, updatedAt: -1 });

module.exports = mongoose.model("Promotion", promotionSchema);
