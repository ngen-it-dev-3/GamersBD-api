const AuditLog = require("../models/AuditLog");
const { isDeepStrictEqual } = require("node:util");

const AUDITED_PRODUCT_FIELDS = ["price", "discountPrice", "stock", "variants"];

const getProductChanges = (before, after) =>
  AUDITED_PRODUCT_FIELDS.filter(
    (field) => !isDeepStrictEqual(before?.[field] ?? null, after?.[field] ?? null),
  ).map((field) => ({
    field,
    before: before?.[field] ?? null,
    after: after?.[field] ?? null,
  }));

const recordProductAudit = async ({ actor, action, before, after }) => {
  const changes =
    action === "product.created"
      ? AUDITED_PRODUCT_FIELDS.map((field) => ({
          field,
          before: null,
          after: after?.[field] ?? null,
        }))
      : getProductChanges(before, after);

  if (action !== "product.created" && changes.length === 0) return null;

  return AuditLog.create({
    actor: actor._id,
    actorName: actor.name,
    actorEmail: actor.email,
    action,
    entityType: "product",
    entityId: after._id,
    entityName: after.name,
    changes,
  });
};

module.exports = { getProductChanges, recordProductAudit };
