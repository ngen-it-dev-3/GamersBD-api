const assert = require("node:assert/strict");
const { test } = require("node:test");
const router = require("../src/routes/contentPage.routes");

test("each fixed customer page has its own public read and protected update endpoint", () => {
  const routes = router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: layer.route.methods,
      handlers: layer.route.stack.length,
    }));
  const expectedApiPaths = [
    "/privacy-policy",
    "/return-refund-policy",
    "/shipping-information",
    "/support",
    "/terms-conditions",
  ];

  for (const path of expectedApiPaths) {
    const getRoute = routes.find((route) => route.path === path && route.methods.get);
    const putRoute = routes.find((route) => route.path === path && route.methods.put);
    assert.ok(getRoute, `Missing public GET ${path}`);
    assert.ok(putRoute, `Missing admin PUT ${path}`);
    assert.ok(putRoute.handlers >= 3, `PUT ${path} must include authentication and permission checks`);
  }
});
