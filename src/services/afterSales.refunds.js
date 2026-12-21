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

module.exports = {
  calculateRefundAmount,
  getTotalRefundedAmount,
  isRefundAccounted,
};
