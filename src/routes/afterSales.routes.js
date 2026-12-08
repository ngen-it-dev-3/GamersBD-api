const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const {
  createAfterSalesRequest,
  listAfterSalesRequests,
  updateAfterSalesRequest,
} = require("../controllers/afterSales.controller");

const router = express.Router();

router.post("/orders/:orderId/requests", protect, createAfterSalesRequest);
router.get("/admin", protect, authorizePermission("after-sales:manage"), listAfterSalesRequests);
router.patch(
  "/admin/:orderId/:requestId",
  protect,
  authorizePermission("after-sales:manage"),
  updateAfterSalesRequest,
);

module.exports = router;
