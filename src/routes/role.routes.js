const express = require("express");
const { protect, authorize } = require("../middleware/auth.middleware");
const {
  createRole,
  deleteRole,
  getPermissionCatalog,
  listRoles,
  updateRole,
} = require("../controllers/role.controller");

const router = express.Router();

router.use(protect, authorize("admin"));
router.get("/permissions", getPermissionCatalog);
router.get("/", listRoles);
router.post("/", createRole);
router.put("/:id", updateRole);
router.delete("/:id", deleteRole);

module.exports = router;
