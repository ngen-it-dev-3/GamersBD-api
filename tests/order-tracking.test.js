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

const createOrderQuery = (order, populatedFields) => ({
  populate(path, fields) {
    populatedFields.push([path, fields]);
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(order).then(resolve, reject);
  },
});

test("public order tracking requires the matching account email", async () => {
  const originalFindOne = Order.findOne;
  let queriedOrder;
  const populatedFields = [];
  Order.findOne = () => createOrderQuery(
    { user: { email: "buyer@example.com" } },
    populatedFields,
  );

  try {
    const missingEmail = createResponse();
    await trackOrderByNumber(
      { query: { orderNumber: "ORD-1" } },
      missingEmail,
    );
    assert.equal(missingEmail.statusCode, 400);

    const wrongEmail = createResponse();
    await trackOrderByNumber(
      { query: { orderNumber: "ORD-1", email: "other@example.com" } },
      wrongEmail,
    );
    assert.equal(wrongEmail.statusCode, 404);
    assert.equal(wrongEmail.body.order, undefined);

    const matchingEmail = createResponse();
    await trackOrderByNumber(
      { query: { orderNumber: "ord-1", email: " BUYER@example.com " } },
      matchingEmail,
    );
    assert.equal(matchingEmail.statusCode, 200);
    assert.deepEqual(populatedFields[0], ["user", "name email phone"]);
    queriedOrder = matchingEmail.body.order;
    assert.equal(queriedOrder.user.email, "buyer@example.com");
  } finally {
    Order.findOne = originalFindOne;
  }
});

test("admin order tracking looks up by order number without returning email", async () => {
  const originalFindOne = Order.findOne;
  const populatedFields = [];
  Order.findOne = (filter) => {
    assert.deepEqual(filter, { orderNumber: "ORD-2" });
    return createOrderQuery(
      { orderNumber: "ORD-2", user: { name: "Buyer", phone: "0123" } },
      populatedFields,
    );
  };

  try {
    const response = createResponse();
    await trackAdminOrderByNumber(
      { params: { orderNumber: "ord-2" } },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(populatedFields[0], ["user", "name phone"]);
    assert.equal(response.body.order.user.email, undefined);
  } finally {
    Order.findOne = originalFindOne;
  }
});
