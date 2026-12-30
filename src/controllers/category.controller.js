// controllers/category.controller.js
const Category = require("../models/Category");
const Product = require("../models/Product");
const NodeCache = require('node-cache');

// Initialize cache with 5 minutes TTL
const categoryCache = new NodeCache({ 
  stdTTL: 300, // 5 minutes
  checkperiod: 60, // Check for expired keys every 60 seconds
  useClones: false // Better performance
});

// Helper function to validate and process Base64 image
const processImageSource = (imageSource, legacyValue) => {
  if (!imageSource) return null;

  const base64Regex = /^data:image\/(jpeg|jpg|png|webp|gif|bmp);base64,/;
  if (imageSource.startsWith('data:image/')) {
    if (imageSource === legacyValue) return imageSource;
    if (!base64Regex.test(imageSource)) {
      throw new Error('Unsupported image format');
    }
    throw new Error('Upload image files using multipart/form-data');
  }

  const isCategoryLandingArtwork =
    imageSource.startsWith("/images/category-landings/") &&
    !imageSource.split("/").includes("..");
  if (
    /^https?:\/\//.test(imageSource) ||
    imageSource.startsWith('/uploads/') ||
    imageSource.startsWith('/upload/') ||
    isCategoryLandingArtwork
  ) {
    return imageSource;
  }

  throw new Error('Invalid image source');
};

const landingSectionTypes = new Set([
  "trending",
  "subcategories",
  "catalog",
  "collections",
  "top-rated",
  "guide",
  "value-props",
  "product-strip",
  "category-grid",
  "editorial",
  "text",
]);
const coreLandingSectionTypes = new Map([
  ["trending", "trending"],
  ["subcategories", "subcategories"],
  ["catalog", "catalog"],
  ["collections", "collections"],
  ["top-rated", "top-rated"],
  ["guide", "guide"],
  ["value-props", "value-props"],
]);

const normalizeLandingSections = (sections, existingSections = []) => {
  if (!Array.isArray(sections) || sections.length > 20) {
    return { error: "Landing pages can contain between 0 and 20 sections." };
  }
  const existingById = new Map(existingSections.map((section) => [section.id, section]));
  const ids = new Set();
  const normalized = [];

  for (const [index, section] of sections.entries()) {
    if (!section || typeof section !== "object" || Array.isArray(section)) {
      return { error: `Landing section ${index + 1} must be an object.` };
    }
    const id = typeof section.id === "string" ? section.id.trim() : "";
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) || ids.has(id)) {
      return { error: `Landing section ${index + 1} needs a unique valid ID.` };
    }
    if (!landingSectionTypes.has(section.type)) {
      return { error: `Landing section ${id} has an unsupported type.` };
    }
    const coreType = coreLandingSectionTypes.get(id);
    if (
      (coreType && section.type !== coreType) ||
      (!coreType && [...coreLandingSectionTypes.values()].includes(section.type))
    ) {
      return { error: `Landing section ${id} has an unsupported type for its ID.` };
    }
    ids.add(id);

    const order = Number(section.order ?? index + 1);
    const productLimit = Number(section.productLimit ?? 4);
    if (!Number.isInteger(order) || order < 0 || order > 1000) {
      return { error: `Landing section ${id} has an invalid display order.` };
    }
    if (!Number.isInteger(productLimit) || productLimit < 0 || productLimit > 24) {
      return { error: `Landing section ${id} product limit must be between 0 and 24.` };
    }
    if (section.enabled !== undefined && typeof section.enabled !== "boolean") {
      return { error: `Landing section ${id} enabled must be a boolean.` };
    }

    const textFields = {
      eyebrow: 80,
      title: 160,
      description: 1000,
      buttonText: 80,
      buttonUrl: 2048,
    };
    const normalizedSection = {
      id,
      type: section.type,
      enabled: section.enabled !== false,
      order,
      productLimit,
    };
    for (const [field, maxLength] of Object.entries(textFields)) {
      const value = section[field] == null ? "" : section[field];
      if (typeof value !== "string" || value.length > maxLength) {
        return { error: `Landing section ${id} ${field} must be text up to ${maxLength} characters.` };
      }
      normalizedSection[field] = value.trim();
    }

    const image = section.image == null ? "" : section.image;
    if (typeof image !== "string" || image.length > 2048) {
      return { error: `Landing section ${id} image must be a URL up to 2048 characters.` };
    }
    try {
      normalizedSection.image = image
        ? processImageSource(image, existingById.get(id)?.image)
        : "";
    } catch (error) {
      return { error: `Landing section ${id}: ${error.message}` };
    }

    const buttonUrl = normalizedSection.buttonUrl;
    if (
      buttonUrl &&
      !buttonUrl.startsWith("/") &&
      !/^https:\/\/[^/]+/i.test(buttonUrl)
    ) {
      return { error: `Landing section ${id} button URL must be a site path or HTTPS URL.` };
    }
    if (buttonUrl.startsWith("//")) {
      return { error: `Landing section ${id} button URL cannot be protocol-relative.` };
    }
    normalized.push(normalizedSection);
  }
  return { sections: normalized };
};

// Helper function to generate cache key
const getCacheKey = (prefix, params = {}) => {
  return `${prefix}_${JSON.stringify(params)}`;
};

const attachProductCounts = async (categories) => {
  const productCounts = await Product.aggregate([
    { $match: { isActive: true } },
    { $group: { _id: "$category", count: { $sum: 1 } } },
  ]);
  const categoriesById = new Map(
    categories.map((category) => [String(category._id), category]),
  );
  const countsById = new Map();

  for (const productCount of productCounts) {
    let category = categoriesById.get(String(productCount._id));
    for (let depth = 0; category && depth < 8; depth += 1) {
      const categoryId = String(category._id);
      countsById.set(
        categoryId,
        (countsById.get(categoryId) || 0) + productCount.count,
      );
      const parentId =
        category.parent && typeof category.parent === "object"
          ? category.parent._id || category.parent
          : category.parent;
      category = parentId ? categoriesById.get(String(parentId)) : undefined;
    }
  }

  return categories.map((category) => ({
    ...category,
    productCount: countsById.get(String(category._id)) || 0,
  }));
};

// OPTIMIZED: Get all categories with caching
const getCategories = async (req, res) => {
  try {
    const cacheKey = 'all_categories';
    
    // Check cache first
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      res.set('X-Cache', 'HIT');
      res.set('Cache-Control', 'public, max-age=300');
      return res.status(200).json({
        success: true,
        count: cachedData.length,
        data: cachedData,
        cached: true
      });
    }
    
    // Optimized query - select only needed fields, use lean() for better performance
    const categories = await Category.find(
      // { isActive: true },
      {},
      '_id name description image bannerImage parent level order slug imageAlt icon landingPage isActive featured metaTitle metaDescription'
    )
    .populate('parent', 'name slug image')
    .lean() // Returns plain JavaScript objects, not Mongoose documents
    .sort({ level: 1, order: 1, name: 1 })
    .maxTimeMS(5000); // 5 second timeout
    
    if (!categories || categories.length === 0) {
      return res.status(200).json({
        success: true,
        count: 0,
        data: []
      });
    }

    const categoriesWithProductCounts = await attachProductCounts(categories);
    
    // Store in cache
    categoryCache.set(cacheKey, categoriesWithProductCounts);
    // Set cache headers for CDN/browser
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    res.set('X-Cache', 'MISS');
    res.set('X-Response-Time', Date.now());
    
    res.status(200).json({
      success: true,
      count: categoriesWithProductCounts.length,
      data: categoriesWithProductCounts,
    });
  } catch (error) {
    console.error('Error in getCategories:', error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// OPTIMIZED: Get category tree with single query and in-memory tree building
const getCategoryTree = async (req, res) => {
  try {
    const cacheKey = 'category_tree';
    
    // Check cache
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      res.set('X-Cache', 'HIT');
      res.set('Cache-Control', 'public, max-age=600');
      return res.status(200).json({
        success: true,
        data: cachedData,
        cached: true
      });
    }
    
    // Get ALL active categories in a single query (no N+1 problem)
    const allCategories = await Category.find(
      // { isActive: true }, 
      {},
      '_id name slug description image bannerImage imageAlt icon level order parent landingPage'
    )
    .lean()
    .sort({ order: 1, name: 1 })
    .maxTimeMS(5000);
    
    if (!allCategories || allCategories.length === 0) {
      return res.status(200).json({
        success: true,
        data: []
      });
    }

    const categoriesWithProductCounts = await attachProductCounts(allCategories);
    
    // Build tree in memory - O(n) complexity
    const categoryMap = new Map();
    const roots = [];
    
    // First pass: create map of all categories
    categoriesWithProductCounts.forEach(cat => {
      categoryMap.set(cat._id.toString(), { 
        ...cat, 
        subcategories: [],
        children: [] // Alias for subcategories
      });
    });
    
    // Second pass: build hierarchy
    categoriesWithProductCounts.forEach(cat => {
      const node = categoryMap.get(cat._id.toString());
      if (cat.parent && categoryMap.has(cat.parent.toString())) {
        const parent = categoryMap.get(cat.parent.toString());
        parent.subcategories.push(node);
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    });
    
    // Sort subcategories by order and name
    const sortSubcategories = (items) => {
      items.sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order;
        return a.name.localeCompare(b.name);
      });
      items.forEach(item => {
        if (item.subcategories && item.subcategories.length > 0) {
          sortSubcategories(item.subcategories);
        }
      });
    };
    
    sortSubcategories(roots);
    
    // Cache the result
    categoryCache.set(cacheKey, roots);
    // Set cache headers (longer TTL for tree)
    res.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=120');
    res.set('X-Cache', 'MISS');
    
    res.status(200).json({
      success: true,
      data: roots,
    });
  } catch (error) {
    console.error('Error in getCategoryTree:', error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// OPTIMIZED: Get single category by ID
const getCategoryById = async (req, res) => {
  try {
    const { id } = req.params;
    const cacheKey = getCacheKey('category', { id });
    
    // Check cache
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      res.set('X-Cache', 'HIT');
      return res.status(200).json({
        success: true,
        data: cachedData,
        cached: true
      });
    }
    
    const category = await Category.findById(id)
      .select('_id name slug description image bannerImage imageAlt icon parent level order isActive metaTitle metaDescription landingPage')
      .lean()
      .maxTimeMS(3000);
    
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    // Get subcategories if needed
    const subcategories = await Category.find(
      { parent: id, isActive: true },
      '_id name slug description image level order'
    )
    .lean()
    .sort({ order: 1, name: 1 });
    
    const result = {
      ...category,
      subcategories
    };
    
    categoryCache.set(cacheKey, result);
    res.set('Cache-Control', 'public, max-age=300');
    
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('Error in getCategoryById:', error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// OPTIMIZED: Get category by slug
const getCategoryBySlug = async (req, res) => {
  try {
    const { slug } = req.params;
    const cacheKey = getCacheKey('category_slug', { slug });
    
    // Check cache
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      res.set('X-Cache', 'HIT');
      return res.status(200).json({
        success: true,
        data: cachedData,
        cached: true
      });
    }
    
    // Try to find by slug first
    let category = await Category.findOne({ slug, isActive: true })
      .select('_id name slug description image imageAlt icon parent level order metaTitle metaDescription')
      .lean()
      .maxTimeMS(3000);
    
    // If not found by slug, try by name (backward compatibility)
    if (!category) {
      const decodedSlug = decodeURIComponent(slug).replace(/-/g, " ");
      category = await Category.findOne({
        name: { $regex: new RegExp(`^${decodedSlug}$`, "i") },
        isActive: true
      })
      .select('_id name slug description image imageAlt icon parent level order metaTitle metaDescription')
      .lean();
    }
    
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    // Get subcategories
    const subcategories = await Category.find({ 
      parent: category._id, 
      isActive: true 
    })
    .select('_id name slug description image icon level order')
    .lean()
    .sort({ order: 1, name: 1 });
    
    const result = {
      ...category,
      subcategories,
    };
    
    categoryCache.set(cacheKey, result);
    res.set('Cache-Control', 'public, max-age=300');
    
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('Error in getCategoryBySlug:', error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// OPTIMIZED: Get subcategories with parallel queries
const getSubcategories = async (req, res) => {
  try {
    const { id } = req.params;
    const cacheKey = getCacheKey('subcategories', { id });
    
    // Check cache
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      return res.json({
        success: true,
        data: cachedData.subcategories,
        count: cachedData.count,
        parentCategory: cachedData.parentCategory,
        cached: true
      });
    }
    
    // Run queries in parallel for better performance
    const [category, subcategories] = await Promise.all([
      Category.findById(id)
        .select('_id name slug description image')
        .lean()
        .maxTimeMS(3000),
      Category.find({ parent: id, isActive: true })
        .select('_id name slug description image level order')
        .lean()
        .sort({ order: 1, name: 1 })
        .maxTimeMS(3000)
    ]);
    
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    const result = {
      subcategories,
      count: subcategories.length,
      parentCategory: {
        id: category._id,
        name: category.name,
        slug: category.slug,
      }
    };
    
    categoryCache.set(cacheKey, result);
    
    res.json({
      success: true,
      data: subcategories,
      count: subcategories.length,
      parentCategory: result.parentCategory,
    });
  } catch (error) {
    console.error("Error in getSubcategories:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// OPTIMIZED: Get subcategory by slugs
const getSubcategoryBySlug = async (req, res) => {
  try {
    const { categorySlug, subcategorySlug } = req.params;
    const cacheKey = getCacheKey('subcategory_slug', { categorySlug, subcategorySlug });
    
    // Check cache
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({
        success: true,
        data: cachedData,
        cached: true
      });
    }
    
    // Find parent category
    let parentCategory = await Category.findOne({ slug: categorySlug, isActive: true })
      .select('_id name slug')
      .lean();
      
    if (!parentCategory) {
      const decodedSlug = decodeURIComponent(categorySlug).replace(/-/g, " ");
      parentCategory = await Category.findOne({
        name: { $regex: new RegExp(`^${decodedSlug}$`, "i") },
        isActive: true
      })
      .select('_id name slug')
      .lean();
    }
    
    if (!parentCategory) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    // Find subcategory
    let subcategory = await Category.findOne({
      slug: subcategorySlug,
      parent: parentCategory._id,
      isActive: true
    })
    .select('_id name slug description image imageAlt icon level order metaTitle metaDescription')
    .lean();
    
    if (!subcategory) {
      const decodedSlug = decodeURIComponent(subcategorySlug).replace(/-/g, " ");
      subcategory = await Category.findOne({
        name: { $regex: new RegExp(`^${decodedSlug}$`, "i") },
        parent: parentCategory._id,
        isActive: true
      })
      .select('_id name slug description image imageAlt icon level order metaTitle metaDescription')
      .lean();
    }
    
    if (!subcategory) {
      return res.status(404).json({
        success: false,
        message: "Subcategory not found",
      });
    }
    
    // Get products for this subcategory
    const Product = require("../models/Product");
    const products = await Product.find({
      category: subcategory._id,
      isActive: true,
    })
    .select('_id name price discountPrice originalPrice images mainImage rating inStock stock slug')
    .lean()
    .limit(50) // Limit products for performance
    .maxTimeMS(3000);
    
    const result = {
      ...subcategory,
      parentCategory: {
        _id: parentCategory._id,
        name: parentCategory.name,
        slug: parentCategory.slug,
      },
      products,
      productsCount: products.length
    };
    
    categoryCache.set(cacheKey, result);
    res.set('Cache-Control', 'public, max-age=120');
    
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error("Error in getSubcategoryBySlug:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const getCategoryLandingPage = async (req, res) => {
  try {
    const query = req.query || {};
    const requestedPage = Number(query.page ?? 1);
    const limit = Number(query.limit ?? 24);
    if (
      !Number.isInteger(requestedPage) ||
      requestedPage < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 48
    ) {
      return res.status(400).json({
        success: false,
        message: "Page must be a positive integer and limit must be between 1 and 48.",
      });
    }

    const slug = String(req.params.slug || "").toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category slug",
      });
    }

    const slugAliases = {
      "kids-zone": ["kids-zone", "kids", "kid-zone"],
    };
    const acceptedSlugs = slugAliases[slug] || [slug];
    const categories = await Category.find({ isActive: true })
      .select(
        "_id name slug description image imageAlt bannerImage parent level order landingPage isActive",
      )
      .lean()
      .sort({ order: 1, name: 1 })
      .maxTimeMS(5000);

    const rootCategory = categories.find(
      (category) =>
        !category.parent && acceptedSlugs.includes(category.slug),
    );
    if (!rootCategory) {
      return res.status(404).json({
        success: false,
        message: "Active top-level category not found",
      });
    }

    const categoryId = (category) =>
      String(category?._id || category || "");
    const childrenByParent = new Map();
    for (const category of categories) {
      const parentId = categoryId(category.parent);
      if (!parentId) continue;
      const siblings = childrenByParent.get(parentId) || [];
      siblings.push(category);
      childrenByParent.set(parentId, siblings);
    }

    const descendants = [];
    const visited = new Set([categoryId(rootCategory)]);
    const collectChildren = (parent) => {
      for (const child of childrenByParent.get(categoryId(parent)) || []) {
        const childId = categoryId(child);
        if (visited.has(childId)) continue;
        visited.add(childId);
        descendants.push(child);
        collectChildren(child);
      }
    };
    collectChildren(rootCategory);

    const categoryIds = [rootCategory, ...descendants].map(categoryId);
    const productFilter = {
      category: { $in: categoryIds },
      isActive: true,
    };
    const totalProducts = await Product.countDocuments(productFilter);
    const totalPages = Math.max(1, Math.ceil(totalProducts / limit));
    const page = Math.min(requestedPage, totalPages);
    const products = await Product.find(productFilter)
      .select(
        "_id name slug description shortDescription price discountPrice images mainImage rating stock availability category tags ageRange platform genre type isFeatured offerBadge offerType createdAt",
      )
      .populate("category", "_id name slug parent")
      .sort({ isFeatured: -1, createdAt: -1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
      .maxTimeMS(5000);

    const categoriesById = new Map(
      [rootCategory, ...descendants].map((category) => [
        categoryId(category),
        category,
      ]),
    );
    const productsWithCategoryPath = products.map((product) => {
      const category = product.category;
      const categoryPath = [];
      let current = categoriesById.get(categoryId(category));
      while (current && !categoryPath.includes(categoryId(current))) {
        categoryPath.unshift(categoryId(current));
        current = categoriesById.get(categoryId(current.parent));
      }

      const price =
        product.discountPrice > 0 && product.discountPrice < product.price
          ? product.discountPrice
          : product.price;

      return {
        ...product,
        price,
        compareAtPrice: price < product.price ? product.price : undefined,
        categoryName: category?.name || "",
        categoryPath,
      };
    });

    const directSubcategories = childrenByParent.get(categoryId(rootCategory)) || [];
    const collectBranchIds = (root) => {
      const branchIds = [];
      const branchVisited = new Set();
      const visit = (category) => {
        const id = categoryId(category);
        if (branchVisited.has(id)) return;
        branchVisited.add(id);
        branchIds.push(id);
        for (const child of childrenByParent.get(id) || []) visit(child);
      };
      visit(root);
      return branchIds;
    };
    const subcategories = await Promise.all(
      directSubcategories.map(async (subcategory) => ({
        ...subcategory,
        productCount: await Product.countDocuments({
          category: { $in: collectBranchIds(subcategory) },
          isActive: true,
        }),
      })),
    );

    res.set("Cache-Control", "no-store");
    return res.status(200).json({
      success: true,
      data: {
        category: rootCategory,
        subcategories,
        products: productsWithCategoryPath,
        productCount: totalProducts,
        pagination: {
          page,
          limit,
          total: totalProducts,
          pages: totalPages,
        },
      },
    });
  } catch (error) {
    console.error("Get category landing page error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch category landing page",
    });
  }
};

// OPTIMIZED: Get products by category
const getProductsByCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const cacheKey = getCacheKey('category_products', { id });
    
    // Check cache
    let cachedData = categoryCache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({
        success: true,
        ...cachedData,
        cached: true
      });
    }
    
    // Get category and products in parallel
    const [category, products] = await Promise.all([
      Category.findById(id)
        .select('_id name slug description image')
        .lean()
        .maxTimeMS(3000),
      require("../models/Product").find({
        category: id,
        isActive: true,
      })
      .select('_id name price discountPrice originalPrice images mainImage rating inStock stock slug ageRange type tags platform genre')
      .lean()
      .limit(50)
      .maxTimeMS(3000)
    ]);
    
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    const result = {
      count: products.length,
      data: products,
      category: {
        _id: category._id,
        name: category.name,
        slug: category.slug,
      }
    };
    
    categoryCache.set(cacheKey, result);
    res.set('Cache-Control', 'public, max-age=120');
    
    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Error in getProductsByCategory:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Create category (no caching)
const createCategory = async (req, res) => {
  try {
    const {
      name,
      description,
      image,
      imageAlt,
      bannerImage,
      icon,
      parent,
      metaTitle,
      metaDescription,
      order,
      featured,
    } = req.body;
    
    // Create slug from name
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    
    // Calculate level based on parent
    let level = 0;
    if (parent) {
      const parentCategory = await Category.findById(parent);
      if (parentCategory) {
        level = parentCategory.level + 1;
      }
    }
    
    // New image uploads must be stored as files; existing legacy data URLs are
    // retained only when an edit leaves them unchanged.
    let processedImage = null;
    let processedBannerImage = null;
    
    try {
      processedImage = processImageSource(image);
      processedBannerImage = processImageSource(bannerImage);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    
    const category = await Category.create({
      name,
      slug,
      description: description || "",
      image: processedImage,
      imageAlt: imageAlt || "",
      bannerImage: processedBannerImage,
      icon: icon || null,
      parent: parent || null,
      level,
      metaTitle: metaTitle || name,
      metaDescription: metaDescription || description || "",
      order: order || 0,
      featured: featured || false,
    });
    
    // Clear all caches after creating new category
    categoryCache.flushAll();
    
    res.status(201).json({
      success: true,
      message: "Category created successfully",
      data: category,
    });
  } catch (error) {
    console.error("Create error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update category (clear cache)
const updateCategory = async (req, res) => {
  try {
    const {
      name,
      description,
      image,
      imageAlt,
      bannerImage,
      icon,
      parent,
      metaTitle,
      metaDescription,
      order,
      featured,
      isActive,
      landingPage,
    } = req.body;
    
    const updateData = {
      description: description || "",
      imageAlt: imageAlt || "",
      metaTitle: metaTitle || "",
      metaDescription: metaDescription || "",
    };

    if (landingPage !== undefined) {
      if (!landingPage || typeof landingPage !== "object" || Array.isArray(landingPage)) {
        return res.status(400).json({
          success: false,
          message: "Landing page content must be an object",
        });
      }

      const allowedLandingFields = [
        "eyebrow",
        "title",
        "highlight",
        "description",
        "heroNote",
        "guideEyebrow",
        "guideTitle",
        "guideDescription",
        "themeColor",
      ];
      if (landingPage.themeColor !== undefined) {
        const themeColor =
          typeof landingPage.themeColor === "string"
            ? landingPage.themeColor.trim()
            : null;
        if (themeColor === null || (themeColor && !/^#[0-9a-f]{6}$/i.test(themeColor))) {
          return res.status(400).json({
            success: false,
            message: "Landing page theme color must be a six-digit hex color.",
          });
        }
        landingPage.themeColor = themeColor;
      }
      updateData.landingPage = Object.fromEntries(
        allowedLandingFields
          .filter((field) => landingPage[field] !== undefined)
          .map((field) => [field, String(landingPage[field]).trim()]),
      );
      if (landingPage.sections !== undefined) {
        updateData.landingPage.sections = landingPage.sections;
        updateData.landingPage.sectionsConfigured = true;
      }
    }
    
    const existingCategory = await Category.findById(req.params.id).lean();
    if (!existingCategory) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    if (updateData.landingPage) {
      if (updateData.landingPage.sections !== undefined) {
        const normalized = normalizeLandingSections(
          updateData.landingPage.sections,
          existingCategory.landingPage?.sections || [],
        );
        if (normalized.error) {
          return res.status(400).json({
            success: false,
            message: normalized.error,
          });
        }
        updateData.landingPage.sections = normalized.sections;
      }
      updateData.landingPage = {
        ...(existingCategory.landingPage || {}),
        ...updateData.landingPage,
      };
    }

    if (image !== undefined) {
      try {
        updateData.image = processImageSource(image, existingCategory.image);
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }
    }
    
    if (bannerImage !== undefined) {
      try {
        updateData.bannerImage = processImageSource(bannerImage, existingCategory.bannerImage);
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }
    }
    
    if (icon !== undefined) {
      updateData.icon = icon || null;
    }
    
    if (name) {
      updateData.name = name;
      updateData.slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    }
    
    if (parent !== undefined) {
      if (parent && parent !== "") {
        const parentCategory = await Category.findById(parent);
        if (parentCategory) {
          updateData.level = parentCategory.level + 1;
          updateData.parent = parent;
        } else if (parent === null || parent === "") {
          updateData.level = 0;
          updateData.parent = null;
        }
      } else {
        updateData.level = 0;
        updateData.parent = null;
      }
    }
    
    if (order !== undefined) updateData.order = order;
    if (featured !== undefined) updateData.featured = featured;
    if (isActive !== undefined) updateData.isActive = isActive;
    
    const category = await Category.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    ).populate("parent", "name slug image");
    
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    // Clear all caches after update
    categoryCache.flushAll();
    
    res.status(200).json({
      success: true,
      message: "Category updated successfully",
      data: category,
    });
  } catch (error) {
    console.error("Update error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete category (clear cache)
const deleteCategory = async (req, res) => {
  try {
    const hasChildren = await Category.findOne({ parent: req.params.id });
    
    if (hasChildren) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete category with subcategories",
      });
    }
    
    const category = await Category.findByIdAndDelete(req.params.id);
    
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }
    
    // Clear all caches after deletion
    categoryCache.flushAll();
    
    res.status(200).json({
      success: true,
      message: "Category deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Clear all cache (admin utility)
const clearCategoryCache = async (req, res) => {
  try {
    categoryCache.flushAll();
    res.status(200).json({
      success: true,
      message: 'Category cache cleared successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Get cache stats (admin utility)
const getCacheStats = async (req, res) => {
  try {
    const stats = categoryCache.getStats();
    const keys = categoryCache.keys();
    
    res.status(200).json({
      success: true,
      data: {
        hits: stats.hits,
        misses: stats.misses,
        keys: keys.length,
        keysList: keys,
        ksize: stats.ksize,
        vsize: stats.vsize
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

module.exports = {
  getCategories,
  getCategoryById,
  getCategoryBySlug,
  getSubcategories,
  getSubcategoryBySlug,
  getCategoryLandingPage,
  getProductsByCategory,
  createCategory,
  updateCategory,
  deleteCategory,
  getCategoryTree,
  clearCategoryCache,
  getCacheStats,
};