const assert = require("node:assert/strict");
const { test } = require("node:test");
const Order = require("../src/models/Order");
const {
  trackAdminOrderByNumber,
  trackOrderByNumber,
} = require("../src/controllers/order.controller");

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

const createOrderQuery = (order, queryCalls) => ({
  populate(path, fields) {
    queryCalls.push(["populate", path, fields]);
    return this;
  },
  select(fields) {
    queryCalls.push(["select", fields]);
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(order).then(resolve, reject);
  },
});

test("public order tracking accepts only the order number and returns status-only data", async () => {
  const originalFindOne = Order.findOne;
  const queryCalls = [];
  const privateOrderData = {
    orderNumber: "ORD-260101-1234",
    status: "shipped",
    createdAt: "2026-01-01T10:00:00.000Z",
    updatedAt: "2026-01-02T10:00:00.000Z",
    statusHistory: [{
      status: "shipped",
      updatedAt: "2026-01-02T10:00:00.000Z",
      note: "Private internal note",
    }],
    shippingAddress: { name: "Buyer", street: "Private address" },
    total: 2500,
    payment: { method: "card" },
    user: { email: "buyer@example.com" },
    items: [{ product: "private-product-id" }],
  };
  Order.findOne = (filter) => {
    assert.deepEqual(filter, { orderNumber: "ORD-260101-1234" });
    return createOrderQuery(privateOrderData, queryCalls);
  };

  try {
    const missingOrderNumber = createResponse();
    await trackOrderByNumber(
      { query: {} },
      missingOrderNumber,
    );
    assert.equal(missingOrderNumber.statusCode, 400);
    assert.deepEqual(queryCalls, []);

    const response = createResponse();
    await trackOrderByNumber(
      { query: { orderNumber: "ord-260101-1234" } },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(queryCalls, [
      ["select", "orderNumber status createdAt updatedAt statusHistory"],
    ]);
    assert.deepEqual(response.body.order, {
      orderNumber: privateOrderData.orderNumber,
      status: privateOrderData.status,
      createdAt: privateOrderData.createdAt,
      updatedAt: privateOrderData.updatedAt,
      statusHistory: [{
        status: "shipped",
        updatedAt: "2026-01-02T10:00:00.000Z",
      }],
    });
  } finally {
    Order.findOne = originalFindOne;
  }
});

test("admin order tracking looks up by order number without returning email", async () => {
  const originalFindOne = Order.findOne;
  const queryCalls = [];
  Order.findOne = (filter) => {
    assert.deepEqual(filter, { orderNumber: "ORD-2" });
    return createOrderQuery(
      { orderNumber: "ORD-2", user: { name: "Buyer", phone: "0123" } },
      queryCalls,
    );
  };

  try {
    const response = createResponse();
    await trackAdminOrderByNumber(
      { params: { orderNumber: "ord-2" } },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(queryCalls, [
      ["populate", "user", "name phone"],
      ["populate", "items.product", "name price images"],
    ]);
    assert.equal(response.body.order.user.email, undefined);
  } finally {
    Order.findOne = originalFindOne;
  }
});
