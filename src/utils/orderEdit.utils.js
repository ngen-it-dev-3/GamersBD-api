const createValidationError = (message) =>
  Object.assign(new Error(message), { statusCode: 400 });

const buildUpdatedOrderItems = (existingItems, requestedItems) => {
  if (!Array.isArray(requestedItems) || requestedItems.length !== existingItems.length) {
    throw createValidationError("Provide a quantity for every existing order item");
  }

  const quantities = new Map();
  for (const item of requestedItems) {
    const itemId = String(item?.itemId || "");
    const quantity = Number(item?.quantity);
    if (
      !itemId ||
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantities.has(itemId)
    ) {
      throw createValidationError("Order items contain an invalid item or quantity");
    }
    quantities.set(itemId, quantity);
  }

  const existingIds = new Set(existingItems.map((item) => String(item._id)));
  if (
    quantities.size !== existingIds.size ||
    [...quantities.keys()].some((itemId) => !existingIds.has(itemId))
  ) {
    throw createValidationError("Only items already in this order can be edited");
  }

  const updatedItems = existingItems
    .map((item) => ({
      ...(typeof item.toObject === "function" ? item.toObject() : item),
      quantity: quantities.get(String(item._id)),
    }))
    .filter((item) => item.quantity > 0);

  if (updatedItems.length === 0) {
    throw createValidationError("An order must contain at least one item");
  }

  return updatedItems;
};

const calculateOrderTotals = (items, discount) => {
  const subtotal = items.reduce(
    (sum, item) => sum + Number(item.priceAtTime) * item.quantity,
    0,
  );
  const shippingCost = subtotal > 10000 ? 0 : 100;
  const tax = Math.round(subtotal * 0.1 * 100) / 100;
  const safeDiscount = Math.min(
    Math.max(Number(discount) || 0, 0),
    subtotal + shippingCost + tax,
  );

  return {
    subtotal,
    shippingCost,
    tax,
    discount: safeDiscount,
    total: subtotal + shippingCost + tax - safeDiscount,
  };
};

module.exports = {
  buildUpdatedOrderItems,
  calculateOrderTotals,
};
