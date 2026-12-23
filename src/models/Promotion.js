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
    products: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
      validate: {
        validator: (products) => Array.isArray(products) && products.length > 0,
        message: "A promotion must include at least one product",
      },
    },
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
