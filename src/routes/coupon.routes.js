const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const {
  createCoupon,
  getCouponOfTheDay,
  listCoupons,
  toggleCoupon,
  updateCoupon,
  validateCoupon,
} = require("../controllers/coupon.controller");

const router = express.Router();

router.post("/validate", validateCoupon);
router.get("/of-the-day", getCouponOfTheDay);
router.get("/", protect, authorizePermission("marketing:manage"), listCoupons);
router.post("/", protect, authorizePermission("marketing:manage"), createCoupon);
router.put("/:id", protect, authorizePermission("marketing:manage"), updateCoupon);
router.patch("/:id/active", protect, authorizePermission("marketing:manage"), toggleCoupon);

module.exports = router;
