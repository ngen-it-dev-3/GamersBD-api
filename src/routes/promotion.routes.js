const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const {
  createPromotion,
  deletePromotion,
  getPublicPromotion,
  listAdminPromotions,
  listPublicPromotions,
  setPromotionActive,
  updatePromotion,
} = require("../controllers/promotion.controller");

const router = express.Router();
const managePromotions = [protect, authorizePermission("marketing:manage")];

router.get("/", listPublicPromotions);
router.get("/admin", ...managePromotions, listAdminPromotions);
router.post("/", ...managePromotions, createPromotion);
router.put("/:id", ...managePromotions, updatePromotion);
router.patch("/:id/active", ...managePromotions, setPromotionActive);
router.delete("/:id", ...managePromotions, deletePromotion);
router.get("/:slug", getPublicPromotion);

module.exports = router;
