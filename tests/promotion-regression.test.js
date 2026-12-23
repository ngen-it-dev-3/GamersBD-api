const assert = require("node:assert/strict");
const test = require("node:test");
const {
  calculatePromotionPrice,
  isValidBannerImage,
  restoreProductPricing,
  slugify,
  validatePromotionInput,
} = require("../src/controllers/promotion.controller");

const validInput = {
  title: "Gaming Weekend",
  discountType: "percentage",
  discountValue: 20,
  products: ["507f1f77bcf86cd799439011"],
};

test("campaign discounts calculate a lower, rounded product price", () => {
  assert.equal(calculatePromotionPrice(1000, "percentage", 20), 800);
  assert.equal(calculatePromotionPrice(1000, "fixed", 125.25), 874.75);
  assert.equal(calculatePromotionPrice(100, "fixed", 100), null);
  assert.equal(calculatePromotionPrice(100, "percentage", 100), null);
});

test("promotion validation accepts products and normalizes the public URL", () => {
  const result = validatePromotionInput(validInput);
  assert.equal(typeof result, "object");
  assert.equal(result.slug, "gaming-weekend");
  assert.deepEqual(result.products, validInput.products);
  assert.equal(slugify("  Fitness & Fun  "), "fitness-fun");
});

test("promotion validation rejects duplicate products and unsafe banner URLs", () => {
  assert.match(
    validatePromotionInput({
      ...validInput,
      products: [...validInput.products, ...validInput.products],
    }),
    /only be selected once/,
  );
  assert.match(
    validatePromotionInput({ ...validInput, bannerImage: "javascript:alert(1)" }),
    /Banner image/,
  );
  assert.equal(isValidBannerImage("//attacker.example/banner.png"), false);
  assert.equal(isValidBannerImage("/upload/campaign-banner.png"), true);
});

test("deactivation restores previous product and variant sale prices only for its campaign", () => {
  const product = {
    _id: "product-1",
    activePromotion: "campaign-1",
    discountPrice: 700,
    isOnSale: true,
    variants: [{ _id: "variant-1", discountPrice: 600 }],
    set(key, value) {
      this[key] = value;
    },
  };
  const snapshot = {
    productId: "product-1",
    discountPrice: 850,
    isOnSale: true,
    variants: [{ variantId: "variant-1", discountPrice: 800 }],
  };

  assert.equal(restoreProductPricing(product, snapshot, "campaign-1"), true);
  assert.equal(product.discountPrice, 850);
  assert.equal(product.variants[0].discountPrice, 800);
  assert.equal(product.activePromotion, null);
  assert.equal(restoreProductPricing(product, snapshot, "campaign-2"), false);
});
