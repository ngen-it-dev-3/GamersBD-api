const express = require("express");
const router = express.Router();
const {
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
  getAllBrands,
  getProductsByBrand,
  getBrandDetails,
  getPopularBrands,
  updateFlashSaleSold,
} = require("../controllers/product.controller");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");

// ============= PUBLIC ROUTES =============

// Brand routes (most specific first)
router.get("/brands/popular", getPopularBrands);
router.get("/brands", getAllBrands);
router.get("/brand/:brand/details", getBrandDetails);
router.get("/brand/:brand", getProductsByBrand);

// Search and filter routes
router.get("/search", searchProducts);
router.get("/featured", getFeaturedProducts);
router.get("/flash-sale", getFlashSaleProducts);
router.get("/offers", getAllOffers);
router.get("/offers/:type", getProductsByOfferType);
router.get("/category/:categoryId", getProductsByCategory);
router.get("/latest", getLatestProducts);
router.get("/price-range", getProductsByPriceRange);

router.get("/", getProducts);
// Related products route
router.get("/:id/related", getRelatedProducts);
// ============= IMPORTANT: Move this to the END =============
// Product detail route (MUST BE LAST - catches single product by ID)
router.get("/:id", getProductById);

// Main product listing

// ============= PROTECTED ROUTES (ADMIN ONLY) =============

// Create product
router.post("/", protect, authorizePermission("catalog:manage"), createProduct);

// Update product
router.put("/:id", protect, authorizePermission("catalog:manage"), updateProduct);

// Update flash sale
router.patch(
  "/:id/flash-sale",
  protect,
  authorizePermission("catalog:manage"),
  updateFlashSaleSold,
);

// Delete product
router.delete("/:id", protect, authorizePermission("catalog:manage"), deleteProduct);

module.exports = router;