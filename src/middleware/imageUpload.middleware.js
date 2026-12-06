const crypto = require("crypto");
const fs = require("fs");
const multer = require("multer");
const uploadDirectory = require("../../config/uploadDirectory");
const imageTypes = {
  "image/jpeg": { extension: ".jpg", signature: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  "image/png": { extension: ".png", signature: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/gif": { extension: ".gif", signature: (buffer) => buffer.toString("ascii", 0, 3) === "GIF" },
  "image/webp": { extension: ".webp", signature: (buffer) => buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP" },
};

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, uploadDirectory),
  filename: (_req, file, callback) => {
    const imageType = imageTypes[file.mimetype];
    callback(null, `${crypto.randomBytes(16).toString("hex")}${imageType.extension}`);
  },
});

const receiveImage = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter: (_req, file, callback) => {
    if (!imageTypes[file.mimetype]) {
      const error = new Error("Only JPEG, PNG, GIF, and WebP images are allowed");
      error.status = 400;
      callback(error);
      return;
    }

    callback(null, true);
  },
}).single("image");

const uploadImage = (req, res, next) => {
  receiveImage(req, res, (error) => {
    if (error) return next(error);
    if (!req.file) {
      const missingFileError = new Error("An image file is required");
      missingFileError.status = 400;
      return next(missingFileError);
    }
    next();
  });
};

const verifyImageContent = async (req, res, next) => {
  try {
    const handle = await fs.promises.open(req.file.path, "r");
    const header = Buffer.alloc(12);
    let bytesRead;
    try {
      ({ bytesRead } = await handle.read(header, 0, header.length, 0));
    } finally {
      await handle.close();
    }

    const imageType = imageTypes[req.file.mimetype];
    if (bytesRead < 12 || !imageType.signature(header)) {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({
        success: false,
        message: "Uploaded file content is not a valid supported image",
      });
    }

    req.file.publicUrl = `${req.protocol}://${req.get("host")}/upload/${req.file.filename}`;
    next();
  } catch (error) {
    if (req.file?.path) {
      try {
        await fs.promises.unlink(req.file.path);
      } catch (cleanupError) {
        console.error("Failed to remove invalid uploaded image:", cleanupError);
      }
    }
    next(error);
  }
};

module.exports = { uploadImage, verifyImageContent };
