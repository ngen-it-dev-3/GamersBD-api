const express = require("express");
const {
  getAboutPage,
  getAdminAboutPage,
  updateAboutPage,
} = require("../controllers/aboutPage.controller");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");

const router = express.Router();

router.get("/admin", protect, authorizePermission("marketing:manage"), getAdminAboutPage);
router.get("/", getAboutPage);
router.put("/", protect, authorizePermission("marketing:manage"), updateAboutPage);

module.exports = router;
