const mongoose = require("mongoose");
const Product = require("../models/Product");
const Promotion = require("../models/Promotion");
const { clearProductCaches } = require("./product.controller");

const roundPrice = (value) => Math.round(value * 100) / 100;

const calculatePromotionPrice = (price, discountType, discountValue) => {
  const basePrice = Number(price);
  const value = Number(discountValue);
  if (!Number.isFinite(basePrice) || basePrice <= 0 || !Number.isFinite(value) || value <= 0) {
    return null;
  }

  const discountedPrice = discountType === "percentage"
    ? basePrice * (1 - value / 100)
    : basePrice - value;
  const result = roundPrice(discountedPrice);
  return result > 0 && result < basePrice ? result : null;
};

const slugify = (value) =>
  String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);

const isValidBannerImage = (value) =>
  !value ||
  (typeof value === "string" &&
    value.length <= 1000 &&
    (/^\/upload\/[a-zA-Z0-9._-]+$/.test(value) ||
      /^https?:\/\/[^\s]+$/i.test(value)));

const validatePromotionInput = (body = {}) => {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const slug = slugify(body.slug || title);
  const summary = typeof body.summary === "string" ? body.summary.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const bannerImage =
    typeof body.bannerImage === "string" ? body.bannerImage.trim() : "";
  const discountType = body.discountType;
  const discountValue = Number(body.discountValue);
  const productIds = body.products;

  if (!title || title.length > 100) return "Title is required and must be 100 characters or fewer";
  if (!slug) return "Enter a title that can be used to create a promotion URL";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return "Promotion URL may contain lowercase letters, numbers, and hyphens";
  if (summary.length > 220) return "Summary must be 220 characters or fewer";
  if (description.length > 3000) return "Description must be 3000 characters or fewer";
  if (!isValidBannerImage(bannerImage)) return "Banner image must be an uploaded image path or an HTTP(S) URL";
  if (!["percentage", "fixed"].includes(discountType)) return "Discount type must be percentage or fixed amount";
  if (!Number.isFinite(discountValue) || discountValue <= 0) return "Discount value must be greater than zero";
  if (discountType === "percentage" && discountValue >= 100) return "Percentage discount must be less than 100";
  if (!Array.isArray(productIds) || productIds.length < 1 || productIds.length > 100) {
    return "Select between 1 and 100 products";
  }
  if (productIds.some((id) => !mongoose.isValidObjectId(id))) return "One or more selected product IDs are invalid";
  const uniqueIds = [...new Set(productIds.map(String))];
  if (uniqueIds.length !== productIds.length) return "A product can only be selected once";

  return {
    title,
    slug,
    summary,
    description,
    bannerImage,
    discountType,
    discountValue,
    products: uniqueIds,
  };
};

const capturePricing = (product) => ({
  productId: product._id,
  discountPrice: product.discountPrice ?? null,
  isOnSale: product.isOnSale === true,
  variants: (product.variants || []).map((variant) => ({
    variantId: variant._id,
    discountPrice: variant.discountPrice ?? null,
  })),
});

const setOptionalDiscount = (document, value) => {
  if (value == null) {
    document.discountPrice = undefined;
    document.set("discountPrice", undefined);
  } else {
    document.discountPrice = value;
  }
};

const applyPromotionToProducts = async (promotion, products) => {
  const snapshots = [];
  const applied = [];

  try {
    for (const product of products) {
      if (product.activePromotion && String(product.activePromotion) !== String(promotion._id)) {
        throw new Error(`${product.name} is already assigned to an active promotion`);
      }

      const snapshot = capturePricing(product);
      const productPrice = calculatePromotionPrice(
        product.price,
        promotion.discountType,
        promotion.discountValue,
      );
      if (productPrice == null) {
        const error = new Error(`The discount is too large for ${product.name}`);
        error.statusCode = 400;
        throw error;
      }

      const claim = await Product.updateOne(
        { _id: product._id, activePromotion: null },
        { $set: { activePromotion: promotion._id } },
      );
      if (claim.matchedCount !== 1) {
        const error = new Error(`${product.name} was assigned to another active promotion`);
        error.statusCode = 409;
        throw error;
      }

      snapshots.push(snapshot);
      applied.push(product);
      product.discountPrice = productPrice;
      product.isOnSale = true;
      product.activePromotion = promotion._id;
      for (const variant of product.variants || []) {
        const variantPrice = calculatePromotionPrice(
          variant.price ?? product.price,
          promotion.discountType,
          promotion.discountValue,
        );
        if (variantPrice == null) {
          const error = new Error(
            `The discount is too large for ${product.name} (${variant.label || "variant"})`,
          );
          error.statusCode = 400;
          throw error;
        }
        variant.discountPrice = variantPrice;
      }
      await product.save();
    }
    return snapshots;
  } catch (error) {
    for (const product of applied.reverse()) {
      const snapshot = snapshots.find(
        (item) => String(item.productId) === String(product._id),
      );
      if (snapshot) restoreProductPricing(product, snapshot, promotion._id);
      await product.save();
    }
    throw error;
  }
};

const restoreProductPricing = (product, snapshot, promotionId) => {
  if (String(product.activePromotion || "") !== String(promotionId)) return false;

  setOptionalDiscount(product, snapshot.discountPrice);
  product.isOnSale = snapshot.isOnSale;
  product.activePromotion = null;
  const variantsById = new Map(
    (snapshot.variants || []).map((variant) => [
      String(variant.variantId),
      variant.discountPrice,
    ]),
  );
  for (const variant of product.variants || []) {
    if (variantsById.has(String(variant._id))) {
      setOptionalDiscount(variant, variantsById.get(String(variant._id)));
    }
  }
  return true;
};

const restorePromotionProducts = async (promotion) => {
  const restored = [];
  try {
    for (const snapshot of promotion.pricingSnapshots || []) {
      const product = await Product.findById(snapshot.productId);
      if (!product || !restoreProductPricing(product, snapshot, promotion._id)) continue;
      await product.save();
      restored.push(product);
    }
  } catch (error) {
    for (const product of restored) {
      const productPrice = calculatePromotionPrice(
        product.price,
        promotion.discountType,
        promotion.discountValue,
      );
      if (productPrice == null) continue;
      product.discountPrice = productPrice;
      product.isOnSale = true;
      product.activePromotion = promotion._id;
      for (const variant of product.variants || []) {
        const variantPrice = calculatePromotionPrice(
          variant.price ?? product.price,
          promotion.discountType,
          promotion.discountValue,
        );
        if (variantPrice != null) variant.discountPrice = variantPrice;
      }
      await product.save();
    }
    throw error;
  }
};

const listPublicPromotions = async (_req, res) => {
  try {
    const promotions = await Promotion.find({ isActive: true })
      .populate({
        path: "products",
        match: { isActive: true },
        select: "name slug price discountPrice mainImage images stock category",
        populate: { path: "category", select: "name slug" },
      })
      .select("-pricingSnapshots -createdBy -__v")
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({
      success: true,
      promotions: promotions.map((promotion) => ({
        ...promotion,
        products: (promotion.products || []).filter(Boolean),
      })),
    });
  } catch (error) {
    console.error("Public promotions list error:", error);
    return res.status(500).json({ success: false, message: "Could not load promotions" });
  }
};

const getPublicPromotion = async (req, res) => {
  try {
    const promotion = await Promotion.findOne({
      slug: req.params.slug,
      isActive: true,
    })
      .populate({
        path: "products",
        match: { isActive: true },
        select: "name slug price discountPrice mainImage images stock category",
        populate: { path: "category", select: "name slug" },
      })
      .select("-pricingSnapshots -createdBy -__v")
      .lean();
    if (!promotion) {
      return res.status(404).json({ success: false, message: "Promotion not found" });
    }
    return res.json({
      success: true,
      promotion: {
        ...promotion,
        products: (promotion.products || []).filter(Boolean),
      },
    });
  } catch (error) {
    console.error("Public promotion details error:", error);
    return res.status(500).json({ success: false, message: "Could not load promotion" });
  }
};

const listAdminPromotions = async (_req, res) => {
  try {
    const promotions = await Promotion.find()
      .populate("products", "name price discountPrice mainImage stock")
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({ success: true, promotions });
  } catch (error) {
    console.error("Admin promotions list error:", error);
    return res.status(500).json({ success: false, message: "Could not load promotions" });
  }
};

const createPromotion = async (req, res) => {
  try {
    const input = validatePromotionInput(req.body);
    if (typeof input === "string") {
      return res.status(400).json({ success: false, message: input });
    }
    const products = await Product.find({
      _id: { $in: input.products },
      isActive: true,
    });
    if (products.length !== input.products.length) {
      return res.status(400).json({
        success: false,
        message: "One or more selected products are unavailable",
      });
    }
    const promotion = await Promotion.create({
      ...input,
      createdBy: req.user._id,
    });
    return res.status(201).json({
      success: true,
      message: "Promotion created as a draft. Activate it to apply the discount.",
      promotion,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Promotion URL is already in use" });
    }
    console.error("Promotion creation error:", error);
    return res.status(500).json({ success: false, message: "Could not create promotion" });
  }
};

const updatePromotion = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid promotion ID" });
    }
    const input = validatePromotionInput(req.body);
    if (typeof input === "string") {
      return res.status(400).json({ success: false, message: input });
    }
    const promotion = await Promotion.findById(req.params.id);
    if (!promotion) {
      return res.status(404).json({ success: false, message: "Promotion not found" });
    }
    if (promotion.isActive) {
      return res.status(409).json({
        success: false,
        message: "Deactivate this promotion before editing its products or discount",
      });
    }
    const products = await Product.find({
      _id: { $in: input.products },
      isActive: true,
    }).select("_id");
    if (products.length !== input.products.length) {
      return res.status(400).json({
        success: false,
        message: "One or more selected products are unavailable",
      });
    }
    Object.assign(promotion, input);
    promotion.pricingSnapshots = [];
    await promotion.save();
    return res.json({ success: true, promotion });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Promotion URL is already in use" });
    }
    console.error("Promotion update error:", error);
    return res.status(500).json({ success: false, message: "Could not update promotion" });
  }
};

const setPromotionActive = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid promotion ID" });
    }
    if (typeof req.body.isActive !== "boolean") {
      return res.status(400).json({ success: false, message: "isActive must be a boolean" });
    }
    const promotion = await Promotion.findById(req.params.id);
    if (!promotion) {
      return res.status(404).json({ success: false, message: "Promotion not found" });
    }
    if (promotion.isActive === req.body.isActive) {
      return res.json({ success: true, promotion });
    }

    if (req.body.isActive) {
      const products = await Product.find({
        _id: { $in: promotion.products },
        isActive: true,
      });
      if (products.length !== promotion.products.length) {
        return res.status(409).json({
          success: false,
          message: "A selected product is no longer available. Edit the draft and select active products.",
        });
      }
      if (products.some((product) => product.activePromotion)) {
        return res.status(409).json({
          success: false,
          message: "A selected product already belongs to another active promotion",
        });
      }
      const snapshots = await applyPromotionToProducts(promotion, products);
      promotion.pricingSnapshots = snapshots;
      promotion.isActive = true;
      try {
        await promotion.save();
      } catch (error) {
        await restorePromotionProducts({ ...promotion.toObject(), pricingSnapshots: snapshots });
        throw error;
      }
    } else {
      const snapshots = promotion.pricingSnapshots;
      await restorePromotionProducts(promotion);
      promotion.pricingSnapshots = [];
      promotion.isActive = false;
      try {
        await promotion.save();
      } catch (error) {
        const products = await Product.find({ _id: { $in: promotion.products } });
        await applyPromotionToProducts(promotion, products);
        promotion.pricingSnapshots = snapshots;
        promotion.isActive = true;
        throw error;
      }
    }

    clearProductCaches();
    const updated = await Promotion.findById(promotion._id)
      .populate("products", "name price discountPrice mainImage stock")
      .lean();
    return res.json({ success: true, promotion: updated });
  } catch (error) {
    console.error("Promotion activation error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Could not change promotion status",
    });
  }
};

const deletePromotion = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid promotion ID" });
    }
    const promotion = await Promotion.findById(req.params.id);
    if (!promotion) {
      return res.status(404).json({ success: false, message: "Promotion not found" });
    }
    if (promotion.isActive) {
      return res.status(409).json({
        success: false,
        message: "Deactivate this promotion before deleting it",
      });
    }
    await promotion.deleteOne();
    return res.json({ success: true, message: "Promotion deleted" });
  } catch (error) {
    console.error("Promotion deletion error:", error);
    return res.status(500).json({ success: false, message: "Could not delete promotion" });
  }
};

module.exports = {
  calculatePromotionPrice,
  createPromotion,
  deletePromotion,
  getPublicPromotion,
  isValidBannerImage,
  listAdminPromotions,
  listPublicPromotions,
  restoreProductPricing,
  setOptionalDiscount,
  setPromotionActive,
  slugify,
  updatePromotion,
  validatePromotionInput,
};
