const assert = require("node:assert/strict");
const { test } = require("node:test");
const geoip = require("geoip-country");
const Category = require("../src/models/Category");
const Product = require("../src/models/Product");
const UserTracking = require("../src/models/UserTracking");
const Wishlist = require("../src/models/Wishlist");
const Cart = require("../src/models/Cart");
const {
  deleteTrackingData,
  getCustomerJourneyByUser,
  recordEvent,
  updateConsent,
} = require("../src/controllers/tracking.controller");
const {
  TRACKING_CONSENT_VERSION,
  isKidsTrackingContext,
  isValidBrowserId,
} = require("../src/services/trackingPolicy");

const browserId = "2fc2bf0a-e889-4ad3-9bc5-8e4a449aa783";
const productId = "0123456789abcdef01234567";

const createResponse = () => ({
  statusCode: 200,
  body: null,
  ended: false,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
  end() {
    this.ended = true;
    return this;
  },
});

test("tracking policy validates UUID v4 and recognizes Kids routes/categories", () => {
  assert.equal(isValidBrowserId(browserId), true);
  assert.equal(isValidBrowserId("not-a-uuid"), false);
  assert.equal(isKidsTrackingContext({ pathname: "/category/kids-zone" }), true);
  assert.equal(isKidsTrackingContext({ categorySlug: "kids-toys" }), true);
  assert.equal(isKidsTrackingContext({ pathname: "/gaming" }), false);
});

test("tracking consent creates an anonymous record or deletes it when disabled", async () => {
  const originalFindOneAndUpdate = UserTracking.findOneAndUpdate;
  const originalDeleteOne = UserTracking.deleteOne;
  const originalCategoryFindOne = Category.findOne;
  const originalCategoryFindById = Category.findById;
  let saved;
  let deleted;
  UserTracking.findOneAndUpdate = async (...args) => {
    saved = args;
    return {};
  };
  UserTracking.deleteOne = async (filter) => {
    deleted = filter;
    return { deletedCount: 1 };
  };
  Category.findOne = () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: "nested-category-id" }),
  });
  Category.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ slug: "kids-zone", parent: null }),
  });

  try {
    const staleConsentResponse = createResponse();
    await updateConsent(
      { body: { browserId, consent: true, pathname: "/gaming" } },
      staleConsentResponse,
    );
    assert.equal(staleConsentResponse.statusCode, 400);

    const enabledResponse = createResponse();
    await updateConsent(
      {
        body: {
          browserId,
          consent: true,
          consentVersion: TRACKING_CONSENT_VERSION,
          pathname: "/gaming",
        },
      },
      enabledResponse,
    );
    assert.equal(enabledResponse.body.trackingEnabled, true);
    assert.deepEqual(saved[0], { browserId });
    assert.equal(saved[1].$set.consentVersion, TRACKING_CONSENT_VERSION);

    const disabledResponse = createResponse();
    await updateConsent(
      { body: { browserId, consent: false } },
      disabledResponse,
    );
    assert.equal(disabledResponse.body.trackingEnabled, false);
    assert.deepEqual(deleted, { browserId });

    const kidsResponse = createResponse();
    await updateConsent(
      {
        body: {
          browserId,
          consent: true,
          consentVersion: TRACKING_CONSENT_VERSION,
          pathname: "/product/123",
          categorySlug: "stem-toys",
        },
      },
      kidsResponse,
    );
    assert.equal(kidsResponse.body.trackingEnabled, false);
    assert.deepEqual(deleted, { browserId });
  } finally {
    UserTracking.findOneAndUpdate = originalFindOneAndUpdate;
    UserTracking.deleteOne = originalDeleteOne;
    Category.findOne = originalCategoryFindOne;
    Category.findById = originalCategoryFindById;
  }
});

test("event recording requires consent and caps stored history", async () => {
  const originalFindOne = UserTracking.findOne;
  const originalUpdateOne = UserTracking.updateOne;
  const originalProductFindById = Product.findById;
  const originalCategoryFindById = Category.findById;
  const originalGeoipLookup = geoip.lookup;
  let update;
  UserTracking.findOne = () => ({
    select: async () => null,
  });
  const deniedResponse = createResponse();
  await recordEvent(
    {
      body: {
        browserId,
        eventType: "product_view",
        store: "gaming",
        productId,
        pathname: "/gaming",
      },
    },
    deniedResponse,
  );
  assert.equal(deniedResponse.statusCode, 403);

  UserTracking.findOne = () => ({
    select: async () => ({ _id: "tracking-id", consentVersion: 1 }),
  });
  const staleConsentResponse = createResponse();
  await recordEvent(
    {
      body: {
        browserId,
        eventType: "product_view",
        store: "gaming",
        productId,
        pathname: "/gaming",
      },
    },
    staleConsentResponse,
  );
  assert.equal(staleConsentResponse.statusCode, 403);

  UserTracking.findOne = () => ({
    select: async () => ({
      _id: "tracking-id",
      consentVersion: TRACKING_CONSENT_VERSION,
    }),
  });
  geoip.lookup = () => ({ country: "BD", name: "Bangladesh" });
  Product.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ category: "gaming-category-id" }),
  });
  Category.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ slug: "gaming", parent: null }),
  });
  UserTracking.updateOne = async (...args) => {
    update = args;
    return { modifiedCount: 1 };
  };

  try {
    const acceptedResponse = createResponse();
    await recordEvent(
      {
        body: {
          browserId,
          eventType: "product_view",
          store: "gaming",
          productId,
          pathname: "/gaming",
          clientTimeZone: "Asia/Dhaka",
        },
        ip: "203.0.113.10",
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        },
      },
      acceptedResponse,
    );
    assert.equal(acceptedResponse.statusCode, 201);
    assert.equal(update[1].$push.events.$slice, -500);
    assert.equal(update[1].$push.events.$each[0].productId, productId);
    const { lastSeenAt, ...clientDetails } = update[1].$set.clientDetails;
    assert.deepEqual(clientDetails, {
      browserName: "Google Chrome",
      ipAddress: "203.0.113.10",
      location: { countryName: "Bangladesh", countryCode: "BD" },
      timeZone: "Asia/Dhaka",
    });
    assert.ok(lastSeenAt instanceof Date);
  } finally {
    UserTracking.findOne = originalFindOne;
    UserTracking.updateOne = originalUpdateOne;
    Product.findById = originalProductFindById;
    Category.findById = originalCategoryFindById;
    geoip.lookup = originalGeoipLookup;
  }
});

test("Kids product data is rejected by the server even when the caller says gaming", async () => {
  const originals = {
    productFindById: Product.findById,
    categoryFindById: Category.findById,
    trackingFindOne: UserTracking.findOne,
    trackingUpdateOne: UserTracking.updateOne,
  };
  let eventWritten = false;
  Product.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ category: "kids-category-id" }),
  });
  Category.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ slug: "kids-zone", parent: null }),
  });
  UserTracking.findOne = () => {
    return {
      select: async () => ({
        _id: "tracking-id",
        consentVersion: TRACKING_CONSENT_VERSION,
      }),
    };
  };
  UserTracking.updateOne = async () => {
    eventWritten = true;
  };

  try {
    const response = createResponse();
    await recordEvent(
      {
        body: {
          browserId,
          eventType: "product_view",
          store: "gaming",
          productId,
          pathname: "/gaming",
        },
      },
      response,
    );
    assert.equal(response.statusCode, 204);
    assert.equal(response.ended, true);
    assert.equal(eventWritten, false);
  } finally {
    Product.findById = originals.productFindById;
    Category.findById = originals.categoryFindById;
    UserTracking.findOne = originals.trackingFindOne;
    UserTracking.updateOne = originals.trackingUpdateOne;
  }
});

test("tracking deletion validates browser ID and removes saved data", async () => {
  const originalDeleteOne = UserTracking.deleteOne;
  let deleted;
  UserTracking.deleteOne = async (filter) => {
    deleted = filter;
    return { deletedCount: 1 };
  };
  try {
    const invalidResponse = createResponse();
    await deleteTrackingData({ params: { browserId: "invalid" } }, invalidResponse);
    assert.equal(invalidResponse.statusCode, 400);

    const response = createResponse();
    await deleteTrackingData({ params: { browserId } }, response);
    assert.deepEqual(deleted, { browserId });
    assert.equal(response.body.trackingDataDeleted, true);
  } finally {
    UserTracking.deleteOne = originalDeleteOne;
  }
});

test("customer journey includes product names for tracked product IDs", async () => {
  const originalTrackingFindOne = UserTracking.findOne;
  const originalProductFind = Product.find;
  const originalWishlistFindOne = Wishlist.findOne;
  const originalCartFindOne = Cart.findOne;
  let productFilter;
  UserTracking.findOne = () => ({
    select() {
      return this;
    },
    lean: async () => ({
      browserId,
      consentedAt: new Date("2025-01-01T00:00:00Z"),
      updatedAt: new Date("2025-01-02T00:00:00Z"),
      clientDetails: {
        browserName: "Google Chrome",
        ipAddress: "203.0.113.10",
        location: { countryName: "Bangladesh", countryCode: "BD" },
        timeZone: "Asia/Dhaka",
      },
      events: [
        { eventType: "product_view", productId, occurredAt: new Date("2025-01-01T01:00:00Z") },
        { eventType: "cart_add", productId: "abcdefabcdefabcdefabcdef", occurredAt: new Date("2025-01-01T02:00:00Z") },
      ],
    }),
  });
  Product.find = (filter) => {
    productFilter = filter;
    return {
      select() {
        return this;
      },
      lean: async () => [
        {
          _id: productId,
          name: "Gaming Controller",
          images: ["/uploads/controller.webp"],
        },
      ],
    };
  };
  Wishlist.findOne = () => ({
    select() {
      return this;
    },
    populate() {
      return this;
    },
    lean: async () => ({
      items: [
        {
          _id: "wishlist-item-id",
          product: {
            _id: productId,
            name: "Gaming Controller",
            images: ["/uploads/controller.webp"],
          },
          addedAt: new Date("2025-01-01T03:00:00Z"),
        },
        {
          _id: "wishlist-item-id-2",
          product: {
            _id: "abcdefabcdefabcdefabcdef",
            name: "Gaming Headset",
            mainImage: "/uploads/headset.webp",
          },
        },
      ],
    }),
  });
  Cart.findOne = () => ({
    select() {
      return this;
    },
    populate() {
      return this;
    },
    lean: async () => ({
      items: [
        {
          _id: "cart-item-id",
          product: {
            _id: productId,
            name: "Gaming Controller",
            images: ["/uploads/controller.webp"],
          },
          quantity: 2,
          addedAt: new Date("2025-01-01T04:00:00Z"),
        },
      ],
    }),
  });

  try {
    const response = createResponse();
    await getCustomerJourneyByUser(
      { params: { userId: "abcdefabcdefabcdefabcdef" } },
      response,
    );
    assert.deepEqual(productFilter._id.$in, [productId, "abcdefabcdefabcdefabcdef"]);
    assert.equal(response.body.journey.events[0].productName, "Gaming Controller");
    assert.equal(
      response.body.journey.events[0].productImage,
      "/uploads/controller.webp",
    );
    assert.equal(response.body.journey.events[1].productName, null);
    assert.equal(
      response.body.journey.clientDetails.location.countryName,
      "Bangladesh",
    );
    assert.equal(response.body.journey.wishlistItems.length, 2);
    assert.equal(
      response.body.journey.wishlistItems[1].image,
      "/uploads/headset.webp",
    );
    assert.deepEqual(response.body.journey.cartItems[0], {
      id: "cart-item-id",
      productId,
      name: "Gaming Controller",
      image: "/uploads/controller.webp",
      quantity: 2,
      addedAt: new Date("2025-01-01T04:00:00Z"),
    });
  } finally {
    UserTracking.findOne = originalTrackingFindOne;
    Product.find = originalProductFind;
    Wishlist.findOne = originalWishlistFindOne;
    Cart.findOne = originalCartFindOne;
  }
});
