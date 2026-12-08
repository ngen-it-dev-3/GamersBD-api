const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  getDhakaDayBounds,
  getNextAllowedPromotionalTime,
  getRetryDelayMs,
  isQuietHours,
  NOTIFICATION_QUIET_HOURS,
  NOTIFICATION_TIME_ZONE,
  PROMOTIONAL_DAILY_LIMIT,
} = require("../src/services/notificationPolicy");

test("promotional policy uses the confirmed Dhaka schedule and daily cap", () => {
  assert.equal(NOTIFICATION_TIME_ZONE, "Asia/Dhaka");
  assert.deepEqual(NOTIFICATION_QUIET_HOURS, { start: 21, end: 8 });
  assert.equal(PROMOTIONAL_DAILY_LIMIT, 3);
  assert.equal(isQuietHours(new Date("2026-04-04T14:59:00.000Z")), false);
  assert.equal(isQuietHours(new Date("2026-04-04T15:00:00.000Z")), true);
});

test("quiet-hour release and Dhaka day boundaries handle midnight correctly", () => {
  assert.equal(
    getNextAllowedPromotionalTime(new Date("2026-04-04T15:00:00.000Z")).toISOString(),
    "2026-04-05T02:00:00.000Z",
  );
  assert.deepEqual(getDhakaDayBounds(new Date("2026-04-04T18:00:00.000Z")), {
    start: new Date("2026-04-04T18:00:00.000Z"),
    end: new Date("2026-04-05T18:00:00.000Z"),
  });
});

test("queue retry delay grows exponentially and is bounded", () => {
  assert.equal(getRetryDelayMs(1), 30000);
  assert.equal(getRetryDelayMs(2), 60000);
  assert.equal(getRetryDelayMs(8), 3600000);
});
