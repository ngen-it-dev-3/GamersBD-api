const express = require("express");
const {
  createPage,
  deletePage,
  getAdminPage,
  getPublicNamedPage,
  getPublicPage,
  listAdminPages,
  updateNamedPage,
  updatePage,
} = require("../controllers/contentPage.controller");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");

const router = express.Router();
const managePages = [protect, authorizePermission("marketing:manage")];
const fixedPages = [
  ["contact-information", "contact"],
  ["support", "support"],
  ["shipping-information", "shipping"],
  ["return-refund-policy", "returns"],
  ["privacy-policy", "privacy"],
  ["terms-conditions", "terms"],
  ["buying-guides", "buying-guides"],
];

router.get("/admin", ...managePages, listAdminPages);
router.get("/admin/:pageKey", ...managePages, getAdminPage);
fixedPages.forEach(([apiKey, slug]) => {
  router.get(`/${apiKey}`, getPublicNamedPage(slug));
  router.put(`/${apiKey}`, ...managePages, updateNamedPage(apiKey));
});
router.get("/:slug", getPublicPage);
router.post("/", ...managePages, createPage);
router.put("/:id", ...managePages, updatePage);
router.delete("/:id", ...managePages, deletePage);

module.exports = router;
