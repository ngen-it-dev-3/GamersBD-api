const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema(
  {
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    actorName: { type: String, required: true },
    actorEmail: { type: String, required: true },
    action: {
      type: String,
      required: true,
      enum: ["product.created", "product.updated"],
    },
    entityType: { type: String, required: true, enum: ["product"] },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    entityName: { type: String, required: true },
    changes: [
      {
        field: { type: String, required: true },
        before: { type: mongoose.Schema.Types.Mixed, default: null },
        after: { type: mongoose.Schema.Types.Mixed, default: null },
      },
    ],
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
