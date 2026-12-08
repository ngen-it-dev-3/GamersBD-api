const express = require("express");
const router = express.Router();
const {
  createContact,
  getAllContacts,
  getContactById,
  updateContactStatus,
  replyToContact,
  deleteContact,
  bulkDeleteContacts,
  getContactStats,
} = require("../controllers/contact.controller");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");

// ============= PUBLIC ROUTES =============
// Create new contact message (Public)
router.post("/", createContact);

// ============= PROTECTED ROUTES (ADMIN ONLY) =============
// Get all contacts with filters
router.get("/", protect, authorizePermission("contacts:manage"), getAllContacts);

// Get contact statistics
router.get("/stats", protect, authorizePermission("contacts:manage"), getContactStats);

// Bulk delete contacts
router.delete("/bulk", protect, authorizePermission("contacts:manage"), bulkDeleteContacts);

// Get single contact
router.get("/:id", protect, authorizePermission("contacts:manage"), getContactById);

// Update contact status
router.patch("/:id/status", protect, authorizePermission("contacts:manage"), updateContactStatus);

// Reply to contact
router.post("/:id/reply", protect, authorizePermission("contacts:manage"), replyToContact);

// Delete contact
router.delete("/:id", protect, authorizePermission("contacts:manage"), deleteContact);

module.exports = router;