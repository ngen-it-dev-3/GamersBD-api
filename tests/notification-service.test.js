const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");
const NotificationPreference = require("../src/models/NotificationPreference");
const NotificationQueue = require("../src/models/NotificationQueue");
const NotificationQuota = require("../src/models/NotificationQuota");
const {
  enqueueNotification,
  hashRecipient,
  reservePromotionalSlot,
  savePushSubscription,
  verifyUnsubscribeToken,
} = require("../src/services/notification.service");
const PushSubscription = require("../src/models/PushSubscription");

test("promotional notification enqueue requires explicit channel opt-in", async () => {
  const originalFindOne = NotificationPreference.findOne;
  const originalCreate = NotificationQueue.create;
  let created = false;
  NotificationPreference.findOne = () => ({
    lean: async () => null,
  });
  NotificationQueue.create = async () => {
    created = true;
    return { _id: "notification-id" };
  };

  try {
    const result = await enqueueNotification({
      channel: "email",
      recipient: "buyer@example.com",
      category: "promotional",
      type: "price-drop",
      dedupeKey: "product:123",
      subject: "Price drop",
      html: "<p>Price dropped.</p>",
    });
    assert.deepEqual(result, { queued: false, reason: "not-opted-in" });
    assert.equal(created, false);
  } finally {
    NotificationPreference.findOne = originalFindOne;
    NotificationQueue.create = originalCreate;
  }
});

test("promotional queueing deduplicates messages and suppresses Kids targeting", async () => {
  const originalFindOne = NotificationPreference.findOne;
  const originalCreate = NotificationQueue.create;
  let createCount = 0;
  NotificationPreference.findOne = () => ({
    lean: async () => ({ promotionalEnabled: true }),
  });
  NotificationQueue.create = async () => {
    createCount += 1;
    const error = new Error("duplicate");
    error.code = 11000;
    throw error;
  };

  try {
    const base = {
      channel: "email",
      recipient: "buyer@example.com",
      category: "promotional",
      type: "price-drop",
      dedupeKey: "product:123",
      subject: "Price drop",
      html: "<p>Price dropped.</p>",
    };
    assert.deepEqual(await enqueueNotification({ ...base, payload: { store: "kids" } }), {
      queued: false,
      reason: "kids-targeting-disabled",
    });
    assert.deepEqual(await enqueueNotification(base), {
      queued: false,
      reason: "duplicate",
    });
    assert.equal(createCount, 1);
  } finally {
    NotificationPreference.findOne = originalFindOne;
    NotificationQueue.create = originalCreate;
  }
});

test("signed unsubscribe tokens are channel-bound and tamper evident", () => {
  const originalSecret = process.env.NOTIFICATION_UNSUBSCRIBE_SECRET;
  process.env.NOTIFICATION_UNSUBSCRIBE_SECRET = "test-only-secret";
  try {
    const recipientHash = hashRecipient("email", "Buyer@Example.com");
    const payload = Buffer.from(`${recipientHash}:email`).toString("base64url");
    const signature = crypto
      .createHmac("sha256", process.env.NOTIFICATION_UNSUBSCRIBE_SECRET)
      .update(payload)
      .digest("base64url");
    const token = `${payload}.${signature}`;
    assert.deepEqual(verifyUnsubscribeToken(token), {
      recipientHash,
      channel: "email",
    });
    assert.equal(verifyUnsubscribeToken(`${token}x`), null);
  } finally {
    if (originalSecret === undefined) {
      delete process.env.NOTIFICATION_UNSUBSCRIBE_SECRET;
    } else {
      process.env.NOTIFICATION_UNSUBSCRIBE_SECRET = originalSecret;
    }
  }
});

test("push subscriptions cannot be reassigned across customer accounts", async () => {
  const originalFindOne = PushSubscription.findOne;
  const originalFindOneAndUpdate = PushSubscription.findOneAndUpdate;
  let updated = false;
  PushSubscription.findOne = () => ({
    select() {
      return this;
    },
    lean: async () => ({ user: "another-user" }),
  });

  PushSubscription.findOneAndUpdate = async () => {
    updated = true;
    return {};
  };
  try {
    await assert.rejects(
      savePushSubscription("user-1", {
        endpoint: "https://fcm.googleapis.com/fcm/send/example",
        keys: { p256dh: "key", auth: "auth" },
      }),
      /belongs to another account/,
    );
    assert.equal(updated, false);
  } finally {
    PushSubscription.findOne = originalFindOne;
    PushSubscription.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test("push subscriptions reject unapproved HTTPS endpoints before storage", async () => {
  const originalFindOne = PushSubscription.findOne;
  let lookedUp = false;
  PushSubscription.findOne = () => {
    lookedUp = true;
    return { select: () => ({ lean: async () => null }) };
  };
  try {
    await assert.rejects(
      savePushSubscription("user-1", {
        endpoint: "https://fcm.googleapis.com.attacker.example/send/token",
        keys: { p256dh: "key", auth: "auth" },
      }),
      /public HTTPS host/,
    );
    assert.equal(lookedUp, false);
  } finally {
    PushSubscription.findOne = originalFindOne;
  }
});

test("promotional quota reserves at most three channel-recipient slots per Dhaka day", async () => {
  const originalFindOne = NotificationQuota.findOne;
  const originalFindOneAndUpdate = NotificationQuota.findOneAndUpdate;
  const originalCreate = NotificationQuota.create;
  const filters = [];
  NotificationQuota.findOne = () => ({
    lean: async () => null,
  });
  NotificationQuota.findOneAndUpdate = async (filter) => {
    filters.push(filter);
    return null;
  };
  NotificationQuota.create = async () => {
    const error = new Error("quota document already exists");
    error.code = 11000;
    throw error;
  };
  try {
    const reserved = await reservePromotionalSlot(
      {
        _id: "notification-id",
        recipientHash: "hashed-recipient",
        channel: "email",
      },
      "2026-12-07",
    );
    assert.equal(reserved, false);
    assert.equal(filters.length, 2);
    assert.equal(filters[0].$expr.$lt[1], 3);
    assert.equal(filters[0].recipientHash, "hashed-recipient");
    assert.equal(filters[0].channel, "email");
  } finally {
    NotificationQuota.findOne = originalFindOne;
    NotificationQuota.findOneAndUpdate = originalFindOneAndUpdate;
    NotificationQuota.create = originalCreate;
  }
});
