const mongoose = require("mongoose");

const notificationPreferenceSchema = new mongoose.Schema(
  {
    recipientHash: { type: String, required: true },
    channel: { type: String, enum: ["email", "push"], required: true },
    promotionalEnabled: { type: Boolean, default: false },
    unsubscribedAt: { type: Date },
  },
  { timestamps: true },
);

notificationPreferenceSchema.index(
  { recipientHash: 1, channel: 1 },
  { unique: true },
);

module.exports = mongoose.model(
  "NotificationPreference",
  notificationPreferenceSchema,
);
