const mongoose = require("mongoose");

const notificationQuotaSchema = new mongoose.Schema(
  {
    recipientHash: { type: String, required: true },
    channel: { type: String, enum: ["email", "push"], required: true },
    dateKey: { type: String, required: true },
    notificationIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "NotificationQueue" }],
      default: [],
    },
  },
  { timestamps: true },
);

notificationQuotaSchema.index(
  { recipientHash: 1, channel: 1, dateKey: 1 },
  { unique: true },
);
notificationQuotaSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 3 * 24 * 60 * 60 },
);

module.exports = mongoose.model("NotificationQuota", notificationQuotaSchema);
