const HomeSettings = require("../models/HomeSettings");

const collectInlineImages = (value, images = []) => {
  if (typeof value === "string" && value.startsWith("data:image/")) {
    images.push(value);
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectInlineImages(item, images));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectInlineImages(item, images));
  }
  return images;
};

const rejectNewInlineImages = async (req, res, next) => {
  try {
    const incomingImages = collectInlineImages(req.body);
    if (incomingImages.length === 0) return next();

    const settings = await HomeSettings.findOne().lean();
    const existingImages = new Set(collectInlineImages(settings));
    if (incomingImages.some((image) => !existingImages.has(image))) {
      return res.status(400).json({
        success: false,
        message: "Upload image files using multipart/form-data",
      });
    }

    next();
  } catch (error) {
    next(error);
  }
};

module.exports = rejectNewInlineImages;
