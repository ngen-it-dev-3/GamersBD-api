const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DAMAGE_REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;

const isValidDate = (date) => date instanceof Date && !Number.isNaN(date.getTime());

const addMonths = (date, months) => {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
};

const addBusinessDays = (date, days) => {
  const result = new Date(date);
  let added = 0;
  while (added < days) {
    result.setUTCDate(result.getUTCDate() + 1);
    if (result.getUTCDay() !== 0 && result.getUTCDay() !== 6) added += 1;
  }
  return result;
};

const countElapsedBusinessDays = (startDate, endDate) => {
  if (!isValidDate(startDate) || !isValidDate(endDate) || endDate < startDate) return 0;
  const cursor = new Date(startDate);
  let elapsed = 0;
  while (true) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (cursor > endDate) break;
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) elapsed += 1;
  }
  return elapsed;
};

const getReturnEligibility = ({
  product,
  deliveredAt,
  reason,
  unusedOriginalPackaging = false,
  productOpened = false,
  now = new Date(),
}) => {
  if (!isValidDate(deliveredAt)) {
    return { eligible: false, reason: "A delivery date is required before requesting a return." };
  }
  if (!product || product.returnable === false || product.isFinalSale) {
    return { eligible: false, reason: "This product is marked as final sale or non-returnable." };
  }
  if (product.isPerishable) {
    return { eligible: false, reason: "Perishable products are excluded from returns." };
  }
  if (product.isHygieneProduct && productOpened) {
    return { eligible: false, reason: "Opened or used hygiene products are excluded from returns." };
  }
  if (reason === "changed_mind" && productOpened) {
    return { eligible: false, reason: "Changed-mind returns require an unused product." };
  }
  if (product.expiresAt) {
    const expiresAt = new Date(product.expiresAt);
    expiresAt.setUTCHours(23, 59, 59, 999);
    if (expiresAt < now) {
      return { eligible: false, reason: "Expired products are not eligible for return." };
    }
  }
  const elapsed = now.getTime() - deliveredAt.getTime();
  if (elapsed < 0 || elapsed > RETURN_WINDOW_MS) {
    return { eligible: false, reason: "Return requests must be made within 7 days of delivery." };
  }
  if (reason === "damaged_on_delivery" || reason === "wrong_item") {
    if (elapsed > DAMAGE_REPORT_WINDOW_MS) {
      return { eligible: false, reason: "Damage or wrong-item reports must be made within 24 hours of delivery." };
    }
  } else if (reason === "changed_mind" && !unusedOriginalPackaging) {
    return { eligible: false, reason: "Changed-mind returns require the unused product and original packaging, tags, and invoice." };
  }
  return { eligible: true, reason: null };
};

const getWarrantyEligibility = ({ product, deliveredAt, now = new Date() }) => {
  const warrantyMonths = Number(product && product.warrantyMonths) || 0;
  if (!isValidDate(deliveredAt) || warrantyMonths <= 0) {
    return { eligible: false, reason: "This product does not have an active warranty." };
  }
  const warrantyEndsAt = addMonths(deliveredAt, warrantyMonths);
  if (now < deliveredAt || now > warrantyEndsAt) {
    return { eligible: false, reason: "The product-specific warranty period has expired." };
  }
  return { eligible: true, reason: null, warrantyEndsAt };
};

module.exports = {
  addBusinessDays,
  countElapsedBusinessDays,
  getReturnEligibility,
  getWarrantyEligibility,
};
