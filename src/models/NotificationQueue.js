const mongoose = require("mongoose");

const notificationQueueSchema = new mongoose.Schema(
  {
    channel: { type: String, enum: ["email", "push"], required: true },
    recipient: { type: mongoose.Schema.Types.Mixed, required: true },
    recipientHash: { type: String, required: true, index: true },
    category: {
      type: String,
      enum: ["transactional", "promotional"],
      required: true,
    },
    type: { type: String, required: true, maxlength: 80 },
    dedupeKey: { type: String, required: true, maxlength: 200 },
    subject: { type: String, maxlength: 200 },
    html: { type: String, maxlength: 200000 },
    payload: { type: mongoose.Schema.Types.Mixed },
    scheduledAt: { type: Date, default: Date.now, index: true },
    quotaDateKey: { type: String },
    status: {
      type: String,
      enum: ["queued", "processing", "sent", "failed", "cancelled"],
      default: "queued",
      index: true,
    },
    attempts: { type: Number, default: 0, min: 0 },
    lockedAt: { type: Date },
    sentAt: { type: Date },
    lastError: { type: String, maxlength: 1000 },
  },
  { timestamps: true },
);

notificationQueueSchema.index(
  { channel: 1, recipientHash: 1, dedupeKey: 1 },
  { unique: true },
);
notificationQueueSchema.index({ status: 1, scheduledAt: 1, createdAt: 1 });
notificationQueueSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 },
);

module.exports = mongoose.model("NotificationQueue", notificationQueueSchema);
