const express = require("express");
const router = express.Router();
const {
  createBrand,
  getBrands,
  getBrandByIdentifier,
  updateBrand,
  deleteBrand,
  toggleBrandStatus,
  togglePopularStatus,
  getPopularBrands,
  bulkUpdateBrands,
  updateAllProductCounts,
} = require("../controllers/brand.controller");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");

// ============= PUBLIC ROUTES =============

// Get popular brands (most specific first)
router.get("/popular", getPopularBrands);

// Get all brands with filters
router.get("/", getBrands);

// Get single brand by ID or slug (catch-all for identifiers)
router.get("/:identifier", getBrandByIdentifier);

// Brand management is admin-only.
router.post("/", protect, authorizePermission("catalog:manage"), createBrand);
router.put("/:id", protect, authorizePermission("catalog:manage"), updateBrand);
router.delete("/:id", protect, authorizePermission("catalog:manage"), deleteBrand);
router.patch("/:id/toggle-status", protect, authorizePermission("catalog:manage"), toggleBrandStatus);
router.patch("/:id/toggle-popular", protect, authorizePermission("catalog:manage"), togglePopularStatus);

// Bulk operations
router.patch("/bulk", protect, authorizePermission("catalog:manage"), bulkUpdateBrands);

// Update product counts for all brands
router.post(
  "/update-counts",
  protect,
  authorizePermission("catalog:manage"),
  updateAllProductCounts,
);

module.exports = router;