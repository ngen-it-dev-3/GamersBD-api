const crypto = require("crypto");
const net = require("net");
const webPush = require("web-push");
const NotificationQueue = require("../models/NotificationQueue");
const NotificationPreference = require("../models/NotificationPreference");
const NotificationQuota = require("../models/NotificationQuota");
const PushSubscription = require("../models/PushSubscription");
const UserTracking = require("../models/UserTracking");
const emailService = require("./email.service");
const {
  getDhakaDateKey,
  getNextAllowedPromotionalTime,
  getRetryDelayMs,
  isQuietHours,
  PROMOTIONAL_DAILY_LIMIT,
} = require("./notificationPolicy");

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 25;
const STALE_LOCK_MS = 10 * 60 * 1000;
const PUSH_ENDPOINT_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "push.api.opera.com",
  "notify.windows.com",
];

const ensureNotificationIndexes = async () =>
  Promise.all([
    NotificationQueue.createIndexes(),
    NotificationPreference.createIndexes(),
    NotificationQuota.createIndexes(),
    PushSubscription.createIndexes(),
    UserTracking.createIndexes(),
  ]);

const hashRecipient = (channel, recipient) => {
  const stableRecipient =
    channel === "email"
      ? String(recipient).trim().toLowerCase()
      : String(recipient?.endpoint || recipient).trim();
  return crypto
    .createHash("sha256")
    .update(`${channel}:${stableRecipient}`)
    .digest("hex");
};

const signUnsubscribeToken = (recipientHash, channel) => {
  const secret =
    process.env.NOTIFICATION_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error(
      "NOTIFICATION_UNSUBSCRIBE_SECRET or JWT_SECRET must be configured",
    );
  }
  const payload = Buffer.from(`${recipientHash}:${channel}`).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
};

const verifyUnsubscribeToken = (token) => {
  const secret =
    process.env.NOTIFICATION_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret || typeof token !== "string") return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest();
  let actual;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (
    actual.length !== expected.length ||
    !crypto.timingSafeEqual(actual, expected)
  ) {
    return null;
  }
  let value;
  try {
    value = Buffer.from(payload, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const [recipientHash, channel, extraValue] = value.split(":");
  if (!/^[a-f0-9]{64}$/.test(recipientHash || "") || extraValue) return null;
  if (channel !== "email" && channel !== "push") return null;
  return { recipientHash, channel };
};

const enqueueNotification = async ({
  channel,
  recipient,
  category,
  type,
  dedupeKey,
  subject,
  html,
  payload,
  scheduledAt = new Date(),
}) => {
  if (!["email", "push"].includes(channel)) {
    throw new Error("Notification channel must be email or push");
  }
  if (!["transactional", "promotional"].includes(category)) {
    throw new Error("Notification category must be transactional or promotional");
  }
  if (!recipient || typeof dedupeKey !== "string" || !dedupeKey.trim()) {
    throw new Error("Recipient and deduplication key are required");
  }
  if (channel === "email" && (!subject || !html)) {
    throw new Error("Email notifications require a subject and HTML body");
  }
  if (channel === "push" && !payload) {
    throw new Error("Push notifications require a payload");
  }

  const recipientHash = hashRecipient(channel, recipient);
  if (category === "promotional") {
    const preference = await NotificationPreference.findOne({
      recipientHash,
      channel,
    }).lean();
    if (!preference?.promotionalEnabled) {
      return { queued: false, reason: "not-opted-in" };
    }
    if (String(payload?.store || "").toLowerCase() === "kids") {
      return { queued: false, reason: "kids-targeting-disabled" };
    }
  }

  const sanitizedType = String(type || "notification").slice(0, 80);
  try {
    const queued = await NotificationQueue.create({
      channel,
      recipient,
      recipientHash,
      category,
      type: sanitizedType,
      dedupeKey: dedupeKey.trim().slice(0, 200),
      subject,
      html,
      payload,
      scheduledAt,
    });
    return { queued: true, notificationId: queued._id };
  } catch (error) {
    if (error.code === 11000) return { queued: false, reason: "duplicate" };
    throw error;
  }
};

const getPublicApiUrl = () =>
  (process.env.API_PUBLIC_URL || process.env.BACKEND_URL || "https://gamersbd-api.onrender.com")
    .replace(/\/+$/, "");

const releasePromotionalSlot = async (notificationId, dateKey) => {
  if (!dateKey) return;
  await NotificationQuota.updateOne(
    { dateKey, notificationIds: notificationId },
    { $pull: { notificationIds: notificationId } },
  );
};

const cancelQueuedPromotions = async (recipientHash, channel) => {
  const filter = {
    recipientHash,
    channel,
    category: "promotional",
    status: "queued",
  };
  const queued = await NotificationQueue.find(filter)
    .select("_id quotaDateKey")
    .lean();
  await Promise.all(
    queued.map(({ _id, quotaDateKey }) =>
      releasePromotionalSlot(_id, quotaDateKey),
    ),
  );
  await NotificationQueue.updateMany(filter, {
    $set: { status: "cancelled" },
    $unset: { recipient: 1, html: 1, payload: 1 },
  });
};

const reservePromotionalSlot = async (notification, dateKey) => {
  const filter = {
    recipientHash: notification.recipientHash,
    channel: notification.channel,
    dateKey,
  };
  const existingReservation = await NotificationQuota.findOne({
    ...filter,
    notificationIds: notification._id,
  }).lean();
  if (existingReservation) return true;

  const quota = await NotificationQuota.findOneAndUpdate(
    {
      ...filter,
      $expr: {
        $lt: [
          { $size: { $ifNull: ["$notificationIds", []] } },
          PROMOTIONAL_DAILY_LIMIT,
        ],
      },
    },
    { $addToSet: { notificationIds: notification._id } },
    { new: true },
  );
  if (quota) return true;

  try {
    await NotificationQuota.create({
      ...filter,
      notificationIds: [notification._id],
    });
    return true;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const retriedQuota = await NotificationQuota.findOneAndUpdate(
      {
        ...filter,
        $expr: {
          $lt: [
            { $size: { $ifNull: ["$notificationIds", []] } },
            PROMOTIONAL_DAILY_LIMIT,
          ],
        },
      },
      { $addToSet: { notificationIds: notification._id } },
      { new: true },
    );
    return Boolean(retriedQuota);
  }
};

const withUnsubscribeLink = (notification, baseHtml) => {
  if (notification.category !== "promotional") return baseHtml;
  const token = signUnsubscribeToken(notification.recipientHash, notification.channel);
  const url = new URL(`${getPublicApiUrl()}/api/notifications/unsubscribe`);
  url.searchParams.set("token", token);
  return `${baseHtml}<p style="font-size:12px;color:#666">To stop promotional messages, <a href="${url.toString()}">unsubscribe here</a>.</p>`;
};

const sendNotification = async (notification) => {
  if (notification.category === "promotional") {
    const preference = await NotificationPreference.findOne({
      recipientHash: notification.recipientHash,
      channel: notification.channel,
    }).lean();
    if (!preference?.promotionalEnabled) {
      await releasePromotionalSlot(
        notification._id,
        notification.quotaDateKey,
      );
      await NotificationQueue.updateOne(
        { _id: notification._id, status: "processing" },
        {
          $set: { status: "cancelled" },
          $unset: { lockedAt: 1, recipient: 1, html: 1, payload: 1 },
        },
      );
      return false;
    }

    if (isQuietHours()) {
      await NotificationQueue.updateOne(
        { _id: notification._id, status: "processing" },
        {
          $set: { status: "queued", scheduledAt: getNextAllowedPromotionalTime() },
          $unset: { lockedAt: 1 },
        },
      );
      return false;
    }

    const dateKey = getDhakaDateKey();
    if (notification.quotaDateKey !== dateKey) {
      if (notification.quotaDateKey) {
        await releasePromotionalSlot(
          notification._id,
          notification.quotaDateKey,
        );
      }
      const reserved = await reservePromotionalSlot(notification, dateKey);
      if (!reserved) {
        await NotificationQueue.updateOne(
          { _id: notification._id, status: "processing" },
          {
            $set: { status: "queued", scheduledAt: getNextAllowedPromotionalTime() },
            $unset: { lockedAt: 1, quotaDateKey: 1 },
          },
        );
        return false;
      }
      notification.quotaDateKey = dateKey;
      await NotificationQueue.updateOne(
        { _id: notification._id, status: "processing" },
        { $set: { quotaDateKey: dateKey } },
      );
    }
  }

  if (notification.channel === "email") {
    const html = withUnsubscribeLink(notification, notification.html);
    const result = await emailService.sendEmail(
      notification.recipient,
      notification.subject,
      html,
    );
    if (!result.success) throw new Error(result.error || "Email delivery failed");
  } else {
    const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
    const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
    const vapidSubject = process.env.VAPID_SUBJECT;
    if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
      throw new Error("Web Push VAPID credentials are not configured");
    }
    webPush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const subscription =
      typeof notification.recipient === "string"
        ? await PushSubscription.findOne({
            endpoint: notification.recipient,
            active: true,
          }).lean()
        : notification.recipient;
    if (!subscription) throw new Error("Active push subscription was not found");
    const unsubscribeUrl = `${getPublicApiUrl()}/api/notifications/unsubscribe?token=${encodeURIComponent(signUnsubscribeToken(notification.recipientHash, notification.channel))}`;
    await webPush.sendNotification(
      { endpoint: subscription.endpoint, keys: subscription.keys },
      JSON.stringify({
        ...notification.payload,
        ...(notification.category === "promotional"
          ? {
              unsubscribeUrl,
            }
          : {}),
      }),
    );
  }
  return true;
};

const claimNotification = async (now) =>
  NotificationQueue.findOneAndUpdate(
    {
      scheduledAt: { $lte: now },
      $or: [
        { status: "queued" },
        {
          status: "processing",
          lockedAt: { $lte: new Date(now.getTime() - STALE_LOCK_MS) },
        },
      ],
    },
    {
      $set: { status: "processing", lockedAt: now },
      $inc: { attempts: 1 },
    },
    { new: true, sort: { scheduledAt: 1, createdAt: 1 } },
  );

const processNotificationQueue = async () => {
  for (let index = 0; index < BATCH_SIZE; index += 1) {
    const notification = await claimNotification(new Date());
    if (!notification) return;
    try {
      const delivered = await sendNotification(notification);
      if (delivered) {
        await NotificationQueue.updateOne(
          { _id: notification._id, status: "processing" },
          {
            $set: { status: "sent", sentAt: new Date() },
            $unset: {
              lockedAt: 1,
              lastError: 1,
              recipient: 1,
              html: 1,
              payload: 1,
            },
          },
        );
      }
    } catch (error) {
      const attempts = notification.attempts;
      const failedPermanently = attempts >= MAX_ATTEMPTS;
      if (failedPermanently && notification.category === "promotional") {
        await releasePromotionalSlot(
          notification._id,
          notification.quotaDateKey,
        );
      }
      await NotificationQueue.updateOne(
        { _id: notification._id, status: "processing" },
        {
          $set: failedPermanently
            ? {
                status: "failed",
                lastError: String(error.message || error).slice(0, 1000),
              }
            : {
                status: "queued",
                scheduledAt: new Date(Date.now() + getRetryDelayMs(attempts)),
                lastError: String(error.message || error).slice(0, 1000),
              },
          $unset: {
            lockedAt: 1,
            ...(failedPermanently
              ? { recipient: 1, html: 1, payload: 1 }
              : {}),
          },
        },
      );
      console.error("Notification delivery failed:", {
        id: String(notification._id),
        channel: notification.channel,
        attempts,
        error: String(error.message || error),
      });
    }
  }
};

const unsubscribe = async (token) => {
  const decoded = verifyUnsubscribeToken(token);
  if (!decoded) return false;
  await NotificationPreference.findOneAndUpdate(
    { recipientHash: decoded.recipientHash, channel: decoded.channel },
    {
      $set: {
        promotionalEnabled: false,
        unsubscribedAt: new Date(),
      },
    },
    { upsert: true, new: true, runValidators: true },
  );
  await cancelQueuedPromotions(decoded.recipientHash, decoded.channel);
  return true;
};

const savePushSubscription = async (userId, subscription) => {
  if (
    !subscription ||
    typeof subscription.endpoint !== "string" ||
    typeof subscription.keys?.p256dh !== "string" ||
    typeof subscription.keys?.auth !== "string"
  ) {
    throw new Error("A valid Web Push subscription is required");
  }
  let endpointUrl;
  try {
    endpointUrl = new URL(subscription.endpoint);
  } catch {
    throw new Error("A valid Web Push subscription is required");
  }
  const endpointHostname = endpointUrl.hostname.toLowerCase();
  const isApprovedPushHost = PUSH_ENDPOINT_HOSTS.some(
    (host) => endpointHostname === host || endpointHostname.endsWith(`.${host}`),
  );
  if (
    endpointUrl.protocol !== "https:" ||
    endpointUrl.username ||
    endpointUrl.password ||
    (endpointUrl.port && endpointUrl.port !== "443") ||
    !isApprovedPushHost ||
    net.isIP(endpointHostname.replace(/^\[|\]$/g, "")) ||
    endpointHostname === "localhost" ||
    endpointHostname.endsWith(".localhost") ||
    endpointHostname.endsWith(".local") ||
    endpointHostname.endsWith(".internal")
  ) {
    throw new Error("Push endpoint must use a public HTTPS host");
  }
  const existing = await PushSubscription.findOne({
    endpoint: subscription.endpoint,
  })
    .select("user")
    .lean();
  if (existing && String(existing.user) !== String(userId)) {
    throw new Error("Push subscription belongs to another account");
  }
  return PushSubscription.findOneAndUpdate(
    { endpoint: subscription.endpoint, user: userId },
    {
      $set: {
        user: userId,
        keys: {
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
        active: true,
      },
    },
    { upsert: true, new: true, runValidators: true },
  );
};

const removePushSubscription = async (userId, endpoint) =>
  PushSubscription.deleteOne({ user: userId, endpoint });

const setPromotionalPreference = async ({
  userId,
  channel,
  enabled,
  email,
}) => {
  if (typeof enabled !== "boolean" || !["email", "push"].includes(channel)) {
    throw new Error("A channel and boolean preference are required");
  }
  const recipients = [];
  if (channel === "email") {
    if (typeof email !== "string" || !email.includes("@")) {
      throw new Error("A valid account email is required");
    }
    recipients.push(email);
  } else {
    const subscriptions = await PushSubscription.find({
      user: userId,
      active: true,
    })
      .select("endpoint")
      .lean();
    recipients.push(...subscriptions.map(({ endpoint }) => endpoint));
  }

  await Promise.all(
    recipients.map(async (recipient) => {
      const recipientHash = hashRecipient(channel, recipient);
      await NotificationPreference.findOneAndUpdate(
        { recipientHash, channel },
        {
          $set: {
            promotionalEnabled: enabled,
            ...(enabled ? { unsubscribedAt: null } : { unsubscribedAt: new Date() }),
          },
        },
        { upsert: true, new: true, runValidators: true },
      );
      if (!enabled) await cancelQueuedPromotions(recipientHash, channel);
    }),
  );
  return { updated: recipients.length };
};

const getPromotionalPreferences = async ({ userId, email }) => {
  const [emailPreference, subscriptions] = await Promise.all([
    NotificationPreference.findOne({
      recipientHash: hashRecipient("email", email),
      channel: "email",
    })
      .select("promotionalEnabled")
      .lean(),
    PushSubscription.find({ user: userId, active: true })
      .select("endpoint")
      .lean(),
  ]);
  const pushPreferences = await Promise.all(
    subscriptions.map(({ endpoint }) =>
      NotificationPreference.findOne({
        recipientHash: hashRecipient("push", endpoint),
        channel: "push",
      })
        .select("promotionalEnabled")
        .lean(),
    ),
  );
  return {
    email: Boolean(emailPreference?.promotionalEnabled),
    push: pushPreferences.some((preference) => preference?.promotionalEnabled),
  };
};

module.exports = {
  enqueueNotification,
  ensureNotificationIndexes,
  getPromotionalPreferences,
  hashRecipient,
  processNotificationQueue,
  removePushSubscription,
  reservePromotionalSlot,
  savePushSubscription,
  setPromotionalPreference,
  unsubscribe,
  verifyUnsubscribeToken,
};
