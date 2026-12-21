const mongoose = require("mongoose");
const Order = require("../models/Order");

const REFUND_ACCOUNTED_STATUSES = new Set([
  "refund_approved",
  "refund_initiated",
]);

const getProductId = (product) => String(product?._id || product || "");

const isRefundAccounted = (request) =>
  REFUND_ACCOUNTED_STATUSES.has(request.status) ||
  (request.status === "completed" && Boolean(request.refundInitiatedAt));

const roundCurrency = (amount) => Math.round(amount * 100) / 100;

const getItemQuantities = (items = []) => {
  const quantities = new Map();
  for (const item of items) {
    const productId = getProductId(item.product);
    if (!productId) continue;
    quantities.set(productId, (quantities.get(productId) || 0) + Number(item.quantity || 0));
  }
  return quantities;
};

const addItemQuantities = (target, items = []) => {
  for (const [productId, quantity] of getItemQuantities(items)) {
    target.set(productId, (target.get(productId) || 0) + quantity);
  }
};

const coversWholeOrder = (order, previousQuantities, requestedItems) => {
  const refundedQuantities = new Map(previousQuantities);
  addItemQuantities(refundedQuantities, requestedItems);
  const orderedQuantities = getItemQuantities(order.items);
  return orderedQuantities.size > 0 &&
    [...orderedQuantities].every(
      ([productId, quantity]) => (refundedQuantities.get(productId) || 0) >= quantity,
    );
};

const getPartialItemRefund = (order, request) => {
  const requestedQuantities = getItemQuantities(request.items);
  const requestedSubtotal = (order.items || []).reduce((sum, item) => {
    const quantity = Math.min(
      Number(item.quantity || 0),
      requestedQuantities.get(getProductId(item.product)) || 0,
    );
    return sum + Number(item.priceAtTime || 0) * quantity;
  }, 0);
  const subtotal = Number(order.subtotal) ||
    (order.items || []).reduce(
      (sum, item) => sum + Number(item.priceAtTime || 0) * Number(item.quantity || 0),
      0,
    );

  if (requestedSubtotal <= 0 || subtotal <= 0) return 0;

  const orderShare = requestedSubtotal / subtotal;
  const allocatedDiscount = Number(order.discount || 0) * orderShare;
  const allocatedTax = Number(order.tax || 0) * orderShare;
  return roundCurrency(Math.max(0, requestedSubtotal - allocatedDiscount + allocatedTax));
};

const getRefundRequests = (order, excludedRequestId) =>
  (order.afterSalesRequests || [])
    .filter((request) =>
      isRefundAccounted(request) &&
      String(request._id || "") !== String(excludedRequestId || ""),
    )
    .sort((left, right) =>
      new Date(left.refundApprovedAt || left.createdAt || 0).getTime() -
      new Date(right.refundApprovedAt || right.createdAt || 0).getTime(),
    );

const getRequestRefundAmount = (order, request, previousQuantities, previousAmount) => {
  const total = Math.max(0, Number(order.total) || 0);
  const remaining = Math.max(0, total - previousAmount);
  if (coversWholeOrder(order, previousQuantities, request.items)) return roundCurrency(remaining);
  return roundCurrency(Math.min(remaining, getPartialItemRefund(order, request)));
};

const getPreviousRefundState = (order, excludedRequestId) => {
  const previousQuantities = new Map();
  let refundedAmount = Number.isFinite(order.refundedAmount)
    ? Math.max(0, Number(order.refundedAmount))
    : 0;

  const requests = getRefundRequests(order, excludedRequestId);
  for (const request of requests) {
    const amount = Number.isFinite(request.refundAmount)
      ? Math.max(0, Number(request.refundAmount))
      : getRequestRefundAmount(order, request, previousQuantities, refundedAmount);
    if (!Number.isFinite(order.refundedAmount)) {
      refundedAmount = Math.min(Number(order.total) || 0, refundedAmount + amount);
    }
    addItemQuantities(previousQuantities, request.items);
  }

  return { previousQuantities, refundedAmount };
};

const calculateRefundAmount = (order, request) => {
  const { previousQuantities, refundedAmount } = getPreviousRefundState(
    order,
    request._id,
  );
  return getRequestRefundAmount(order, request, previousQuantities, refundedAmount);
};

const getTotalRefundedAmount = (order) =>
  Math.min(
    Math.max(0, Number(order.total) || 0),
    getPreviousRefundState(order).refundedAmount,
  );

const reconcileApprovedRefunds = (order) => {
  const requests = getRefundRequests(order);
  if (requests.length === 0) return false;

  const total = Math.max(0, Number(order.total) || 0);
  const refundedQuantities = new Map();
  let calculatedAmount = 0;
  let changed = false;

  for (const request of requests) {
    const remaining = Math.max(0, total - calculatedAmount);
    const storedAmount = Number.isFinite(request.refundAmount);
    const derivedAmount = storedAmount
      ? Math.max(0, Number(request.refundAmount))
      : getRequestRefundAmount(order, request, refundedQuantities, calculatedAmount);
    if (!storedAmount && remaining > 0 && derivedAmount <= 0) {
      throw new Error(`Unable to derive an approved refund amount for request ${request._id}.`);
    }
    const refundAmount = Math.min(remaining, derivedAmount);
    if (!Number.isFinite(request.refundAmount) || request.refundAmount !== refundAmount) {
      request.refundAmount = roundCurrency(refundAmount);
      changed = true;
    }
    calculatedAmount = Math.min(total, calculatedAmount + refundAmount);
    addItemQuantities(refundedQuantities, request.items);
  }

  const existingAmount = Number.isFinite(order.refundedAmount)
    ? Math.max(0, Number(order.refundedAmount))
    : ["refunded"].includes(order.status) || order.payment?.status === "refunded"
      ? total
      : 0;
  const refundedAmount = Math.min(total, Math.max(calculatedAmount, existingAmount));
  if (!Number.isFinite(order.refundedAmount) || order.refundedAmount !== refundedAmount) {
    order.refundedAmount = roundCurrency(refundedAmount);
    changed = true;
  }

  if (order.status !== "cancelled") {
    const status = refundedAmount >= total ? "refunded" : "partially_refunded";
    if (order.status !== status) {
      order.status = status;
      order.statusHistory.push({
        status,
        note: "Approved refund reconciled from the existing after-sales request.",
        updatedAt: new Date(),
      });
      changed = true;
    }
    if (order.payment && order.payment.status !== status) {
      order.payment.status = status;
      changed = true;
    }
    if (order.payment && !order.payment.refundedAt) {
      order.payment.refundedAt = new Date();
      changed = true;
    }
    if (status === "refunded" && !order.refundedAt) {
      order.refundedAt = new Date();
      changed = true;
    }
    if (status === "partially_refunded" && !order.partiallyRefundedAt) {
      order.partiallyRefundedAt = new Date();
      changed = true;
    }
  }

  return changed;
};

const reconcileLegacyApprovedRefunds = async () => {
  const orderIds = await Order.find({
    "afterSalesRequests.status": {
      $in: ["refund_approved", "refund_initiated", "completed"],
    },
  }).distinct("_id");
  let reconciledCount = 0;

  for (const orderId of orderIds) {
    try {
      const session = await mongoose.startSession();
      let changed = false;
      try {
        await session.withTransaction(async () => {
          const order = await Order.findById(orderId).session(session);
          if (order) {
            changed = reconcileApprovedRefunds(order);
            if (changed) await order.save({ session });
          }
        });
        if (changed) reconciledCount += 1;
      } finally {
        await session.endSession();
      }
    } catch (error) {
      console.error(`Approved refund reconciliation failed for order ${orderId}:`, error.message);
    }
  }

  return reconciledCount;
};

module.exports = {
  calculateRefundAmount,
  reconcileApprovedRefunds,
  reconcileLegacyApprovedRefunds,
  getTotalRefundedAmount,
  isRefundAccounted,
};
