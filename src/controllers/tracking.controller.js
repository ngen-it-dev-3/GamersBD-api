const UserTracking = require("../models/UserTracking");
const Product = require("../models/Product");
const Category = require("../models/Category");
const mongoose = require("mongoose");
const crypto = require("crypto");
const { isKidsTrackingContext, isValidBrowserId } = require("../services/trackingPolicy");

const TRACKABLE_EVENTS = new Set([
  "product_view",
  "category_visit",
  "compare",
  "wishlist",
  "cart_add",
  "search",
  "page_view",
  "module_click",
  "filter",
  "drawer_dismiss",
  "drawer_save",
  "coupon_copy",
  "coupon_apply",
  "checkout_dropoff",
  "ai_chat",
]);
const TRACKABLE_STORES = new Set(["general", "gaming", "sports", "fitness"]);

const hasKidsAncestor = async (categoryId) => {
  let currentId = categoryId;
  const visited = new Set();
  for (let depth = 0; currentId && depth < 12; depth += 1) {
    const id = String(currentId);
    if (visited.has(id)) return false;
    visited.add(id);
    const category = await Category.findById(currentId)
      .select("slug parent")
      .lean();
    if (!category) return false;
    if (isKidsTrackingContext({ categorySlug: category.slug })) return true;
    currentId = category.parent;
  }
  return false;
};

const isKidsCatalogEvent = async ({ productId, categorySlug }) => {
  if (typeof productId === "string" && mongoose.isValidObjectId(productId)) {
    const product = await Product.findById(productId).select("category").lean();
    if (product && (await hasKidsAncestor(product.category))) return true;
  }

  if (typeof categorySlug === "string") {
    const category = await Category.findOne({ slug: categorySlug })
      .select("_id")
      .lean();
    if (category && (await hasKidsAncestor(category._id))) return true;
  }
  return false;
};

const updateConsent = async (req, res) => {
  try {
    const { browserId, consent, store, categorySlug, pathname } = req.body;
    if (!isValidBrowserId(browserId) || typeof consent !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "A valid browser ID and consent choice are required",
      });
    }

    if (
      !consent ||
      isKidsTrackingContext({ store, categorySlug, pathname }) ||
      (await isKidsCatalogEvent({ categorySlug }))
    ) {
      await UserTracking.deleteOne({ browserId });
      return res.json({ success: true, trackingEnabled: false });
    }

    await UserTracking.findOneAndUpdate(
      { browserId },
      { $setOnInsert: { browserId, consentedAt: new Date(), events: [] } },
      { upsert: true, new: true, runValidators: true },
    );
    return res.json({ success: true, trackingEnabled: true });
  } catch (error) {
    console.error("Tracking consent update failed:", error);
    return res.status(500).json({
      success: false,
      message: "Could not save your tracking choice",
    });
  }
};

const recordEvent = async (req, res) => {
  try {
    const {
      browserId,
      eventType,
      store,
      productId,
      categorySlug,
      pathname,
      metadata,
      userId,
    } = req.body;

    if (
      !isValidBrowserId(browserId) ||
      !TRACKABLE_EVENTS.has(eventType) ||
      !TRACKABLE_STORES.has(store) ||
      (productId !== undefined &&
        (typeof productId !== "string" || !mongoose.isValidObjectId(productId))) ||
      (categorySlug !== undefined && typeof categorySlug !== "string")
      || (pathname !== undefined && typeof pathname !== "string")
      || (metadata !== undefined && (typeof metadata !== "object" || Array.isArray(metadata)))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid tracking event",
      });
    }

    if (isKidsTrackingContext({ store, categorySlug, pathname })) {
      return res.status(204).end();
    }

    const tracking = await UserTracking.findOne({ browserId }).select("_id");
    if (!tracking) {
      return res.status(403).json({
        success: false,
        message: "Tracking requires recorded consent",
      });
    }

    if (await isKidsCatalogEvent({ productId, categorySlug })) {
      return res.status(204).end();
    }

    await UserTracking.updateOne(
      { browserId },
      {
        ...(mongoose.isValidObjectId(userId) ? { $set: { userId } } : {}),
        $push: {
          events: {
            $each: [
              {
                eventType,
                store,
                ...(typeof productId === "string" ? { productId: productId.slice(0, 64) } : {}),
                ...(typeof categorySlug === "string"
                  ? { categorySlug: categorySlug.slice(0, 80) }
                  : {}),
                ...(typeof pathname === "string" ? { pathname: pathname.slice(0, 500) } : {}),
                ...(metadata && typeof metadata === "object"
                  ? {
                      metadata: {
                        ...metadata,
                        ipHash: crypto
                          .createHash("sha256")
                          .update(String(req.ip || "").trim())
                          .digest("hex"),
                      },
                    }
                  : {
                      metadata: {
                        ipHash: crypto
                          .createHash("sha256")
                          .update(String(req.ip || "").trim())
                          .digest("hex"),
                      },
                    }),
              },
            ],
            $slice: -500,
          },
        },
      },
    );

    return res.status(201).json({ success: true });
  } catch (error) {
    console.error("Tracking event could not be recorded:", error);
    return res.status(500).json({
      success: false,
      message: "Could not record this tracking event",
    });
  }
};

const deleteTrackingData = async (req, res) => {
  try {
    const { browserId } = req.params;
    if (!isValidBrowserId(browserId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid browser ID",
      });
    }

    await UserTracking.deleteOne({ browserId });
    return res.json({ success: true, trackingDataDeleted: true });
  } catch (error) {
    console.error("Tracking data deletion failed:", error);
    return res.status(500).json({
      success: false,
      message: "Could not delete tracking data",
    });
  }
};

const getCustomerJourney = async (req, res) => {
  try {
    const { browserId } = req.params;
    if (!isValidBrowserId(browserId)) {
      return res.status(400).json({ success: false, message: "Invalid browser ID" });
    }
    const tracking = await UserTracking.findOne({ browserId })
      .select("browserId consentedAt events updatedAt")
      .lean();
    if (!tracking) {
      return res.status(404).json({ success: false, message: "Customer tracking record not found" });
    }
    const events = (tracking.events || []).sort(
      (left, right) =>
        new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime(),
    );
    const pageViews = events.filter((event) => event.eventType === "page_view");
    return res.json({
      success: true,
      journey: {
        browserId: tracking.browserId,
        consentedAt: tracking.consentedAt,
        lastUpdatedAt: tracking.updatedAt,
        pageTrail: pageViews,
        events,
      },
    });
  } catch (error) {
    console.error("Customer journey lookup failed:", error);
    return res.status(500).json({ success: false, message: "Could not load customer journey" });
  }
};

const getCustomerJourneyByUser = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }
    const tracking = await UserTracking.findOne({ userId: req.params.userId })
      .select("browserId consentedAt events updatedAt")
      .lean();
    if (!tracking) {
      return res.status(404).json({ success: false, message: "Customer tracking record not found" });
    }
    const events = (tracking.events || []).sort(
      (left, right) =>
        new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime(),
    );
    const productIds = [
      ...new Set(
        events
          .map((event) => event.productId)
          .filter((productId) => mongoose.isValidObjectId(productId)),
      ),
    ];
    const products = productIds.length
      ? await Product.find({ _id: { $in: productIds } }).select("name").lean()
      : [];
    const productNames = new Map(
      products.map((product) => [String(product._id), product.name]),
    );
    const eventsWithProductNames = events.map((event) => ({
      ...event,
      productName: productNames.get(String(event.productId)) || null,
    }));
    return res.json({
      success: true,
      journey: {
        browserId: tracking.browserId,
        consentedAt: tracking.consentedAt,
        lastUpdatedAt: tracking.updatedAt,
        pageTrail: eventsWithProductNames.filter(
          (event) => event.eventType === "page_view",
        ),
        events: eventsWithProductNames,
      },
    });
  } catch (error) {
    console.error("Customer journey lookup failed:", error);
    return res.status(500).json({ success: false, message: "Could not load customer journey" });
  }
};

module.exports = {
  deleteTrackingData,
  getCustomerJourney,
  getCustomerJourneyByUser,
  recordEvent,
  updateConsent,
};
