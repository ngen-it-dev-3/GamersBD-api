const mongoose = require("mongoose");
const Coupon = require("../models/Coupon");
const Product = require("../models/Product");
const { resolveProductSelection } = require("../services/productInventory");

const availableCouponFilter = (code, now = new Date()) => ({
  code: String(code || "").trim().toUpperCase(),
  isActive: true,
  startsAt: { $lte: now },
  expiresAt: { $gt: now },
  $or: [
    { usageLimit: null },
    { $expr: { $lt: ["$usedCount", "$usageLimit"] } },
  ],
});

const calculateCouponDiscount = (coupon, subtotal) => {
  if (!coupon || !Number.isFinite(subtotal) || subtotal < coupon.minOrderAmount) {
    return null;
  }

  const rawDiscount =
    coupon.type === "percentage"
      ? (subtotal * coupon.value) / 100
      : coupon.value;
  const cappedDiscount =
    coupon.maxDiscount == null
      ? rawDiscount
      : Math.min(rawDiscount, coupon.maxDiscount);
  return Math.round(Math.min(cappedDiscount, subtotal) * 100) / 100;
};

const validateCoupon = async (req, res) => {
  try {
    const code = typeof req.body.code === "string" ? req.body.code.trim() : "";
    const items = req.body.items;
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(code) || !Array.isArray(items) || !items.length) {
      return res.status(400).json({
        success: false,
        message: "A valid coupon code and cart items are required",
      });
    }

    const requestedItems = new Map();
    for (const item of items) {
      if (
        !mongoose.isValidObjectId(item?.product) ||
        !Number.isInteger(Number(item?.quantity)) ||
        Number(item.quantity) < 1
      ) {
        return res.status(400).json({
          success: false,
          message: "Cart contains an invalid product or quantity",
        });
      }
      const id = item.product.toString();
      const variantId = item.variantId ? String(item.variantId) : "";
      const key = `${id}:${variantId}`;
      const existing = requestedItems.get(key);
      requestedItems.set(key, {
        productId: id,
        variantId,
        quantity: (existing?.quantity || 0) + Number(item.quantity),
      });
    }

    const products = await Product.find({
      _id: { $in: [...new Set([...requestedItems.values()].map((item) => item.productId))] },
      isActive: true,
    }).select("price discountPrice stock name variants");
    const productsById = new Map(products.map((product) => [product._id.toString(), product]));
    let subtotal = 0;
    for (const { productId, variantId, quantity } of requestedItems.values()) {
      const product = productsById.get(productId);
      if (!product) {
        return res.status(400).json({
          success: false,
          message: "One or more products are unavailable",
        });
      }
      let selection;
      try {
        selection = resolveProductSelection(product, variantId);
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: `${product.name}: ${error.message}`,
        });
      }
      if (quantity > selection.stock) {
        return res.status(409).json({
          success: false,
          message: `Insufficient stock for ${product.name}`,
        });
      }
      subtotal += selection.price * quantity;
    }

    const coupon = await Coupon.findOne(availableCouponFilter(code));
    if (!coupon) {
      return res.status(400).json({
        success: false,
        message: "Coupon is invalid, expired, disabled, or fully used",
      });
    }
    if (coupon.firstOrderOnly) {
      const Order = require("../models/Order");
      const userId = req.user?._id;
      if (!userId) {
        return res.status(400).json({
          success: false,
          message: "This coupon is available only for a customer's first order",
        });
      }
      const priorOrder = await Order.exists({ user: userId, orderStatus: { $ne: "cancelled" } });
      if (priorOrder) {
        return res.status(400).json({
          success: false,
          message: "This coupon is available only on your first order",
        });
      }
    }

    const discount = calculateCouponDiscount(coupon, subtotal);
    if (discount === null) {
      return res.status(400).json({
        success: false,
        message: `Minimum order amount for this coupon is ৳${coupon.minOrderAmount}`,
      });
    }

    const shippingCost = subtotal > 10000 ? 0 : 100;
    const tax = Math.round(subtotal * 0.1 * 100) / 100;
    return res.json({
      success: true,
      quote: {
        code: coupon.code,
        subtotal,
        shippingCost,
        tax,
        discount,
        total: subtotal + shippingCost + tax - discount,
      },
    });
  } catch (error) {
    console.error("Coupon validation error:", error);
    return res.status(500).json({
      success: false,
      message: "Could not validate coupon",
    });
  }
};

const validateCouponInput = (body) => {
  const code = String(body.code || "").trim().toUpperCase();
  const type = body.type;
  const value = Number(body.value);
  const minOrderAmount = Number(body.minOrderAmount ?? 0);
  const maxDiscount =
    body.maxDiscount === "" || body.maxDiscount == null
      ? null
      : Number(body.maxDiscount);
  const usageLimit =
    body.usageLimit === "" || body.usageLimit == null
      ? null
      : Number(body.usageLimit);
  const startsAt = body.startsAt ? new Date(body.startsAt) : new Date();
  const expiresAt = new Date(body.expiresAt);
  const title = String(body.title || "").trim();
  const zone = body.zone || "All";
  const firstOrderOnly =
    body.firstOrderOnly === true || body.firstOrderOnly === "true";

  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return "Coupon code must be 3-32 letters, numbers, underscores, or hyphens";
  if (!["fixed", "percentage"].includes(type)) return "Coupon type must be fixed or percentage";
  if (!Number.isFinite(value) || value <= 0 || (type === "percentage" && value > 100)) {
    return type === "percentage" ? "Percentage must be greater than 0 and at most 100" : "Fixed discount must be greater than 0";
  }
  if (!Number.isFinite(minOrderAmount) || minOrderAmount < 0) return "Minimum order amount cannot be negative";
  if (maxDiscount !== null && (!Number.isFinite(maxDiscount) || maxDiscount <= 0)) return "Maximum discount must be greater than 0";
  if (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit < 1)) return "Usage limit must be a positive whole number";
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(expiresAt.getTime()) || expiresAt <= startsAt) {
    return "Coupon expiry must be after its start date";
  }
  if (title.length > 160) return "Coupon title must be 160 characters or fewer";
  if (!["Sports", "Gym", "Kids", "Gaming", "All"].includes(zone)) return "Invalid coupon zone";

  return {
    code,
    type,
    value,
    minOrderAmount,
    maxDiscount,
    usageLimit,
    startsAt,
    expiresAt,
    title,
    zone,
    isCouponOfTheDay:
      body.isCouponOfTheDay === true || body.isCouponOfTheDay === "true",
    firstOrderOnly,
    audienceZone: body.audienceZone || zone,
    isActive: body.isActive !== false && body.isActive !== "false",
  };
};

const getCouponOfTheDay = async (_req, res) => {
  try {
    const now = new Date();
    const coupon = await Coupon.findOne({
      isActive: true,
      isCouponOfTheDay: true,
      startsAt: { $lte: now },
      expiresAt: { $gt: now },
      $or: [
        { usageLimit: null },
        { $expr: { $lt: ["$usedCount", "$usageLimit"] } },
      ],
    })
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({ success: true, coupon: coupon || null });
  } catch (error) {
    console.error("Coupon of the day error:", error);
    return res.status(500).json({ success: false, message: "Could not load coupon of the day" });
  }
};

const listCoupons = async (_req, res) => {
  try {
    const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
    return res.json({ success: true, coupons });
  } catch (error) {
    console.error("Coupon list error:", error);
    return res.status(500).json({ success: false, message: "Could not load coupons" });
  }
};

const createCoupon = async (req, res) => {
  try {
    const input = validateCouponInput(req.body);
    if (typeof input === "string") {
      return res.status(400).json({ success: false, message: input });
    }
    const coupon = await Coupon.create({ ...input, createdBy: req.user._id });
    return res.status(201).json({ success: true, coupon });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Coupon code already exists" });
    }
    console.error("Coupon creation error:", error);
    return res.status(500).json({ success: false, message: "Could not create coupon" });
  }
};

const updateCoupon = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid coupon ID" });
    }
    const input = validateCouponInput(req.body);
    if (typeof input === "string") {
      return res.status(400).json({ success: false, message: input });
    }
    const coupon = await Coupon.findByIdAndUpdate(
      req.params.id,
      { $set: input },
      { new: true, runValidators: true },
    );
    if (!coupon) {
      return res.status(404).json({ success: false, message: "Coupon not found" });
    }
    return res.json({ success: true, coupon });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Coupon code already exists" });
    }
    console.error("Coupon update error:", error);
    return res.status(500).json({ success: false, message: "Could not update coupon" });
  }
};

const toggleCoupon = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid coupon ID" });
    }
    if (typeof req.body.isActive !== "boolean") {
      return res.status(400).json({ success: false, message: "isActive must be a boolean" });
    }
    const coupon = await Coupon.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive: req.body.isActive } },
      { new: true, runValidators: true },
    );
    if (!coupon) {
      return res.status(404).json({ success: false, message: "Coupon not found" });
    }
    return res.json({ success: true, coupon });
  } catch (error) {
    console.error("Coupon toggle error:", error);
    return res.status(500).json({ success: false, message: "Could not change coupon status" });
  }
};

module.exports = {
  availableCouponFilter,
  calculateCouponDiscount,
  createCoupon,
  getCouponOfTheDay,
  listCoupons,
  toggleCoupon,
  updateCoupon,
  validateCoupon,
  validateCouponInput,
};
