const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");
const Order = require("../src/models/Order");
const Product = require("../src/models/Product");
const Category = require("../src/models/Category");
const { chat } = require("../src/controllers/assistant.controller");
const {
  getCategoryLandingPage,
  updateCategory,
} = require("../src/controllers/category.controller");
const {
  updatePaymentStatus,
  verifyPayment,
} = require("../src/controllers/order.controller");
const {
  bkashCallback,
  createBkashPayment,
  reconcileExpiredBkashOrders,
} = require("../src/controllers/bkash.controller");
const bkashService = require("../src/services/bkash.service");
const { updateAfterSalesRequest } = require("../src/controllers/afterSales.controller");
const {
  calculateRefundAmount,
  getTotalRefundedAmount,
  reconcileApprovedRefunds,
} = require("../src/services/afterSales.refunds");
const {
  availableCouponFilter,
  calculateCouponDiscount,
  validateCouponInput,
} = require("../src/controllers/coupon.controller");
const {
  addBusinessDays,
  countElapsedBusinessDays,
  getReturnEligibility,
  getWarrantyEligibility,
} = require("../src/services/afterSales.policy");

const createResponse = () => ({
  statusCode: 200,
  body: null,
  set() {
    return this;
  },
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("assistant fails closed when the server key is not configured", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const response = createResponse();
    await chat({ body: { message: "Recommend a controller" } }, response);
    assert.equal(response.statusCode, 503);
    assert.equal(response.body.success, false);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("assistant uses active catalog data and returns the server-calculated price", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  const previousFetch = global.fetch;
  const previousFind = Product.find;
  let upstreamBody;
  process.env.GEMINI_API_KEY = "unit-test-key";
  process.env.GEMINI_MODEL = "unit-test-model";
  Product.find = () => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    maxTimeMS() {
      return this;
    },
    lean: async () => [
      {
        name: "Controller",
        sku: "CTRL-1",
        price: 5000,
        discountPrice: 4500,
        currency: "BDT",
        stock: 3,
        availability: "in-stock",
        platform: ["PS5"],
        genre: [],
        shortDescription: "Wireless controller",
      },
    ],
  });
  global.fetch = async (_url, options) => {
    upstreamBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: "Controller costs 4500 BDT." }] } }],
      }),
    };
  };

  try {
    const response = createResponse();
    await chat({ body: { message: "Recommend a controller", history: [] } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.products[0].price, 4500);
    assert.equal(response.body.products[0].stock, 3);
    assert.match(
      upstreamBody.contents.at(-1).parts[0].text,
      /"price":4500/,
    );
  } finally {
    Product.find = previousFind;
    global.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
  }
});

test("unverified payment callback cannot change order state", async () => {
  const response = createResponse();
  await verifyPayment(
    { body: { orderNumber: "ORD-test", status: "success" } },
    response,
  );
  assert.equal(response.statusCode, 503);
  assert.equal(response.body.success, false);
});

test("bKash checkout uses the persisted order amount and returns the provider redirect", async () => {
  const originalIsConfigured = bkashService.isConfigured;
  const originalCreatePayment = bkashService.createPayment;
  const originalFindOne = Order.findOne;
  const originalFindOneAndUpdate = Order.findOneAndUpdate;
  const order = {
    _id: "0123456789abcdef01234567",
    orderNumber: "ORD-TEST-1",
    total: 2750,
    status: "pending",
    payment: {
      method: "bkash",
      status: "pending",
      bkashPaymentId: null,
      bkashCreateInProgress: false,
    },
    save: async () => {},
  };
  let createdPaymentInput;
  bkashService.isConfigured = () => true;
  bkashService.createPayment = async (input) => {
    createdPaymentInput = input;
    return {
      paymentId: "provider-payment-id",
      checkoutUrl: "https://sandbox.payment.bkash.com/pay",
      signature: "provider-signature",
      amount: "2750.00",
      currency: "BDT",
      merchantInvoiceNumber: "ORD-TEST-1",
    };
  };
  Order.findOne = async () => order;
  Order.findOneAndUpdate = async () => order;

  try {
    const response = createResponse();
    await createBkashPayment(
      {
        params: { id: "0123456789abcdef01234567" },
        user: { _id: "user-id" },
      },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(createdPaymentInput, {
      orderNumber: "ORD-TEST-1",
      amount: 2750,
    });
    assert.equal(
      response.body.redirectUrl,
      "https://sandbox.payment.bkash.com/pay",
    );
    assert.equal(order.payment.bkashPaymentId, "provider-payment-id");
  } finally {
    bkashService.isConfigured = originalIsConfigured;
    bkashService.createPayment = originalCreatePayment;
    Order.findOne = originalFindOne;
    Order.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test("bKash success callback confirms only provider-verified order details", async () => {
  const originals = {
    findOne: Order.findOne,
    findOneAndUpdate: Order.findOneAndUpdate,
    executePayment: bkashService.executePayment,
    queryPayment: bkashService.queryPayment,
    getFrontendReturnUrl: bkashService.getFrontendReturnUrl,
  };
  const order = {
    _id: "order-id",
    orderNumber: "ORD-TEST-2",
    total: 3999,
    status: "pending",
    payment: {
      method: "bkash",
      status: "pending",
      bkashPaymentId: "provider-payment-id",
      bkashSignature: "trusted-signature",
    },
  };
  let paymentUpdated = false;
  Order.findOne = async () => order;
  Order.findOneAndUpdate = async (filter, update) => {
    paymentUpdated = true;
    assert.equal(filter["payment.bkashPaymentId"], "provider-payment-id");
    assert.equal(update.$set["payment.status"], "completed");
    return order;
  };
  bkashService.executePayment = async () => ({
    paymentId: "provider-payment-id",
    transactionStatus: "Completed",
    intent: "sale",
    currency: "BDT",
    merchantInvoiceNumber: "ORD-TEST-2",
    amount: "3999.00",
    trxId: "provider-transaction-id",
  });
  bkashService.queryPayment = async () => {
    throw new Error("query should not be needed after verified execute");
  };
  bkashService.getFrontendReturnUrl = (_id, status) => `/return?status=${status}`;

  try {
    let redirectedTo;
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
      redirect(url) {
        redirectedTo = url;
        return this;
      },
    };
    await bkashCallback(
      {
        query: {
          paymentID: "provider-payment-id",
          status: "success",
          signature: "trusted-signature",
        },
      },
      response,
    );
    assert.equal(paymentUpdated, true);
    assert.equal(redirectedTo, "/return?status=success");
  } finally {
    Order.findOne = originals.findOne;
    Order.findOneAndUpdate = originals.findOneAndUpdate;
    bkashService.executePayment = originals.executePayment;
    bkashService.queryPayment = originals.queryPayment;
    bkashService.getFrontendReturnUrl = originals.getFrontendReturnUrl;
  }
});

test("bKash cancel callback never executes a payment or trusts verification alone", async () => {
  const originals = {
    findOne: Order.findOne,
    findOneAndUpdate: Order.findOneAndUpdate,
    executePayment: bkashService.executePayment,
    queryPayment: bkashService.queryPayment,
    getFrontendReturnUrl: bkashService.getFrontendReturnUrl,
  };
  Order.findOne = async () => ({
    _id: "order-id",
    orderNumber: "ORD-TEST-3",
    payment: {
      method: "bkash",
      status: "pending",
      bkashPaymentId: "provider-payment-id",
      bkashSignature: "trusted-signature",
    },
  });
  Order.findOneAndUpdate = async () => {
    throw new Error("cancel callback must not mark payment complete");
  };
  bkashService.executePayment = async () => {
    throw new Error("cancel callback must not execute payment");
  };
  bkashService.queryPayment = async () => ({
    paymentId: "provider-payment-id",
    transactionStatus: "Initiated",
    verificationStatus: "Complete",
  });
  bkashService.getFrontendReturnUrl = (_id, status) => `/return?status=${status}`;

  try {
    const response = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
      redirect(url) {
        this.redirectedTo = url;
        return this;
      },
    };
    await bkashCallback(
      {
        query: {
          paymentID: "provider-payment-id",
          status: "cancel",
          signature: "trusted-signature",
        },
      },
      response,
    );
    assert.equal(response.redirectedTo, "/return?status=pending");
  } finally {
    Order.findOne = originals.findOne;
    Order.findOneAndUpdate = originals.findOneAndUpdate;
    bkashService.executePayment = originals.executePayment;
    bkashService.queryPayment = originals.queryPayment;
    bkashService.getFrontendReturnUrl = originals.getFrontendReturnUrl;
  }
});

test("expired unstarted bKash reservation releases stock once", async () => {
  const mongoose = require("mongoose");
  const originals = {
    find: Order.find,
    findOne: Order.findOne,
    startSession: mongoose.startSession,
    findByIdAndUpdate: Product.findByIdAndUpdate,
  };
  const order = {
    _id: "expired-order",
    status: "pending",
    items: [{ product: "product-id", quantity: 2 }],
    payment: {
      method: "bkash",
      status: "pending",
      bkashPaymentId: null,
      bkashCreateInProgress: false,
      reservationExpiresAt: new Date(Date.now() - 1000),
    },
    statusHistory: [],
    save: async () => {},
  };
  let stockRestoreCount = 0;
  Order.find = () => ({
    sort() {
      return this;
    },
    limit: async () => [order],
  });
  Order.findOne = () => ({
    session: async () => order,
  });
  mongoose.startSession = async () => ({
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  });
  Product.findByIdAndUpdate = async (_id, update) => {
    assert.equal(update.$inc.stock, 2);
    stockRestoreCount += 1;
  };

  try {
    const result = await reconcileExpiredBkashOrders();
    assert.equal(result.released, 1);
    assert.equal(stockRestoreCount, 1);
    assert.equal(order.status, "cancelled");
    assert.equal(order.payment.status, "failed");
    assert.ok(order.stockReleasedAt instanceof Date);
  } finally {
    Order.find = originals.find;
    Order.findOne = originals.findOne;
    mongoose.startSession = originals.startSession;
    Product.findByIdAndUpdate = originals.findByIdAndUpdate;
  }
});

test("coupon discounts respect order minimum, percentage cap, and usage validity", () => {
  assert.equal(
    calculateCouponDiscount(
      { type: "percentage", value: 25, minOrderAmount: 1000, maxDiscount: 300 },
      2000,
    ),
    300,
  );
  assert.equal(
    calculateCouponDiscount(
      { type: "fixed", value: 500, minOrderAmount: 1000, maxDiscount: null },
      400,
    ),
    null,
  );
  assert.equal(
    calculateCouponDiscount(
      { type: "fixed", value: 500, minOrderAmount: 0, maxDiscount: null },
      300,
    ),
    300,
  );
  assert.equal(
    typeof validateCouponInput({
      code: "SAVE",
      type: "percentage",
      value: 101,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
    "string",
  );
  assert.deepEqual(availableCouponFilter("save").code, "SAVE");
});

test("return and warranty policy enforces delivery windows and excluded product types", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");
  const deliveredAt = new Date("2026-12-05T12:00:00.000Z");
  const eligibleProduct = {
    isPerishable: false,
    isHygieneProduct: false,
    isFinalSale: false,
    warrantyMonths: 6,
  };
  assert.equal(
    getReturnEligibility({
      product: eligibleProduct,
      deliveredAt,
      reason: "changed_mind",
      unusedOriginalPackaging: true,
      now,
    }).eligible,
    true,
  );
  assert.equal(
    getReturnEligibility({
      product: { ...eligibleProduct, isFinalSale: true },
      deliveredAt,
      reason: "changed_mind",
      unusedOriginalPackaging: true,
      now,
    }).eligible,
    false,
  );
  assert.equal(
    getReturnEligibility({
      product: eligibleProduct,
      deliveredAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000 - 1),
      reason: "changed_mind",
      unusedOriginalPackaging: true,
      now,
    }).eligible,
    false,
  );
  assert.equal(
    getReturnEligibility({
      product: { ...eligibleProduct, isHygieneProduct: true },
      deliveredAt,
      reason: "changed_mind",
      unusedOriginalPackaging: true,
      productOpened: true,
      now,
    }).eligible,
    false,
  );
  assert.equal(
    getReturnEligibility({
      product: eligibleProduct,
      deliveredAt: new Date(now.getTime() - 25 * 60 * 60 * 1000),
      reason: "wrong_item",
      now,
    }).eligible,
    false,
  );
  assert.equal(
    getWarrantyEligibility({
      product: eligibleProduct,
      deliveredAt,
      now,
    }).eligible,
    true,
  );
  assert.equal(
    getWarrantyEligibility({
      product: { warrantyMonths: 0 },
      deliveredAt,
      now,
    }).eligible,
    false,
  );
});

test("refund deadlines count business days and exclude weekends", () => {
  const approval = new Date("2026-12-04T10:00:00.000Z");
  const initiationWindow = addBusinessDays(approval, 3);
  assert.equal(initiationWindow.toISOString(), "2026-12-09T10:00:00.000Z");
  assert.equal(countElapsedBusinessDays(approval, initiationWindow), 3);
});

test("payment completion records its first transition", async () => {
  const existingFindById = Order.findById;
  const order = {
    payment: { status: "pending" },
    status: "pending",
    statusHistory: [],
    save: async () => {},
  };
  Order.findById = async () => order;
  try {
    const response = createResponse();
    await updatePaymentStatus(
      {
        params: { id: "test-order" },
        body: { paymentStatus: "completed" },
        user: { _id: "test-admin" },
      },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.ok(order.payment.completedAt instanceof Date);
    assert.equal(order.statusHistory.length, 1);
  } finally {
    Order.findById = existingFindById;
  }
});

test("partial item refund is calculated from item price with proportional tax and discount", () => {
  const order = {
    subtotal: 1000,
    discount: 100,
    tax: 100,
    shippingCost: 60,
    total: 1060,
    items: [
      { product: "product-a", quantity: 1, priceAtTime: 400 },
      { product: "product-b", quantity: 1, priceAtTime: 600 },
    ],
    afterSalesRequests: [],
  };
  const request = {
    _id: "request-a",
    items: [{ product: "product-a", quantity: 1 }],
  };

  assert.equal(calculateRefundAmount(order, request), 400);
});

test("final approved item refund caps the cumulative amount at the order total", () => {
  const priorRequest = {
    _id: "request-a",
    type: "return",
    status: "refund_approved",
    refundAmount: 400,
    refundApprovedAt: new Date("2026-01-01"),
    items: [{ product: "product-a", quantity: 1 }],
  };
  const order = {
    subtotal: 1000,
    discount: 100,
    tax: 100,
    shippingCost: 60,
    total: 1060,
    refundedAmount: 400,
    items: [
      { product: "product-a", quantity: 1, priceAtTime: 400 },
      { product: "product-b", quantity: 1, priceAtTime: 600 },
    ],
    afterSalesRequests: [priorRequest],
  };
  const request = {
    _id: "request-b",
    items: [{ product: "product-b", quantity: 1 }],
  };

  assert.equal(calculateRefundAmount(order, request), 660);
  assert.equal(getTotalRefundedAmount(order), 400);
});

test("legacy approved refund requests are reconciled once with item and full-order amounts", () => {
  const order = {
    total: 1060,
    subtotal: 1000,
    discount: 100,
    tax: 100,
    shippingCost: 60,
    status: "delivered",
    payment: { status: "completed" },
    items: [
      { product: "product-a", quantity: 1, priceAtTime: 400 },
      { product: "product-b", quantity: 1, priceAtTime: 600 },
    ],
    afterSalesRequests: [
      {
        _id: "legacy-partial",
        type: "return",
        status: "refund_approved",
        refundApprovedAt: new Date("2026-01-01"),
        items: [{ product: "product-a", quantity: 1 }],
      },
      {
        _id: "legacy-final",
        type: "return",
        status: "refund_initiated",
        refundApprovedAt: new Date("2026-01-02"),
        refundInitiatedAt: new Date("2026-01-07"),
        items: [{ product: "product-b", quantity: 1 }],
      },
    ],
    statusHistory: [],
  };

  assert.equal(reconcileApprovedRefunds(order), true);
  assert.equal(order.afterSalesRequests[0].refundAmount, 400);
  assert.equal(order.afterSalesRequests[1].refundAmount, 660);
  assert.equal(order.refundedAmount, 1060);
  assert.equal(order.status, "refunded");
  assert.equal(order.payment.status, "refunded");
  assert.equal(reconcileApprovedRefunds(order), false);
});

test("refund approval persists partial order/payment statuses and cannot be double-counted", async () => {
  const originals = {
    findById: Order.findById,
    startSession: mongoose.startSession,
  };
  let saveCount = 0;
  const request = {
    _id: "request-partial",
    type: "return",
    status: "inspection",
    items: [{ product: "product-a", quantity: 1 }],
    events: [],
  };
  const order = {
    total: 1060,
    subtotal: 1000,
    discount: 100,
    tax: 100,
    shippingCost: 60,
    refundedAmount: undefined,
    status: "delivered",
    payment: { method: "bkash", status: "completed" },
    items: [
      { product: "product-a", quantity: 1, priceAtTime: 400 },
      { product: "product-b", quantity: 1, priceAtTime: 600 },
    ],
    afterSalesRequests: [request],
    statusHistory: [],
    save: async () => { saveCount += 1; },
  };
  order.afterSalesRequests.id = (id) =>
    String(id) === String(request._id) ? request : null;
  Order.findById = () => ({ session: async () => order });
  mongoose.startSession = async () => ({
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  });

  try {
    const response = createResponse();
    const input = {
      params: { orderId: "order-partial", requestId: request._id },
      body: { action: "approve_refund", note: "Refund item; shipping not refunded." },
      user: { _id: "admin-id" },
    };
    await updateAfterSalesRequest(input, response);

    assert.equal(response.statusCode, 200);
    assert.equal(request.refundAmount, 400);
    assert.equal(order.refundedAmount, 400);
    assert.equal(order.status, "partially_refunded");
    assert.equal(order.payment.status, "partially_refunded");
    assert.equal(order.statusHistory[0].status, "partially_refunded");

    const repeatedResponse = createResponse();
    await updateAfterSalesRequest(input, repeatedResponse);
    assert.equal(repeatedResponse.statusCode, 409);
    assert.equal(order.refundedAmount, 400);
    assert.equal(saveCount, 1);
  } finally {
    Order.findById = originals.findById;
    mongoose.startSession = originals.startSession;
  }
});

test("full-order refund approval persists refunded status and the full order amount", async () => {
  const originals = {
    findById: Order.findById,
    startSession: mongoose.startSession,
  };
  const request = {
    _id: "request-full",
    type: "return",
    status: "inspection",
    items: [{ product: "product-a", quantity: 1 }],
    events: [],
  };
  const order = {
    total: 500,
    subtotal: 450,
    discount: 0,
    tax: 45,
    shippingCost: 5,
    status: "delivered",
    payment: { method: "bkash", status: "completed" },
    items: [{ product: "product-a", quantity: 1, priceAtTime: 450 }],
    afterSalesRequests: [request],
    statusHistory: [],
    save: async () => {},
  };
  order.afterSalesRequests.id = (id) =>
    String(id) === String(request._id) ? request : null;
  Order.findById = () => ({ session: async () => order });
  mongoose.startSession = async () => ({
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  });

  try {
    const response = createResponse();
    await updateAfterSalesRequest(
      {
        params: { orderId: "order-full", requestId: request._id },
        body: { action: "approve_refund", note: "Full order returned; shipping included." },
        user: { _id: "admin-id" },
      },
      response,
    );

    assert.equal(response.statusCode, 200);
    assert.equal(request.refundAmount, 500);
    assert.equal(order.refundedAmount, 500);
    assert.equal(order.status, "refunded");
    assert.equal(order.payment.status, "refunded");
  } finally {
    Order.findById = originals.findById;
    mongoose.startSession = originals.startSession;
  }
});

test("category landing returns active products from every descendant category", async () => {
  const previousCategoryFind = Category.find;
  const previousProductFind = Product.find;
  const previousProductCountDocuments = Product.countDocuments;
  const rootId = "root-category";
  const childId = "child-category";
  const nestedId = "nested-category";
  const categories = [
    { _id: rootId, name: "Gaming", slug: "gaming", parent: null, level: 0 },
    { _id: childId, name: "PC Gear", slug: "pc-gear", parent: rootId, level: 1 },
    { _id: nestedId, name: "Keyboards", slug: "keyboards", parent: childId, level: 2 },
  ];
  const products = [
    {
      _id: "product-1",
      name: "Keyboard",
      price: 6000,
      discountPrice: 5500,
      category: { _id: nestedId, name: "Keyboards", parent: childId },
    },
  ];
  let productSkip = 0;
  let productLimit = 0;
  Product.countDocuments = async (filter) =>
    filter.category.$in.includes(rootId) ? 3 : 1;
  Category.find = () => ({
    select() {
      return this;
    },
    lean() {
      return this;
    },
    sort() {
      return this;
    },
    maxTimeMS: async () => categories,
  });

  Product.find = (filter) => {
    assert.deepEqual(filter.category.$in, [rootId, childId, nestedId]);
    assert.equal(filter.isActive, true);
    return {
      select() {
        return this;
      },
      populate() {
        return this;
      },
      sort() {
        return this;
      },
      limit() {
        productLimit = arguments[0];
        return this;
      },
      skip(value) {
        productSkip = value;
        return this;
      },
      lean() {
        return this;
      },
      maxTimeMS: async () => products,
    };
  };

  try {
    const response = createResponse();
    await getCategoryLandingPage(
      { params: { slug: "gaming" }, query: { page: "2", limit: "1" } },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.data.products[0].categoryPath, [
      rootId,
      childId,
      nestedId,
    ]);
    assert.equal(response.body.data.products[0].price, 5500);
    assert.equal(response.body.data.subcategories[0].productCount, 1);
    assert.equal(productSkip, 1);
    assert.equal(productLimit, 1);
    assert.deepEqual(response.body.data.pagination, {
      page: 2,
      limit: 1,
      total: 3,
      pages: 3,
    });

    const clampedResponse = createResponse();
    await getCategoryLandingPage(
      { params: { slug: "gaming" }, query: { page: "99", limit: "1" } },
      clampedResponse,
    );
    assert.equal(productSkip, 2);
    assert.equal(clampedResponse.body.data.pagination.page, 3);

    const invalidResponse = createResponse();
    await getCategoryLandingPage(
      { params: { slug: "gaming" }, query: { page: "0" } },
      invalidResponse,
    );
    assert.equal(invalidResponse.statusCode, 400);
  } finally {
    Category.find = previousCategoryFind;
    Product.find = previousProductFind;
    Product.countDocuments = previousProductCountDocuments;
  }
});

test("category updates persist editable landing sections and reject core type changes", async () => {
  const originals = {
    findById: Category.findById,
    findByIdAndUpdate: Category.findByIdAndUpdate,
  };
  const existingCategory = {
    _id: "root-category",
    landingPage: { sections: [], sectionsConfigured: false },
  };
  let persistedUpdate;
  Category.findById = () => ({ lean: async () => existingCategory });
  Category.findByIdAndUpdate = (_id, update) => {
    persistedUpdate = update;
    return {
      populate: async () => ({ _id: "root-category", ...update }),
    };
  };

  try {
    const response = createResponse();
    await updateCategory(
      {
        params: { id: "root-category" },
        body: {
          landingPage: {
            themeColor: "#f04a22",
            sections: [
              {
                id: "extra-copy",
                type: "text",
                enabled: true,
                order: 8,
                title: "Buying tips",
                description: "Helpful buying information.",
                image: "/images/category-landings/gaming.svg",
              },
            ],
          },
        },
      },
      response,
    );
    assert.equal(response.statusCode, 200);
    assert.equal(persistedUpdate.landingPage.sectionsConfigured, true);
    assert.equal(persistedUpdate.landingPage.themeColor, "#f04a22");
    assert.equal(persistedUpdate.landingPage.sections[0].id, "extra-copy");
    assert.equal(
      persistedUpdate.landingPage.sections[0].image,
      "/images/category-landings/gaming.svg",
    );

    const invalidResponse = createResponse();
    await updateCategory(
      {
        params: { id: "root-category" },
        body: {
          landingPage: {
            sections: [
              {
                id: "trending",
                type: "text",
                enabled: true,
                order: 1,
              },
            ],
          },
        },
      },
      invalidResponse,
    );
    assert.equal(invalidResponse.statusCode, 400);
    assert.match(invalidResponse.body.message, /unsupported type for its ID/i);

    const invalidColorResponse = createResponse();
    await updateCategory(
      {
        params: { id: "root-category" },
        body: { landingPage: { themeColor: "orange" } },
      },
      invalidColorResponse,
    );
    assert.equal(invalidColorResponse.statusCode, 400);
    assert.match(invalidColorResponse.body.message, /six-digit hex color/i);
  } finally {
    Category.findById = originals.findById;
    Category.findByIdAndUpdate = originals.findByIdAndUpdate;
  }
});
