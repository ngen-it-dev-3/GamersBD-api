const KIDS_SLUGS = new Set(["kids", "kids-zone", "kid-zone"]);
const TRACKING_CONSENT_VERSION = 3;

const isKidsTrackingContext = ({ store, categorySlug, pathname } = {}) => {
  if (String(store || "").toLowerCase() === "kids") return true;

  const slug = String(categorySlug || "").toLowerCase();
  if (KIDS_SLUGS.has(slug) || slug.startsWith("kids-")) return true;

  const path = String(pathname || "").toLowerCase();
  return /(^|\/)(kids-zone|kid-zone|kids)(\/|$)/.test(path);
};

const isValidBrowserId = (browserId) =>
  typeof browserId === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    browserId,
  );

module.exports = {
  TRACKING_CONSENT_VERSION,
  isKidsTrackingContext,
  isValidBrowserId,
};
