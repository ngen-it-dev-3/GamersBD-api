const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildUpdatedOrderItems,
  calculateOrderTotals,
} = require("../src/utils/orderEdit.utils");

test("builds item edits while preserving historical item data", () => {
  const items = [
    { _id: "item-1", product: "product-1", quantity: 2, priceAtTime: 125 },
    { _id: "item-2", product: "product-2", quantity: 1, priceAtTime: 50 },
  ];

  const updated = buildUpdatedOrderItems(items, [
    { itemId: "item-1", quantity: 3 },
    { itemId: "item-2", quantity: 0 },
  ]);

  assert.equal(updated.length, 1);
  assert.equal(updated[0].product, "product-1");
  assert.equal(updated[0].priceAtTime, 125);
  assert.equal(updated[0].quantity, 3);
});

test("rejects edits that remove every item or contain invalid quantities", () => {
  const items = [{ _id: "item-1", quantity: 1, priceAtTime: 100 }];

  assert.throws(
    () => buildUpdatedOrderItems(items, [{ itemId: "item-1", quantity: 0 }]),
    { statusCode: 400, message: "An order must contain at least one item" },
  );
  assert.throws(
    () => buildUpdatedOrderItems(items, [{ itemId: "item-1", quantity: -1 }]),
    { statusCode: 400, message: "Order items contain an invalid item or quantity" },
  );
});

test("recalculates shipping, tax, discount, and total from edited quantities", () => {
  const totals = calculateOrderTotals(
    [{ priceAtTime: 6000, quantity: 2 }],
    500,
  );

  assert.deepEqual(totals, {
    subtotal: 12000,
    shippingCost: 0,
    tax: 1200,
    discount: 500,
    total: 12700,
  });
});
