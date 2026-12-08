const assert = require("node:assert/strict");
const { test } = require("node:test");
const Role = require("../src/models/Role");
const User = require("../src/models/User");
const { createRole, listRoles } = require("../src/controllers/role.controller");
const { createManagedUser } = require("../src/controllers/auth.controller");

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("role creation stores a normalized slug and supported permissions", async () => {
  const originalCreate = Role.create;
  let created;
  Role.create = async (value) => {
    created = value;
    return { ...value, _id: "role-id" };
  };
  const response = createResponse();

  try {
    await createRole(
      {
        body: {
          name: "Order Reviewer",
          description: "Read order records",
          permissions: ["orders:read"],
        },
        user: { _id: "admin-id" },
      },
      response,
    );
  } finally {
    Role.create = originalCreate;
  }

  assert.equal(response.statusCode, 201);
  assert.equal(created.slug, "order-reviewer");
  assert.deepEqual(created.permissions, ["orders:read"]);
});

test("role creation rejects unsupported permissions before persistence", async () => {
  const originalCreate = Role.create;
  Role.create = async () => assert.fail("Invalid role was persisted");
  const response = createResponse();

  try {
    await createRole(
      {
        body: {
          name: "Unsafe Role",
          description: "",
          permissions: ["admin:*"],
        },
        user: { _id: "admin-id" },
      },
      response,
    );
  } finally {
    Role.create = originalCreate;
  }

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});

test("role creation rejects names reserved for built-in user roles", async () => {
  const originalCreate = Role.create;
  Role.create = async () => assert.fail("Built-in role was persisted as custom");
  const response = createResponse();

  try {
    await createRole(
      {
        body: {
          name: "User",
          description: "",
          permissions: ["orders:read"],
        },
        user: { _id: "admin-id" },
      },
      response,
    );
  } finally {
    Role.create = originalCreate;
  }

  assert.equal(response.statusCode, 400);
});

test("custom role listing excludes legacy roles that collide with system roles", async () => {
  const originalFind = Role.find;
  let filter;
  Role.find = (value) => {
    filter = value;
    return {
      sort() {
        return this;
      },
      lean: async () => [],
    };
  };
  const response = createResponse();

  try {
    await listRoles({}, response);
  } finally {
    Role.find = originalFind;
  }

  assert.equal(response.statusCode, 200);
  assert.ok(filter.slug.$nin.includes("user"));
  assert.ok(filter.slug.$nin.includes("admin"));
});

test("admin user creation accepts an existing custom role", async () => {
  const originalRoleExists = Role.exists;
  const originalUserExists = User.exists;
  const originalUserCreate = User.create;
  Role.exists = async ({ slug }) => (slug === "order-reviewer" ? { _id: "role-id" } : null);
  User.exists = async () => null;
  User.create = async (value) => ({
    toObject: () => ({ ...value, _id: "user-id" }),
  });
  const response = createResponse();

  try {
    await createManagedUser(
      {
        body: {
          name: "Order Reviewer",
          email: "reviewer@example.com",
          password: "example-password",
          role: "order-reviewer",
        },
      },
      response,
    );
  } finally {
    Role.exists = originalRoleExists;
    User.exists = originalUserExists;
    User.create = originalUserCreate;
  }

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.data.role, "order-reviewer");
  assert.equal(response.body.data.password, undefined);
});

test("admin user creation rejects an unknown custom role", async () => {
  const originalRoleExists = Role.exists;
  const originalUserCreate = User.create;
  Role.exists = async () => null;
  User.create = async () => assert.fail("User with unknown role was created");
  const response = createResponse();

  try {
    await createManagedUser(
      {
        body: {
          name: "Unknown Role",
          email: "unknown@example.com",
          password: "example-password",
          role: "not-a-role",
        },
      },
      response,
    );
  } finally {
    Role.exists = originalRoleExists;
    User.create = originalUserCreate;
  }

  assert.equal(response.statusCode, 400);
});
