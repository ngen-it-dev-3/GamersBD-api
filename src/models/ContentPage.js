const mongoose = require("mongoose");

const contentPageSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 80,
    },
    content: { type: String, default: "", maxlength: 100000 },
    status: {
      type: String,
      enum: ["draft", "published"],
      default: "draft",
    },
    metaTitle: { type: String, default: "", trim: true, maxlength: 120 },
    metaDescription: { type: String, default: "", trim: true, maxlength: 320 },
    isSystem: { type: Boolean, default: false },
    publishedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

contentPageSchema.index({ status: 1, slug: 1 });

module.exports = mongoose.model("ContentPage", contentPageSchema);
