const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  authorizePermission,
  hasPermission,
} = require("../src/middleware/rolePermissions");
const { getProductChanges } = require("../src/services/auditLog.service");

test("staff roles receive only their assigned permissions", () => {
  assert.equal(hasPermission("admin", "audit:read"), true);
  assert.equal(hasPermission("product_editor", "catalog:manage"), true);
  assert.equal(hasPermission("product_editor", "marketing:manage"), false);
  assert.equal(hasPermission("marketing", "analytics:read"), true);
  assert.equal(hasPermission("marketing", "orders:manage"), false);
  assert.equal(hasPermission("support", "orders:manage"), true);
  assert.equal(hasPermission("support", "catalog:manage"), false);
  assert.equal(
    hasPermission("order-reviewer", "orders:read", ["orders:manage"]),
    true,
  );
});

test("permission middleware denies unauthenticated and unauthorized requests", async () => {
  const handler = authorizePermission("marketing:manage");
  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await handler({}, response, () => assert.fail("Unauthenticated request passed"));
  assert.equal(response.statusCode, 401);

  response.statusCode = null;
  await handler(
    { user: { role: "support" } },
    response,
    () => assert.fail("Unauthorized role passed"),
  );
  assert.equal(response.statusCode, 403);

  let nextCalled = false;
  await handler({ user: { role: "marketing" } }, response, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test("custom permissions can authorize the protected route middleware", async () => {
  const handler = authorizePermission("orders:read");
  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let nextCalled = false;
  const Role = require("../src/models/Role");
  const originalFindOne = Role.findOne;
  Role.findOne = () => ({
    select() {
      return this;
    },
    lean: async () => ({ permissions: ["orders:read"] }),
  });

  try {
    await handler({ user: { role: "order-reviewer" } }, response, () => {
      nextCalled = true;
    });
  } finally {
    Role.findOne = originalFindOne;
  }

  assert.equal(nextCalled, true);
});

test("product audit changes include price, stock and variant updates only", () => {
  const changes = getProductChanges(
    {
      price: 100,
      discountPrice: 90,
      stock: 5,
      variants: [{ sku: "A", stock: 5 }],
      name: "Old name",
    },
    {
      price: 110,
      discountPrice: 90,
      stock: 3,
      variants: [{ sku: "A", stock: 3 }],
      name: "New name",
    },
  );

  assert.deepEqual(changes.map(({ field }) => field), [
    "price",
    "stock",
    "variants",
  ]);
});
