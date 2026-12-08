const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  releaseProductStock,
  reserveProductStock,
  resolveProductSelection,
} = require("../src/services/productInventory");

test("product selection requires an active variant and uses its price and inventory", () => {
  const product = {
    price: 1000,
    discountPrice: 900,
    stock: 7,
    variants: [
      {
        _id: "variant-black",
        sku: "BLACK",
        attributes: { Color: "Black" },
        price: 1200,
        discountPrice: 1100,
        stock: 2,
        isActive: { $ne: false },
      },
      {
        _id: "variant-white",
        stock: 5,
        isActive: false,
      },
    ],
  };

  assert.throws(
    () => resolveProductSelection(product),
    /Choose a product variant/,
  );
  assert.throws(
    () => resolveProductSelection(product, "variant-white"),
    /unavailable/,
  );
  assert.deepEqual(
    resolveProductSelection(product, "variant-black"),
    {
      variant: product.variants[0],
      price: 1100,
      stock: 2,
    },
  );
});

test("products without variants keep their existing price and stock behavior", () => {
  assert.deepEqual(
    resolveProductSelection({
      price: 1000,
      discountPrice: 850,
      stock: 4,
      variants: [],
    }),
    { variant: null, price: 850, stock: 4 },
  );
});

test("inventory reservation and release adjust the selected variant and aggregate stock", async () => {
  const calls = [];
  const productModel = {
    findOneAndUpdate: async (...args) => {
      calls.push(args);
      return { _id: "product-1" };
    },
  };
  const item = {
    product: "product-1",
    variantId: "variant-1",
    quantity: 2,
  };
  const session = { id: "session" };

  await reserveProductStock(productModel, item, session);
  await releaseProductStock(productModel, item, session);

  assert.deepEqual(calls[0], [
    {
      _id: "product-1",
      isActive: true,
      variants: {
        $elemMatch: {
          _id: "variant-1",
          isActive: { $ne: false },
          stock: { $gte: 2 },
        },
      },
    },
    {
      $inc: {
        stock: -2,
        soldCount: 2,
        "variants.$.stock": -2,
      },
    },
    { new: false, session },
  ]);
  assert.deepEqual(calls[1], [
    { _id: "product-1", "variants._id": "variant-1" },
    {
      $inc: {
        stock: 2,
        soldCount: -2,
        "variants.$.stock": 2,
      },
    },
    { session },
  ]);
});
