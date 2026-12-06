const express = require("express");
const router = express.Router();
const {
  createBlog,
  getBlogs,
  getBlogByIdentifier,
  updateBlog,
  deleteBlog,
  toggleLike,
  addComment,
  getComments,
  getFeaturedBlogs,
  getBlogsByCategory,
  getBlogStats,
} = require("../controllers/blog.controller");
const { protect, authorize } = require("../middleware/auth.middleware");

// ============= PUBLIC ROUTES =============

// Get blog statistics
router.get("/stats", getBlogStats);

// Get featured blogs
router.get("/featured", getFeaturedBlogs);

// Get blogs by category
router.get("/category/:category", getBlogsByCategory);

// Get all blogs with filters
router.get("/", getBlogs);

// Get single blog by ID or slug
router.get("/:identifier", getBlogByIdentifier);

// Get comments for a blog
router.get("/:id/comments", getComments);

// Blog management is admin-only.
router.post("/", protect, authorize("admin"), createBlog);
router.put("/:id", protect, authorize("admin"), updateBlog);
router.delete("/:id", protect, authorize("admin"), deleteBlog);

// Like blog
router.post("/:id/like", toggleLike);

// Add comment
router.post("/:id/comments", addComment);

module.exports = router;