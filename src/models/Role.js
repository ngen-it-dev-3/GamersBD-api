const mongoose = require("mongoose");
const { availablePermissions } = require("../config/permissions");

const permissionKeys = availablePermissions.map(({ key }) => key);

const roleSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 240,
      default: "",
    },
    permissions: {
      type: [
        {
          type: String,
          enum: permissionKeys,
        },
      ],
      default: [],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Role", roleSchema);
