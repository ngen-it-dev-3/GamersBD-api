const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const bkashService = require("../services/bkash.service");
const { releaseProductStock } = require("../services/productInventory");
const RESERVATION_DURATION_MS = 24 * 60 * 60 * 1000;

const amountsMatch = (first, second) =>
  Number(first).toFixed(2) === Number(second).toFixed(2);

const paymentMatchesOrder = (payment, order) =>
  payment.currency === "BDT" &&
  payment.merchantInvoiceNumber === order.orderNumber &&
  amountsMatch(payment.amount, order.total);

const isVerifiedCompletion = (result, order, paymentId) => {
  const invoice = result.merchantInvoiceNumber || result.merchantInvoice;
  return (
    result.paymentId === paymentId &&
    result.transactionStatus === "Completed" &&
    result.intent === "sale" &&
    result.currency === "BDT" &&
    invoice === order.orderNumber &&
    amountsMatch(result.amount, order.total) &&
    Boolean(result.trxId)
  );
};

const createBkashPayment = async (req, res) => {
  let order;
  let providerPayment;
  let lockAcquired = false;
  let providerPaymentCreated = false;
  try {
    if (!bkashService.isConfigured()) {
      return res.status(503).json({
        success: false,
        message: "bKash sandbox is not configured on the server",
      });
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid order ID" });
    }

    order = await Order.findOne({
      _id: req.params.id,
      user: req.user._id,
    });
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    if (order.payment.method !== "bkash") {
      return res.status(400).json({
        success: false,
        message: "This order does not use bKash",
      });
    }
    if (order.payment.status === "completed") {
      return res.status(409).json({
        success: false,
        message: "This order has already been paid",
      });
    }
    if (order.status !== "pending" || order.payment.status !== "pending") {
      return res.status(409).json({
        success: false,
        message: "This order is no longer awaiting bKash payment",
      });
    }

    if (order.payment.bkashPaymentId) {
      const checkoutUrl = order.payment.gatewayResponse?.checkoutUrl;
      if (checkoutUrl) {
        return res.status(200).json({ success: true, redirectUrl: checkoutUrl });
      }
      return res.status(409).json({
        success: false,
        message: "A bKash payment already exists for this order",
      });
    }
    if (order.payment.bkashCreateInProgress) {
      return res.status(409).json({
        success: false,
        message: "bKash payment creation is already being processed",
      });
    }

    order = await Order.findOneAndUpdate(
      {
        _id: order._id,
        user: req.user._id,
        status: "pending",
        "payment.method": "bkash",
        "payment.status": "pending",
        "payment.bkashPaymentId": null,
        "payment.bkashCreateInProgress": { $ne: true },
      },
      { $set: { "payment.bkashCreateInProgress": true } },
      { new: true },
    );
    if (!order) {
      return res.status(409).json({
        success: false,
        message: "bKash payment creation is already being processed",
      });
    }
    lockAcquired = true;

    providerPayment = await bkashService.createPayment({
      orderNumber: order.orderNumber,
      amount: order.total,
    });
    providerPaymentCreated = true;
    if (!paymentMatchesOrder(providerPayment, order)) {
      const error = new Error("bKash returned payment details that do not match the order");
      error.paymentRequestOutcomeUnknown = true;
      throw error;
    }

    order.payment.bkashPaymentId = providerPayment.paymentId;
    order.payment.bkashSignature = providerPayment.signature;
    order.payment.bkashCreateInProgress = false;
    order.payment.gatewayResponse = {
      checkoutUrl: providerPayment.checkoutUrl,
      paymentId: providerPayment.paymentId,
      createdAt: new Date(),
    };
    order.payment.reservationExpiresAt = new Date(
      Date.now() + RESERVATION_DURATION_MS,
    );
    await order.save();

    return res.status(200).json({
      success: true,
      redirectUrl: providerPayment.checkoutUrl,
    });
  } catch (error) {
    console.error("bKash payment creation error:", error.message);
    if (providerPaymentCreated && order?._id) {
      try {
        const paymentMatches = paymentMatchesOrder(providerPayment, order);
        await Order.updateOne(
          { _id: order._id, "payment.bkashCreateInProgress": true },
          {
            $set: {
              "payment.bkashPaymentId": providerPayment.paymentId,
              "payment.bkashSignature": providerPayment.signature,
              "payment.bkashCreateInProgress": !paymentMatches,
              "payment.gatewayResponse": {
                ...(paymentMatches ? { checkoutUrl: providerPayment.checkoutUrl } : {}),
                paymentId: providerPayment.paymentId,
                createdAt: new Date(),
                ...(paymentMatches ? {} : { requiresReview: true }),
              },
            },
          },
        );
      } catch (persistenceError) {
        console.error(
          "Could not persist bKash payment details:",
          persistenceError.message,
        );
      }
    } else if (
      lockAcquired &&
      !error.paymentRequestOutcomeUnknown &&
      order?._id
    ) {
      try {
        await Order.updateOne(
          { _id: order._id, "payment.bkashCreateInProgress": true },
          { $set: { "payment.bkashCreateInProgress": false } },
        );
      } catch (lockError) {
        console.error("Could not clear bKash payment lock:", lockError.message);
      }
    }

    const outcomeUncertain =
      error.paymentRequestOutcomeUnknown || providerPaymentCreated;
    return res.status(outcomeUncertain ? 503 : 502).json({
      success: false,
      message: outcomeUncertain
        ? "The bKash request outcome is uncertain. Do not start another payment; contact support with your order number."
        : "Could not start bKash payment. You may retry this order.",
    });
  }
};

const markOrderPaid = async (order, paymentId, result) => {
  const updatedOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "pending",
      "payment.status": "pending",
      "payment.bkashPaymentId": paymentId,
    },
    {
      $set: {
        "payment.status": "completed",
        "payment.transactionId": result.trxId,
        "payment.completedAt": new Date(),
        "payment.gatewayResponse": {
          paymentId,
          transactionId: result.trxId,
          transactionStatus: result.transactionStatus,
          amount: result.amount,
          currency: result.currency,
        },
      },
      $unset: {
        "payment.reservationExpiresAt": "",
      },
    },
    { new: true },
  );

  if (updatedOrder) return true;
  const currentOrder = await Order.findById(order._id).select("payment.status");
  return currentOrder?.payment?.status === "completed";
};

const releaseStockForFailedPayment = async (
  orderId,
  paymentId,
  note = "bKash payment was not completed; reserved stock was released",
  requireExpiredReservation = false,
) => {
  const session = await mongoose.startSession();
  let released = false;

  try {
    await session.withTransaction(async () => {
      const filter = {
        _id: orderId,
        status: "pending",
        "payment.status": "pending",
        "payment.bkashPaymentId": paymentId,
      };
      if (requireExpiredReservation) {
        filter["payment.reservationExpiresAt"] = { $lte: new Date() };
        filter["payment.bkashCreateInProgress"] = { $ne: true };
      }
      const order = await Order.findOne(filter).session(session);
      if (!order) return;

      const now = new Date();
      order.payment.status = "failed";
      order.status = "cancelled";
      order.cancelledAt = now;
      order.stockReleasedAt = now;
      order.payment.reservationExpiresAt = null;
      order.statusHistory.push({
        status: "cancelled",
        note,
        updatedAt: now,
      });

      for (const item of order.items) {
        await releaseProductStock(Product, item, session);
      }
      if (order.couponId && !order.couponUsageReleasedAt) {
        await Coupon.findOneAndUpdate(
          { _id: order.couponId, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 } },
          { session },
        );
        order.couponUsageReleasedAt = now;
      }
      await order.save({ session });
      released = true;
    });
  } finally {
    await session.endSession();
  }

  return released;
};

const reconcileExpiredBkashOrders = async () => {
  const now = new Date();
  const orders = await Order.find({
    status: "pending",
    "payment.method": "bkash",
    "payment.status": "pending",
    "payment.reservationExpiresAt": { $lte: now },
    "payment.bkashCreateInProgress": { $ne: true },
  })
    .sort({ "payment.reservationExpiresAt": 1 })
    .limit(50);

  const result = { examined: orders.length, released: 0, completed: 0 };
  for (const order of orders) {
    try {
      if (!order.payment.bkashPaymentId) {
        if (
          await releaseStockForFailedPayment(
            order._id,
            null,
            "bKash payment was not started before reservation expiry; stock was released",
            true,
          )
        ) {
          result.released += 1;
        }
        continue;
      }

      if (!bkashService.isConfigured()) continue;

      const payment = await bkashService.queryPayment(
        order.payment.bkashPaymentId,
      );
      if (
        isVerifiedCompletion(payment, order, order.payment.bkashPaymentId)
      ) {
        if (
          await markOrderPaid(order, order.payment.bkashPaymentId, payment)
        ) {
          result.completed += 1;
        }
      } else if (
        payment.transactionStatus === "Initiated" &&
        payment.verificationStatus === "Incomplete" &&
        await releaseStockForFailedPayment(
          order._id,
          order.payment.bkashPaymentId,
          "bKash payment expired incomplete; reserved stock was released",
          true,
        )
      ) {
        result.released += 1;
      } else {
        console.error(
          "Expired bKash payment remains unresolved:",
          order.orderNumber,
        );
      }
    } catch (error) {
      console.error(
        "Could not reconcile expired bKash order:",
        order.orderNumber,
        error.message,
      );
    }
  }

  return result;
};

const bkashCallback = async (req, res) => {
  const paymentId = req.query.paymentID || req.query.paymentId;
  const callbackStatus = String(req.query.status || "").toLowerCase();
  const signature = req.query.signature;
  if (
    typeof paymentId !== "string" ||
    typeof signature !== "string" ||
    !["success", "failure", "cancel"].includes(callbackStatus)
  ) {
    return res.status(400).send("Invalid bKash callback");
  }

  try {
    const order = await Order.findOne({
      "payment.method": "bkash",
      "payment.bkashPaymentId": paymentId,
    });
    if (!order) return res.status(404).send("Order not found");

    if (
      signature !== order.payment.bkashSignature
    ) {
      return res.status(403).send("Invalid bKash callback signature");
    }

    if (order.payment.status === "completed") {
      return res.redirect(
        bkashService.getFrontendReturnUrl(order._id, "success"),
      );
    }

    let result;
    if (callbackStatus === "success") {
      try {
        result = await bkashService.executePayment(paymentId);
      } catch {
        result = await bkashService.queryPayment(paymentId);
      }
      if (result.transactionStatus !== "Completed") {
        result = await bkashService.queryPayment(paymentId);
      }
    } else {
      result = await bkashService.queryPayment(paymentId);
    }

    if (isVerifiedCompletion(result, order, paymentId)) {
      const paid = await markOrderPaid(order, paymentId, result);
      if (paid) {
        return res.redirect(
          bkashService.getFrontendReturnUrl(order._id, "success"),
        );
      }
    } else if (
      result.transactionStatus === "Initiated" &&
      result.verificationStatus === "Incomplete"
    ) {
      await releaseStockForFailedPayment(order._id, paymentId);
      return res.redirect(
        bkashService.getFrontendReturnUrl(order._id, "failed"),
      );
    } else if (
      result.transactionStatus === "Completed" ||
      result.verificationStatus === "Complete"
    ) {
      console.error("bKash callback could not be verified for order", order.orderNumber);
    }

    return res.redirect(
      bkashService.getFrontendReturnUrl(order._id, "pending"),
    );
  } catch (error) {
    console.error("bKash callback verification error:", error.message);
    return res.status(502).send("bKash payment verification is pending");
  }
};

module.exports = {
  bkashCallback,
  createBkashPayment,
  reconcileExpiredBkashOrders,
};
