// controllers/product.controller.js
const Product = require("../models/Product");
const Category = require("../models/Category");
const Promotion = require("../models/Promotion");
const { recordProductAudit } = require("../services/auditLog.service");
const NodeCache = require("node-cache");

// Initialize cache with 5 minutes TTL
const productCache = new NodeCache({
  stdTTL: 300,
  checkperiod: 60,
  useClones: false,
});

const ALLOWED_SORT_FIELDS = new Set([
  "createdAt",
  "price",
  "name",
  "rating",
  "views",
  "soldCount",
  "offerPriority",
]);

const VALID_OFFER_TYPES = new Set([
  "hot-deal",
  "best-deal",
  "special-offer",
  "flash-sale",
  "featured",
]);

const getCacheKey = (prefix, params = {}) => {
  const sortedEntries = Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .sort(([a], [b]) => a.localeCompare(b));
  return `${prefix}_${JSON.stringify(Object.fromEntries(sortedEntries))}`;
};

const clearProductCaches = () => {
  productCache.flushAll();
};

const toPositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const toNonNegativeInt = (value, fallback) => {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const getSortObject = (sortBy, sortOrder, defaultField = "createdAt", defaultOrder = "desc") => {
  const field = ALLOWED_SORT_FIELDS.has(String(sortBy)) ? String(sortBy) : defaultField;
  const direction = sortOrder === "asc" || sortOrder === "desc" ? sortOrder : defaultOrder;
  return { [field]: direction === "asc" ? 1 : -1 };
};

const buildPriceFilter = (minPrice, maxPrice) => {
  const minVal = minPrice !== undefined && minPrice !== "" ? Number(minPrice) : null;
  const maxVal = maxPrice !== undefined && maxPrice !== "" ? Number(maxPrice) : null;

  const hasValidMin = minVal !== null && Number.isFinite(minVal);
  const hasValidMax = maxVal !== null && Number.isFinite(maxVal);

  if (!hasValidMin && !hasValidMax) return null;

  const priceQuery = {};
  if (hasValidMin) priceQuery.$gte = minVal;
  if (hasValidMax) priceQuery.$lte = maxVal;
  return priceQuery;
};

const escapeRegex = (str = "") => String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isValidImageSource = (image) => {
  if (typeof image !== "string") return false;
  const source = image.trim();
  return source.startsWith("http://") || source.startsWith("https://") || source.startsWith("/");
};

const normalizeProductVariants = (variants, basePrice) => {
  if (!Array.isArray(variants) || variants.length > 50) {
    return { error: "Product variants must be an array with no more than 50 entries." };
  }

  const skus = new Set();
  const normalized = [];
  for (const [index, variant] of variants.entries()) {
    if (!variant || typeof variant !== "object" || Array.isArray(variant)) {
      return { error: `Variant ${index + 1} must be an object.` };
    }

    const label = typeof variant.label === "string" ? variant.label.trim() : "";
    if (label.length > 100) return { error: `Variant ${index + 1} label is too long.` };
    const rawAttributes = Array.isArray(variant.attributes) ? variant.attributes : [];
    if (!label && rawAttributes.length === 0) {
      return { error: `Variant ${index + 1} needs a label or at least one option.` };
    }
    if (rawAttributes.length > 10) {
      return { error: `Variant ${index + 1} can have at most 10 options.` };
    }

    const attributeNames = new Set();
    const attributes = [];
    for (const attribute of rawAttributes) {
      const name = typeof attribute?.name === "string" ? attribute.name.trim() : "";
      const value = typeof attribute?.value === "string" ? attribute.value.trim() : "";
      if (!name || !value || name.length > 40 || value.length > 80) {
        return { error: `Variant ${index + 1} contains an invalid option.` };
      }
      const normalizedName = name.toLowerCase();
      if (attributeNames.has(normalizedName)) {
        return { error: `Variant ${index + 1} has duplicate option names.` };
      }
      attributeNames.add(normalizedName);
      attributes.push({ name, value });
    }

    const sku = typeof variant.sku === "string" ? variant.sku.trim().toUpperCase() : "";
    if (sku.length > 80 || (sku && skus.has(sku))) {
      return { error: "Variant SKUs must be unique and no longer than 80 characters." };
    }
    if (sku) skus.add(sku);

    const price = variant.price === "" || variant.price == null
      ? undefined
      : Number(variant.price);
    const discountPrice = variant.discountPrice === "" || variant.discountPrice == null
      ? undefined
      : Number(variant.discountPrice);
    const stock = Number(variant.stock);
    const effectiveBasePrice = price ?? Number(basePrice);
    if (
      (price !== undefined && (!Number.isFinite(price) || price < 0)) ||
      (discountPrice !== undefined && (!Number.isFinite(discountPrice) || discountPrice < 0)) ||
      !Number.isInteger(stock) ||
      stock < 0
    ) {
      return { error: `Variant ${index + 1} has an invalid price or stock value.` };
    }
    if (
      discountPrice !== undefined &&
      discountPrice > 0 &&
      discountPrice >= effectiveBasePrice
    ) {
      return { error: `Variant ${index + 1} discount must be below its price.` };
    }

    const image = typeof variant.image === "string" ? variant.image.trim() : "";
    if (image && !isValidImageSource(image)) {
      return { error: `Variant ${index + 1} image URL is invalid.` };
    }

    normalized.push({
      ...(variant._id ? { _id: variant._id } : {}),
      label,
      sku,
      attributes,
      ...(price !== undefined ? { price } : {}),
      ...(discountPrice !== undefined ? { discountPrice } : {}),
      stock,
      image,
      isActive: variant.isActive !== false,
    });
  }
  return { variants: normalized };
};

// @desc    Create new product
// @route   POST /api/products
// @access  Private/Admin
const createProduct = async (req, res) => {
  try {
    const productData = { ...req.body };
    delete productData.activePromotion;
    if (productData.expiresAt === "") productData.expiresAt = null;

    if (!productData.category) {
      return res.status(400).json({
        success: false,
        message: "Category is required",
      });
    }

    const category = await Category.findById(productData.category).lean();
    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    if (!productData.brand) {
      return res.status(400).json({
        success: false,
        message: "Brand is required",
      });
    }

    if (productData.mainImage && !isValidImageSource(productData.mainImage)) {
      return res.status(400).json({
        success: false,
        message: "Invalid main image format",
      });
    }

    if (productData.images !== undefined) {
      if (
        !Array.isArray(productData.images) ||
        productData.images.some((img) => img && !isValidImageSource(img))
      ) {
        return res.status(400).json({
          success: false,
          message: "One or more gallery images have an invalid format",
        });
      }
    }

    if (productData.variants !== undefined) {
      const normalized = normalizeProductVariants(productData.variants, productData.price);
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      productData.variants = normalized.variants;
      if (productData.variants.length > 0) {
        productData.stock = productData.variants.reduce(
          (total, variant) => total + (variant.isActive ? variant.stock : 0),
          0,
        );
      }
    }

    const product = await Product.create(productData);

    await Category.findByIdAndUpdate(productData.category, {
      $inc: { productCount: 1 },
    }).catch((err) => console.error("Category count increment error:", err));

    clearProductCaches();

    try {
      await recordProductAudit({
        actor: req.user,
        action: "product.created",
        after: product.toObject(),
      });
    } catch (auditError) {
      console.error("Product created but audit logging failed:", auditError);
      return res.status(503).json({
        success: false,
        message: "Product was created, but its audit record could not be saved",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Product created successfully",
      data: product,
    });
  } catch (error) {
    console.error("Create product error:", error);

    if (error.code === 11000 && error.keyPattern?.sku) {
      return res.status(400).json({
        success: false,
        message: "Product with this SKU already exists",
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to create product",
    });
  }
};

const mongoose = require("mongoose");

const getProducts = async (req, res) => {
  try {
    const {
      page = 1,
      limit,
      sortBy = "createdAt",
      sortOrder = "desc",
      category,
      type,
      platform,
      genre,
      brand,
      minPrice,
      maxPrice,
      search,
      isFeatured,
      inStock,
      offerType,
    } = req.query;

    const parsedLimit =
      limit !== undefined && limit !== "" ? toNonNegativeInt(limit, 0) : 0;
    const parsedPage = parsedLimit > 0 ? toPositiveInt(page, 1) : 1;
    const sort = getSortObject(sortBy, sortOrder, "createdAt", "desc");

    const cacheKey = getCacheKey("products", {
      ...req.query,
      page: parsedPage,
      limit: parsedLimit,
      sortBy: Object.keys(sort)[0],
      sortOrder: Object.values(sort)[0] === 1 ? "asc" : "desc",
    });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      res.set("X-Cache", "HIT");
      res.set("Cache-Control", "public, max-age=300");
      return res.status(200).json({
        ...cachedData,
        cached: true,
      });
    }

    const filter = { isActive: true };

    if (category) {
      filter.category = mongoose.Types.ObjectId.isValid(category)
        ? new mongoose.Types.ObjectId(category)
        : category;
    }
    if (type) filter.type = type;
    if (platform) filter.platform = platform;
    if (genre) filter.genre = genre;
    if (brand) {
      filter.brand = mongoose.Types.ObjectId.isValid(brand)
        ? new mongoose.Types.ObjectId(brand)
        : brand;
    }
    if (isFeatured === "true") filter.isFeatured = true;
    if (inStock === "true") filter.stock = { $gt: 0 };
    if (offerType) filter.offerType = offerType;

    const priceFilter = buildPriceFilter(minPrice, maxPrice);
    if (priceFilter) {
      filter.price = priceFilter;
    }

    if (search && String(search).trim()) {
      const safeSearch = escapeRegex(String(search).trim());
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { sku: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const pipeline = [
      { $match: filter },
      { $sort: sort },
    ];

    if (parsedLimit > 0) {
      pipeline.push({ $skip: (parsedPage - 1) * parsedLimit });
      pipeline.push({ $limit: parsedLimit });
    }

    pipeline.push(
      {
        $project: {
          __v: 0,
          description: 0,
          specifications: 0,
        },
      },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "categoryDoc",
        },
      },
      {
        $unwind: {
          path: "$categoryDoc",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "brands",
          let: { brandId: "$brand" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: [{ $toString: "$_id" }, "$$brandId"],
                },
              },
            },
            { $project: { name: 1, logo: 1 } },
          ],
          as: "brandDoc",
        },
      },
      {
        $unwind: {
          path: "$brandDoc",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          category: {
            $cond: [
              { $ifNull: ["$categoryDoc._id", false] },
              {
                _id: "$categoryDoc._id",
                name: "$categoryDoc.name",
                slug: "$categoryDoc.slug",
              },
              "$category",
            ],
          },
          brand: {
            $cond: [
              { $ifNull: ["$brandDoc._id", false] },
              {
                _id: "$brandDoc._id",
                name: "$brandDoc.name",
                logo: "$brandDoc.logo",
              },
              "$brand",
            ],
          },
        },
      },
      {
        $project: {
          categoryDoc: 0,
          brandDoc: 0,
        },
      }
    );

    const [products, total, brands] = await Promise.all([
      Product.aggregate(pipeline, { allowDiskUse: true }).option({
        maxTimeMS: 5000,
      }),
      Product.countDocuments(filter),
      Product.distinct("brand", { isActive: true }),
    ]);

    const response = {
      success: true,
      count: products.length,
      total,
      page: parsedPage,
      pages: parsedLimit > 0 ? Math.max(1, Math.ceil(total / parsedLimit)) : 1,
      filters: { brands },
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=60");
    res.set("X-Cache", "MISS");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get products error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch products",
    });
  }
};

// @desc    Get single product by ID
// @route   GET /api/products/:id
// @access  Public
const getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    const cacheKey = getCacheKey("product", { id });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      res.set("X-Cache", "HIT");
      res.set("Cache-Control", "public, max-age=300");
      return res.status(200).json({
        success: true,
        data: cachedData,
        cached: true,
      });
    }

    const product = await Product.findById(id)
      .populate({
        path: "category",
        select: "name slug parent",
        populate: {
          path: "parent",
          select: "name slug parent",
          populate: {
            path: "parent",
            select: "name slug parent",
          },
        },
      })
      .lean()
      .maxTimeMS(3000);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    productCache.set(cacheKey, product);
    res.set("Cache-Control", "public, max-age=300");
    res.set("X-Cache", "MISS");

    return res.status(200).json({
      success: true,
      data: product,
    });
  } catch (error) {
    console.error("Error fetching product:", error);

    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID format",
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch product",
    });
  }
};

// @desc    Update product
// @route   PUT /api/products/:id
// @access  Private/Admin
const updateProduct = async (req, res) => {
  try {
    const updates = { ...req.body };
    if (updates.expiresAt === "") updates.expiresAt = null;

    delete updates._id;
    delete updates.views;
    delete updates.soldCount;
    delete updates.createdAt;
    delete updates.activePromotion;

    const existingProduct = await Product.findById(req.params.id).lean();
    if (!existingProduct) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    if (
      existingProduct.activePromotion &&
      ["price", "discountPrice", "isOnSale", "variants"].some((key) =>
        Object.prototype.hasOwnProperty.call(updates, key),
      )
    ) {
      return res.status(409).json({
        success: false,
        message: "Deactivate the active promotion before changing this product's pricing or variants",
      });
    }

    if (updates.variants !== undefined) {
      const normalized = normalizeProductVariants(
        updates.variants,
        updates.price ?? existingProduct.price,
      );
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      updates.variants = normalized.variants;
      if (updates.variants.length > 0) {
        updates.stock = updates.variants.reduce(
          (total, variant) => total + (variant.isActive ? variant.stock : 0),
          0,
        );
      }
    }

    const isUnchangedLegacyImage = (value, previousValues) =>
      typeof value === "string" &&
      value.startsWith("data:image/") &&
      previousValues.includes(value);
    if (
      updates.mainImage !== undefined &&
      !isValidImageSource(updates.mainImage) &&
      !isUnchangedLegacyImage(updates.mainImage, [existingProduct.mainImage])
    ) {
      return res.status(400).json({
        success: false,
        message: "Upload image files using multipart/form-data",
      });
    }
    if (updates.images !== undefined) {
      if (
        !Array.isArray(updates.images) ||
        updates.images.some(
          (image) =>
            !isValidImageSource(image) &&
            !isUnchangedLegacyImage(image, existingProduct.images || []),
        )
      ) {
        return res.status(400).json({
          success: false,
          message: "Upload image files using multipart/form-data",
        });
      }
    }

    if (
      updates.category &&
      existingProduct.category &&
      String(existingProduct.category) !== String(updates.category)
    ) {
      await Promise.all([
        Category.findByIdAndUpdate(existingProduct.category, { $inc: { productCount: -1 } }),
        Category.findByIdAndUpdate(updates.category, { $inc: { productCount: 1 } }),
      ]).catch((err) => console.error("Category count sync error:", err));
    }

    const product = await Product.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    })
      .populate("category", "name slug")
      .lean();

    clearProductCaches();

    try {
      await recordProductAudit({
        actor: req.user,
        action: "product.updated",
        before: existingProduct,
        after: product,
      });
    } catch (auditError) {
      console.error("Product updated but audit logging failed:", auditError);
      return res.status(503).json({
        success: false,
        message: "Product was updated, but its audit record could not be saved",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product updated successfully",
      data: product,
    });
  } catch (error) {
    console.error("Update product error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update product",
    });
  }
};

// @desc    Delete product
// @route   DELETE /api/products/:id
// @access  Private/Admin
const deleteProduct = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      clearProductCaches();
      return res.status(200).json({
        success: true,
        message: "Product was already deleted",
      });
    }

    if (product.activePromotion) {
      return res.status(409).json({
        success: false,
        message: "Deactivate the active promotion before deleting this product",
      });
    }
    const linkedPromotion = await Promotion.findOne({
      products: product._id,
    }).select("title");
    if (linkedPromotion) {
      return res.status(409).json({
        success: false,
        message: `Remove this product from the "${linkedPromotion.title}" draft before deleting it`,
      });
    }

    if (product.category) {
      await Category.findByIdAndUpdate(product.category, {
        $inc: { productCount: -1 },
      }).catch((err) => console.error("Category count decrement error:", err));
    }

    await product.deleteOne();
    clearProductCaches();

    return res.status(200).json({
      success: true,
      message: "Product deleted successfully",
    });
  } catch (error) {
    console.error("Delete product error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to delete product",
    });
  }
};

// @desc    Get products by category
// @route   GET /api/products/category/:categoryId
// @access  Public
const getProductsByCategory = async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { page = 1, limit = 10 } = req.query;

    const parsedPage = toPositiveInt(page, 1);
    const parsedLimit = toPositiveInt(limit, 10);
    const cacheKey = getCacheKey("products_by_category", {
      categoryId,
      page: parsedPage,
      limit: parsedLimit,
    });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const filter = { category: categoryId, isActive: true };
    const skip = (parsedPage - 1) * parsedLimit;

    const [products, total] = await Promise.all([
      Product.find(filter)
        .populate("category", "name slug")
        .populate("brand", "name logo")
        .select("-__v -specifications")
        .lean()
        .sort({ createdAt: -1 })
        .allowDiskUse(true)
        .skip(skip)
        .limit(parsedLimit)
        .maxTimeMS(3000),
      Product.countDocuments(filter),
    ]);

    const response = {
      success: true,
      count: products.length,
      total,
      page: parsedPage,
      pages: Math.max(1, Math.ceil(total / parsedLimit)),
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=120");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get products by category error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch category products",
    });
  }
};

// @desc    Get featured products
// @route   GET /api/products/featured
// @access  Public
const getFeaturedProducts = async (req, res) => {
  try {
    const { limit = 8 } = req.query;
    const parsedLimit = toPositiveInt(limit, 8);
    const cacheKey = getCacheKey("featured_products", { limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const products = await Product.find({
      isFeatured: true,
      isActive: true,
    })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications")
      .lean()
      .sort({ createdAt: -1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: products.length,
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=300");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get featured products error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch featured products",
    });
  }
};

// @desc    Search products
// @route   GET /api/products/search
// @access  Public
const searchProducts = async (req, res) => {
  try {
    const { q, page = 1, limit = 10 } = req.query;

    if (!q || !String(q).trim()) {
      return res.status(400).json({
        success: false,
        message: "Search query is required",
      });
    }

    const parsedPage = toPositiveInt(page, 1);
    const parsedLimit = toPositiveInt(limit, 10);
    const safeQuery = escapeRegex(String(q).trim());

    const cacheKey = getCacheKey("search_products", {
      q: safeQuery,
      page: parsedPage,
      limit: parsedLimit,
    });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const searchFilter = {
      isActive: true,
      $or: [
        { name: { $regex: safeQuery, $options: "i" } },
        { description: { $regex: safeQuery, $options: "i" } },
        { sku: { $regex: safeQuery, $options: "i" } },
      ],
    };

    const skip = (parsedPage - 1) * parsedLimit;

    const [products, total] = await Promise.all([
      Product.find(searchFilter)
        .populate("category", "name slug")
        .populate("brand", "name logo")
        .select("-__v -specifications")
        .lean()
        .sort({ createdAt: -1 })
        .allowDiskUse(true)
        .skip(skip)
        .limit(parsedLimit)
        .maxTimeMS(5000),
      Product.countDocuments(searchFilter),
    ]);

    const response = {
      success: true,
      count: products.length,
      total,
      page: parsedPage,
      pages: Math.max(1, Math.ceil(total / parsedLimit)),
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=60");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Search products error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Search failed",
    });
  }
};

// @desc    Get products by offer type
// @route   GET /api/products/offers/:type
// @access  Public
const getProductsByOfferType = async (req, res) => {
  try {
    const { type } = req.params;
    const { limit = 10 } = req.query;

    if (!VALID_OFFER_TYPES.has(type)) {
      return res.status(400).json({
        success: false,
        message: "Invalid offer type",
      });
    }

    const parsedLimit = toPositiveInt(limit, 10);
    const cacheKey = getCacheKey("products_by_offer", { type, limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const products = await Product.find({
      offerType: type,
      isActive: true,
    })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications")
      .lean()
      .sort({ offerPriority: -1, createdAt: -1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: products.length,
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=120");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get products by offer type error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch offer products",
    });
  }
};

// @desc    Get all active offers
// @route   GET /api/products/offers
// @access  Public
const getAllOffers = async (req, res) => {
  try {
    const { limit = 20 } = req.query;
    const parsedLimit = toPositiveInt(limit, 20);
    const cacheKey = getCacheKey("all_offers", { limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const products = await Product.find({
      isActive: true,
      $or: [
        { offerType: { $ne: "none" } },
        { activePromotion: { $ne: null } },
      ],
    })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications -images")
      .lean()
      .sort({ offerPriority: -1, createdAt: -1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: products.length,
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=120");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get all offers error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch offers",
    });
  }
};

// @desc    Get related products
// @route   GET /api/products/:id/related
// @access  Public
const getRelatedProducts = async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 4 } = req.query;
    const parsedLimit = toPositiveInt(limit, 4);

    const cacheKey = getCacheKey("related_products", { id, limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const product = await Product.findById(id).select("category").lean();
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    const related = await Product.find({
      category: product.category,
      _id: { $ne: id },
      isActive: true,
    })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications")
      .lean()
      .sort({ createdAt: -1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: related.length,
      data: related,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=300");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get related products error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch related products",
    });
  }
};

// @desc    Get flash sale products
// @route   GET /api/products/flash-sale
// @access  Public
const getFlashSaleProducts = async (req, res) => {
  try {
    const { limit = 10 } = req.query;
    const parsedLimit = toPositiveInt(limit, 10);
    const cacheKey = getCacheKey("flash_sale", { limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const products = await Product.find({
      offerType: "flash-sale",
      isActive: true,
      flashSaleQuantity: { $gt: 0 },
    })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications")
      .lean()
      .sort({ offerPriority: -1, createdAt: -1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: products.length,
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=60");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get flash sale products error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch flash sale products",
    });
  }
};

// @desc    Get latest products
// @route   GET /api/products/latest
// @access  Public
const getLatestProducts = async (req, res) => {
  try {
    const { limit = 10 } = req.query;
    const parsedLimit = toPositiveInt(limit, 10);
    const cacheKey = getCacheKey("latest_products", { limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const products = await Product.find({ isActive: true })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications -images")
      .lean()
      .sort({ createdAt: -1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: products.length,
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=120");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get latest products error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch latest products",
    });
  }
};

// @desc    Get products by price range
// @route   GET /api/products/price-range
// @access  Public
const getProductsByPriceRange = async (req, res) => {
  try {
    const { min = 0, max, limit = 20 } = req.query;
    const parsedLimit = toPositiveInt(limit, 20);
    const priceFilter = buildPriceFilter(min, max) || { $gte: 0 };

    const cacheKey = getCacheKey("price_range", {
      min,
      max,
      limit: parsedLimit,
    });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const products = await Product.find({
      isActive: true,
      price: priceFilter,
    })
      .populate("category", "name slug")
      .populate("brand", "name logo")
      .select("-__v -specifications")
      .lean()
      .sort({ price: 1 })
      .allowDiskUse(true)
      .limit(parsedLimit)
      .maxTimeMS(3000);

    const response = {
      success: true,
      count: products.length,
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=120");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get products by price range error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch products by price range",
    });
  }
};

// @desc    Update flash sale sold count
// @route   PATCH /api/products/:id/flash-sale
// @access  Private/Admin
const updateFlashSaleSold = async (req, res) => {
  try {
    const qty = toPositiveInt(req.body?.quantity, 1);
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    if (product.offerType !== "flash-sale") {
      return res.status(400).json({
        success: false,
        message: "Product is not a flash sale item",
      });
    }

    const currentSold = Number(product.flashSaleSold || 0);
    const totalFlashQty = Number(product.flashSaleQuantity || 0);

    if (currentSold + qty > totalFlashQty) {
      return res.status(400).json({
        success: false,
        message: "Not enough flash sale quantity available",
      });
    }

    product.flashSaleSold = currentSold + qty;
    product.stock = Math.max(0, Number(product.stock || 0) - qty);
    await product.save();

    clearProductCaches();

    return res.status(200).json({
      success: true,
      message: "Flash sale updated successfully",
      data: product,
    });
  } catch (error) {
    console.error("Update flash sale error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update flash sale",
    });
  }
};

// ============= BRAND-SPECIFIC FUNCTIONS =============

// @desc    Get all unique brands
// @route   GET /api/products/brands
// @access  Public
const getAllBrands = async (req, res) => {
  try {
    const cacheKey = "all_brands";

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const brandsWithCount = await Product.aggregate([
      { $match: { isActive: true, brand: { $exists: true, $nin: [null, ""] } } },
      {
        $group: {
          _id: "$brand",
          count: { $sum: 1 },
          image: {
            $first: { $ifNull: ["$mainImage", { $arrayElemAt: ["$images", 0] }] },
          },
        },
      },
      { $sort: { count: -1 } },
      {
        $project: {
          name: "$_id",
          _id: 0,
          count: 1,
          image: 1,
        },
      },
    ]).allowDiskUse(true);

    const response = {
      success: true,
      count: brandsWithCount.length,
      data: brandsWithCount,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=600");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get all brands error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch brands",
    });
  }
};

// @desc    Get products by brand
// @route   GET /api/products/brand/:brand
// @access  Public
const getProductsByBrand = async (req, res) => {
  try {
    const { brand } = req.params;
    const {
      page = 1,
      limit = 10,
      sortBy = "createdAt",
      sortOrder = "desc",
      minPrice,
      maxPrice,
      category,
    } = req.query;

    const parsedPage = toPositiveInt(page, 1);
    const parsedLimit = toPositiveInt(limit, 10);
    const sort = getSortObject(sortBy, sortOrder, "createdAt", "desc");

    const cacheKey = getCacheKey("products_by_brand", {
      brand,
      ...req.query,
      page: parsedPage,
      limit: parsedLimit,
    });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const filter = {
      brand: { $regex: new RegExp(`^${escapeRegex(brand)}$`, "i") },
      isActive: true,
    };

    if (category) filter.category = category;

    const priceFilter = buildPriceFilter(minPrice, maxPrice);
    if (priceFilter) {
      filter.price = priceFilter;
    }

    const skip = (parsedPage - 1) * parsedLimit;

    const [products, total, categoryIds] = await Promise.all([
      Product.find(filter)
        .populate("category", "name slug")
        .populate("brand", "name logo")
        .select("-__v -specifications")
        .lean()
        .sort(sort)
        .allowDiskUse(true)
        .skip(skip)
        .limit(parsedLimit)
        .maxTimeMS(5000),
      Product.countDocuments(filter),
      Product.distinct("category", filter),
    ]);

    const populatedCategories = categoryIds.length
      ? await Category.find({ _id: { $in: categoryIds } })
        .select("name slug")
        .lean()
      : [];

    const response = {
      success: true,
      count: products.length,
      total,
      page: parsedPage,
      pages: Math.max(1, Math.ceil(total / parsedLimit)),
      brand,
      filters: { categories: populatedCategories },
      data: products,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=120");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get products by brand error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch products by brand",
    });
  }
};

// @desc    Get brand details
// @route   GET /api/products/brand/:brand/details
// @access  Public
const getBrandDetails = async (req, res) => {
  try {
    const { brand } = req.params;
    const cacheKey = getCacheKey("brand_details", { brand });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const matchStage = {
      brand: { $regex: new RegExp(`^${escapeRegex(brand)}$`, "i") },
      isActive: true,
    };

    const [products, stats] = await Promise.all([
      Product.find(matchStage)
        .populate("category", "name slug")
        .select("-specifications")
        .sort({ createdAt: -1 })
        .allowDiskUse(true)
        .limit(1)
        .lean(),
      Product.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: null,
            totalProducts: { $sum: 1 },
            avgPrice: { $avg: "$price" },
            categories: { $addToSet: "$category" },
          },
        },
      ]).allowDiskUse(true),
    ]);

    if (products.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Brand not found",
      });
    }

    const response = {
      success: true,
      data: {
        name: brand,
        totalProducts: stats[0]?.totalProducts || 0,
        averagePrice: stats[0]?.avgPrice || 0,
        totalCategories: stats[0]?.categories?.filter(Boolean)?.length || 0,
        sampleProduct: products[0],
      },
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=300");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get brand details error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch brand details",
    });
  }
};

// @desc    Get popular brands
// @route   GET /api/products/brands/popular
// @access  Public
const getPopularBrands = async (req, res) => {
  try {
    const { limit = 8 } = req.query;
    const parsedLimit = toPositiveInt(limit, 8);
    const cacheKey = getCacheKey("popular_brands", { limit: parsedLimit });

    const cachedData = productCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({ ...cachedData, cached: true });
    }

    const brands = await Product.aggregate([
      { $match: { isActive: true, brand: { $exists: true, $nin: [null, ""] } } },
      {
        $group: {
          _id: "$brand",
          count: { $sum: 1 },
          averagePrice: { $avg: "$price" },
          image: {
            $first: { $ifNull: ["$mainImage", { $arrayElemAt: ["$images", 0] }] },
          },
        },
      },
      { $sort: { count: -1 } },
      { $limit: parsedLimit },
      {
        $project: {
          name: "$_id",
          _id: 0,
          count: 1,
          averagePrice: 1,
          image: 1,
        },
      },
    ]).allowDiskUse(true);

    const response = {
      success: true,
      count: brands.length,
      data: brands,
    };

    productCache.set(cacheKey, response);
    res.set("Cache-Control", "public, max-age=600");

    return res.status(200).json(response);
  } catch (error) {
    console.error("Get popular brands error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch popular brands",
    });
  }
};

// @desc    Clear product cache (admin utility)
// @route   POST /api/products/clear-cache
// @access  Private/Admin
const clearProductCache = async (req, res) => {
  try {
    clearProductCaches();
    return res.status(200).json({
      success: true,
      message: "Product cache cleared successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to clear cache",
    });
  }
};

// @desc    Get cache stats (admin utility)
// @route   GET /api/products/cache-stats
// @access  Private/Admin
const getProductCacheStats = async (req, res) => {
  try {
    const stats = productCache.getStats();
    const keys = productCache.keys();

    return res.status(200).json({
      success: true,
      data: {
        hits: stats.hits,
        misses: stats.misses,
        keys: keys.length,
        keysList: keys.slice(0, 20),
        ksize: stats.ksize,
        vsize: stats.vsize,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch cache stats",
    });
  }
};

module.exports = {
  createProduct,
  getProducts,
  getProductById,
  updateProduct,
  deleteProduct,
  getProductsByCategory,
  getFeaturedProducts,
  searchProducts,
  getProductsByOfferType,
  getAllOffers,
  getRelatedProducts,
  getFlashSaleProducts,
  getLatestProducts,
  getProductsByPriceRange,
  updateFlashSaleSold,
  getAllBrands,
  getProductsByBrand,
  getBrandDetails,
  getPopularBrands,
  clearProductCache,
  getProductCacheStats,
  clearProductCaches,
};