const mongoose = require("mongoose");

const aboutSectionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, maxlength: 48 },
    layout: {
      type: String,
      enum: ["hero", "split", "center", "cta"],
      required: true,
    },
    enabled: { type: Boolean, default: true },
    order: { type: Number, min: 0, max: 1000, default: 0 },
    eyebrow: { type: String, trim: true, maxlength: 80, default: "" },
    title: { type: String, trim: true, required: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 2000, default: "" },
    image: { type: String, trim: true, maxlength: 2048, default: "" },
    imageAlt: { type: String, trim: true, maxlength: 200, default: "" },
    buttonText: { type: String, trim: true, maxlength: 80, default: "" },
    buttonUrl: { type: String, trim: true, maxlength: 2048, default: "" },
  },
  { _id: false },
);

const aboutPageSchema = new mongoose.Schema(
  {
    key: { type: String, default: "about-us", unique: true, immutable: true },
    title: { type: String, trim: true, required: true, maxlength: 120 },
    status: {
      type: String,
      enum: ["draft", "published"],
      default: "published",
    },
    sections: {
      type: [aboutSectionSchema],
      default: [],
      validate: {
        validator: (sections) => sections.length <= 20,
        message: "About Us can have no more than 20 sections",
      },
    },
    metaTitle: { type: String, trim: true, maxlength: 120, default: "" },
    metaDescription: { type: String, trim: true, maxlength: 320, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

module.exports = mongoose.model("AboutPage", aboutPageSchema);
