const path = require("path");

module.exports = path.resolve(
  process.env.UPLOAD_DIR || path.resolve(__dirname, "..", "upload"),
);
