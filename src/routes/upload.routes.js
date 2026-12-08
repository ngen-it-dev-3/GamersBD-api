const express = require("express");
const { protect } = require("../middleware/auth.middleware");
const { authorizePermission } = require("../middleware/rolePermissions");
const {
  uploadImage,
  verifyImageContent,
} = require("../middleware/imageUpload.middleware");

const router = express.Router();

router.post(
  "/image",
  protect,
  authorizePermission("assets:upload"),
  uploadImage,
  verifyImageContent,
  (req, res) => {
    res.status(201).json({
      success: true,
      message: "Image uploaded successfully",
      data: { url: req.file.publicUrl },
    });
  },
);

module.exports = router;
