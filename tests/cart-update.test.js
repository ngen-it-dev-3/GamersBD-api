const assert = require("node:assert/strict");
const { test } = require("node:test");
const Cart = require("../src/models/Cart");
const Product = require("../src/models/Product");
const { updateCartItem } = require("../src/controllers/cart.controller");

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("updates cart quantity using the route item id", async () => {
  const originalFindOne = Cart.findOne;
  const originalFindById = Product.findById;
  const itemId = "64b000000000000000000001";
  const productId = "64b000000000000000000002";
  const product = { _id: productId, price: 100, stock: 5, variants: [] };
  const item = { _id: itemId, product: productId, quantity: 1, variantId: null };
  const cart = {
    _id: "64b000000000000000000003",
    items: [item],
    async save() {},
    async populate() {
      item.product = product;
    },
  };
  Cart.findOne = async () => cart;
  Product.findById = async () => product;

  try {
    const response = createResponse();
    await updateCartItem(
      {
        body: { quantity: 2 },
        params: { itemId },
        user: { _id: "64b000000000000000000004" },
      },
      response,
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(item.quantity, 2);
    assert.equal(response.body.cart.totalItems, 2);
    assert.equal(response.body.cart.subtotal, 200);
  } finally {
    Cart.findOne = originalFindOne;
    Product.findById = originalFindById;
  }
});
