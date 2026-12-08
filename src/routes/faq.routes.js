const express = require("express");
const router = express.Router();
const {
  createFAQ,
  getAllFAQs,
  getFAQById,
  updateFAQ,
  deleteFAQ,
  bulkDeleteFAQs,
  markHelpful,
  getFAQStats,
} = require("../controllers/faq.controller");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");

// ============= PUBLIC ROUTES =============
router.get("/", getAllFAQs);
router.get("/:id", getFAQById);
router.post("/:id/helpful", markHelpful);
router.delete("/bulk", protect, authorizePermission("marketing:manage"), bulkDeleteFAQs);

// ============= ADMIN ROUTES =============
router.post("/", protect, authorizePermission("marketing:manage"), createFAQ);
router.put("/:id", protect, authorizePermission("marketing:manage"), updateFAQ);
router.delete("/:id", protect, authorizePermission("marketing:manage"), deleteFAQ);
router.get("/stats/admin", protect, authorizePermission("marketing:manage"), getFAQStats);

module.exports = router;