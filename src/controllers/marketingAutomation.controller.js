const mongoose = require("mongoose");
const MarketingAutomation = require("../models/MarketingAutomation");

const validateAutomation = (body) => {
  const startsAt = new Date(body.startsAt);
  const endsAt = new Date(body.endsAt);
  if (!String(body.name || "").trim()) return "Campaign name is required";
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    return "End date must be after start date";
  }
  const categoryIds = Array.isArray(body.categoryIds) ? body.categoryIds : [];
  const productIds = Array.isArray(body.productIds) ? body.productIds : [];
  if (
    categoryIds.some((id) => !mongoose.isValidObjectId(id)) ||
    productIds.some((id) => !mongoose.isValidObjectId(id))
  ) {
    return "One or more selected category or product IDs are invalid";
  }
  return {
    name: String(body.name).trim(),
    triggerType: body.triggerType,
    targetAudience: body.targetAudience || "all",
    categoryIds,
    productIds,
    offerType: body.offerType || "Promo",
    discountType: body.discountType || "percentage",
    discountValue: Number(body.discountValue || 0),
    couponCode: String(body.couponCode || "").trim().toUpperCase(),
    drawerPosition: body.drawerPosition || "right",
    startsAt,
    endsAt,
    stockLimit: body.stockLimit === "" || body.stockLimit == null ? null : Number(body.stockLimit),
    minimumMargin: body.minimumMargin === "" || body.minimumMargin == null ? null : Number(body.minimumMargin),
    optInRequired: body.optInRequired === true,
    isActive: body.isActive === true,
  };
};

const listAdminAutomations = async (_req, res) => {
  const campaigns = await MarketingAutomation.find().sort({ createdAt: -1 }).lean();
  res.json({ success: true, campaigns });
};

const createAutomation = async (req, res) => {
  const input = validateAutomation(req.body);
  if (typeof input === "string") return res.status(400).json({ success: false, message: input });
  const campaign = await MarketingAutomation.create({ ...input, createdBy: req.user._id });
  res.status(201).json({ success: true, campaign });
};

const updateAutomation = async (req, res) => {
  const input = validateAutomation(req.body);
  if (typeof input === "string") return res.status(400).json({ success: false, message: input });
  const campaign = await MarketingAutomation.findByIdAndUpdate(req.params.id, input, {
    new: true,
    runValidators: true,
  });
  if (!campaign) return res.status(404).json({ success: false, message: "Campaign not found" });
  res.json({ success: true, campaign });
};

const deleteAutomation = async (req, res) => {
  const campaign = await MarketingAutomation.findByIdAndDelete(req.params.id);
  if (!campaign) return res.status(404).json({ success: false, message: "Campaign not found" });
  res.json({ success: true, message: "Campaign deleted" });
};

const resolveStorefrontAutomations = async (req, res) => {
  const now = new Date();
  const triggerType = String(req.query.triggerType || "");
  const campaigns = await MarketingAutomation.find({
    isActive: true,
    triggerType,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  })
    .sort({ updatedAt: -1 })
    .lean();
  res.json({ success: true, campaigns });
};

module.exports = {
  createAutomation,
  deleteAutomation,
  listAdminAutomations,
  resolveStorefrontAutomations,
  updateAutomation,
  validateAutomation,
};
