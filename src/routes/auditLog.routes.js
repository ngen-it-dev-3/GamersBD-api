const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const { listAuditLogs } = require("../controllers/auditLog.controller");

const router = express.Router();

router.get("/", protect, authorizePermission("audit:read"), listAuditLogs);

module.exports = router;
