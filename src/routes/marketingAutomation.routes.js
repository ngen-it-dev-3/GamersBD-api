const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const {
  createAutomation,
  deleteAutomation,
  listAdminAutomations,
  resolveStorefrontAutomations,
  updateAutomation,
} = require("../controllers/marketingAutomation.controller");

const router = express.Router();
const manage = [protect, authorizePermission("marketing:manage")];

router.get("/resolve", resolveStorefrontAutomations);
router.get("/admin", ...manage, listAdminAutomations);
router.post("/", ...manage, createAutomation);
router.put("/:id", ...manage, updateAutomation);
router.delete("/:id", ...manage, deleteAutomation);

module.exports = router;
