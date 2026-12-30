// controllers/order.controller.js
const Order = require("../models/Order");
const Cart = require("../models/Cart");
const Product = require("../models/Product");
const User = require("../models/User");
const Coupon = require("../models/Coupon");
const mongoose = require("mongoose");
const MarketingAutomation = require("../models/MarketingAutomation");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const emailService = require('../services/email.service');
const bkashService = require("../services/bkash.service");
const {
  releaseProductStock,
  reserveProductStock,
  resolveProductSelection,
} = require("../services/productInventory");
const {
  availableCouponFilter,
  calculateCouponDiscount,
} = require("./coupon.controller");
const {
  buildUpdatedOrderItems,
  calculateOrderTotals,
} = require("../utils/orderEdit.utils");

const restoreReservedStock = async (items) => {
  for (const item of items) {
    const restored = await releaseProductStock(Product, item);
    if (!restored) {
      throw new Error(`Could not restore stock for product ${item.product}`);
    }
  }
};

const releaseCouponUse = async (couponId) => {
  if (!couponId) return;
  await Coupon.updateOne(
    { _id: couponId, usedCount: { $gt: 0 } },
    { $inc: { usedCount: -1 } },
  );
};

const createOrderEditError = (statusCode, message) =>
  Object.assign(new Error(message), { statusCode });

const updatePendingOrderItems = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid order ID",
    });
  }

  let session;
  let outcome;
  let updatedOrderId;

  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.id).session(session);
      if (!order) {
        outcome = { status: 404, message: "Order not found" };
        return;
      }

      if (order.status !== "pending") {
        outcome = {
          status: 409,
          message: "Only pending orders can be edited",
        };
        return;
      }

      if (
        order.payment?.status === "completed" ||
        (order.payment?.method === "bkash" && order.payment?.bkashPaymentId)
      ) {
        outcome = {
          status: 409,
          message: "An order with a completed or in-progress payment cannot be edited",
        };
        return;
      }

      for (const item of req.body.items || []) {
        if (!mongoose.isValidObjectId(item?.itemId)) {
          throw createOrderEditError(
            400,
            "Order items contain an invalid item or quantity",
          );
        }
      }

      const updatedItems = buildUpdatedOrderItems(order.items, req.body.items);
      for (const item of order.items) {
        const nextItem = updatedItems.find(
          (updated) => updated._id.toString() === item._id.toString(),
        );
        const nextQuantity = nextItem?.quantity || 0;
        const difference = nextQuantity - item.quantity;
        if (difference === 0) continue;

        const inventoryItem = {
          product: item.product,
          variantId: item.variantId,
          quantity: Math.abs(difference),
        };
        const inventoryResult =
          difference > 0
            ? await reserveProductStock(Product, inventoryItem, session)
            : await releaseProductStock(Product, inventoryItem, session);

        if (!inventoryResult) {
          throw createOrderEditError(
            409,
            difference > 0
              ? "Insufficient stock to increase this order item"
              : "Could not release the reduced order quantity back to stock",
          );
        }
      }

      let discount = Number(order.discount) || 0;

      if (order.couponId && !order.couponUsageReleasedAt) {
        const coupon = await Coupon.findById(order.couponId).session(session);
        if (!coupon) {
          throw createOrderEditError(
            409,
            "The original coupon is unavailable; this order cannot be repriced",
          );
        }
        discount = calculateCouponDiscount(
          coupon,
          updatedItems.reduce(
            (sum, item) => sum + item.priceAtTime * item.quantity,
            0,
          ),
        );
        if (discount === null) {
          throw createOrderEditError(
            409,
            "The updated items do not meet the original coupon's minimum order amount",
          );
        }
      }

      const totals = calculateOrderTotals(updatedItems, discount);
      order.items = updatedItems;
      order.subtotal = totals.subtotal;
      order.shippingCost = totals.shippingCost;
      order.tax = totals.tax;
      order.discount = totals.discount;
      order.couponDiscount = order.couponId ? totals.discount : order.couponDiscount;
      order.total = totals.total;
      if (order.payment) order.payment.amount = order.total;
      order.statusHistory.push({
        status: order.status,
        note: "Pending order items and quantities updated by admin",
        updatedBy: req.user._id,
        updatedAt: new Date(),
      });

      await order.save({ session });
      updatedOrderId = order._id;
    });

    if (outcome) {
      return res.status(outcome.status).json({
        success: false,
        message: outcome.message,
      });
    }

    const updatedOrder = await Order.findById(updatedOrderId)
      .populate("items.product", "name price images slug")
      .populate("user", "name email phone");

    return res.json({
      success: true,
      message: "Pending order updated successfully",
      order: updatedOrder,
    });
  } catch (error) {
    console.error("Update pending order items error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to update order",
    });
  } finally {
    if (session) await session.endSession();
  }
};

// @desc    Create order from cart
// @route   POST /api/orders/checkout
// @access  Private
const createOrder = async (req, res) => {
  let createdUserId;
  let orderCreated = false;
  let couponUsageId;
  let couponUsageReserved = false;
  const reservedStockItems = [];
  try {
    const {
      shippingAddress,
      billingAddress,
      payment,
      notes,
      couponCode,
      marketingAutomationId,
      items: requestedItems,
    } = req.body;

    // Validate shipping address
    if (!shippingAddress || !shippingAddress.fullName || !shippingAddress.addressLine1 ||
      !shippingAddress.city || !shippingAddress.state || !shippingAddress.postalCode ||
      !shippingAddress.country || !shippingAddress.phone) {
      return res.status(400).json({
        success: false,
        message: "Complete shipping address is required",
      });
    }

    // Validate payment info
    if (!payment || !payment.method) {
      return res.status(400).json({
        success: false,
        message: "Payment method is required",
      });
    }

    const paymentMethods = ["bkash", "nagad", "rocket", "credit_card", "debit_card", "cash_on_delivery"];
    if (!paymentMethods.includes(payment.method)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment method",
      });
    }

    if (payment.method === "bkash" && !bkashService.isConfigured()) {
      return res.status(503).json({
        success: false,
        message: "bKash sandbox is not configured on the server",
      });
    }

    // Validate transaction ID for online payments
    const onlineMethods = ["nagad", "rocket", "credit_card", "debit_card"];
    if (onlineMethods.includes(payment.method) && !payment.transactionId) {
      return res.status(400).json({
        success: false,
        message: `Transaction ID is required for ${payment.method} payment`,
      });
    }

    // For mobile banking, validate mobile number
    const mobileMethods = ["nagad", "rocket"];
    if (mobileMethods.includes(payment.method) && !payment.mobileNumber) {
      return res.status(400).json({
        success: false,
        message: `Mobile number is required for ${payment.method} payment`,
      });
    }

    const isAuthenticated = Boolean(req.user);
    let cart = null;
    let cartItems = requestedItems;

    if (!Array.isArray(cartItems) && isAuthenticated) {
      cart = await Cart.findOne({ user: req.user._id });
      cartItems = cart?.items.map(item => ({
        product: item.product,
        variantId: item.variantId,
        quantity: item.quantity,
        platform: item.platform,
      }));
    }

    if (!Array.isArray(cartItems) || cartItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart is empty",
      });
    }

    // Reprice every item on the server; never trust browser-submitted prices.
    const productIds = [];
    for (const item of cartItems) {
      const productId = item?.product || item?.productId;
      if (!item || !mongoose.isValidObjectId(productId) || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1) {
        return res.status(400).json({
          success: false,
          message: "Cart contains an invalid product or quantity",
        });
      }
      productIds.push(productId.toString());
    }

    const products = await Product.find({ _id: { $in: productIds } });
    const productById = new Map(products.map(product => [product._id.toString(), product]));
    let subtotal = 0;
    const orderItems = [];
    const requestedQuantities = new Map();

    for (const item of cartItems) {
      const productId = (item.product || item.productId).toString();
      const product = productById.get(productId);
      if (!product) {
        return res.status(400).json({
          success: false,
          message: "Product not found in cart",
        });
      }

      const quantity = Number(item.quantity);
      let selection;
      try {
        selection = resolveProductSelection(product, item.variantId);
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: `${product.name}: ${error.message}`,
        });
      }

      const variantKey = selection.variant?._id
        ? String(selection.variant._id)
        : "default";
      const inventoryKey = `${productId}:${variantKey}`;
      const totalRequested = (requestedQuantities.get(inventoryKey) || 0) + quantity;
      requestedQuantities.set(inventoryKey, totalRequested);
      if (selection.stock < totalRequested) {
        return res.status(400).json({
          success: false,
          message: `Insufficient stock for ${product.name}. Available: ${selection.stock}`,
        });
      }

      const priceAtTime = selection.price;
      subtotal += priceAtTime * quantity;

      orderItems.push({
        product: product._id,
        variantId: selection.variant?._id || null,
        variantSku: selection.variant?.sku || "",
        variantLabel:
          selection.variant?.label ||
          selection.variant?.attributes
            ?.map((attribute) => `${attribute.name}: ${attribute.value}`)
            .join(" / ") ||
          "",
        variantAttributes: selection.variant?.attributes || [],
        quantity,
        platform: typeof item.platform === "string" ? item.platform : "PS5",
        priceAtTime,
      });
    }

    const shippingCost = subtotal > 10000 ? 0 : 100;
    const tax = Math.round(subtotal * 0.1 * 100) / 100;
    let coupon = null;
    let discount = 0;
    const normalizedCouponCode =
      typeof couponCode === "string" ? couponCode.trim().toUpperCase() : "";
    if (normalizedCouponCode) {
      coupon = await Coupon.findOne(availableCouponFilter(normalizedCouponCode));
      if (!coupon) {
        return res.status(400).json({
          success: false,
          message: "Coupon is invalid, expired, disabled, or fully used",
        });
      }
      if (coupon.firstOrderOnly) {
        const orderUserId = req.user?._id;
        if (!orderUserId) {
          return res.status(400).json({
            success: false,
            message: "This coupon is available only for a customer's first order",
          });
        }
        const priorOrder = await Order.exists({
          user: orderUserId,
          orderStatus: { $ne: "cancelled" },
        });
        if (priorOrder) {
          return res.status(400).json({
            success: false,
            message: "This coupon is available only on your first order",
          });
        }
      }
      discount = calculateCouponDiscount(coupon, subtotal);
      if (discount === null) {
        return res.status(400).json({
          success: false,
          message: `Minimum order amount for this coupon is ৳${coupon.minOrderAmount}`,
        });
      }
    }
    if (marketingAutomationId) {
      if (!mongoose.isValidObjectId(marketingAutomationId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid marketing campaign",
        });
      }
      const campaign = await MarketingAutomation.findOne({
        _id: marketingAutomationId,
        isActive: true,
        startsAt: { $lte: new Date() },
        endsAt: { $gt: new Date() },
      });
      if (!campaign) {
        return res.status(400).json({
          success: false,
          message: "Marketing campaign is inactive or expired",
        });
      }
      if (campaign.stockLimit != null && campaign.stockLimit <= 0) {
        return res.status(409).json({
          success: false,
          message: "Marketing campaign stock is unavailable",
        });
      }
      if (campaign.minimumMargin != null) {
        const costBasis = subtotal * (campaign.minimumMargin / 100);
        if (subtotal - discount < costBasis) {
          return res.status(400).json({
            success: false,
            message: "Offer does not meet the minimum margin rule",
          });
        }
      }
    }
    const total = subtotal + shippingCost + tax - discount;

    let orderUser = req.user;
    let temporaryPassword;
    let checkoutToken;
    if (!isAuthenticated) {
      const name = typeof req.body.name === "string" && req.body.name.trim()
        ? req.body.name.trim()
        : shippingAddress.fullName.trim();
      const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({
          success: false,
          message: "A valid email address and full name are required",
        });
      }

      const existingUser = await User.findOne({ email }).select("_id");
      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: "This email already has an account. Please log in before placing this order.",
        });
      }

      temporaryPassword = crypto.randomBytes(18).toString("hex");
      const nameParts = name.split(/\s+/);
      orderUser = await User.create({
        name,
        email,
        password: temporaryPassword,
        firstName: nameParts[0] || "",
        lastName: nameParts.slice(1).join(" "),
        phone: shippingAddress.phone,
      });
      createdUserId = orderUser._id;
      checkoutToken = jwt.sign(
        { id: orderUser._id, role: orderUser.role },
        process.env.JWT_SECRET,
        { expiresIn: "30d" }
      );
    }

    if (coupon) {
      const claimedCoupon = await Coupon.findOneAndUpdate(
        availableCouponFilter(normalizedCouponCode),
        { $inc: { usedCount: 1 } },
        { new: true },
      );
      if (!claimedCoupon) {
        if (createdUserId) {
          await User.findByIdAndDelete(createdUserId);
          createdUserId = null;
        }
        return res.status(409).json({
          success: false,
          message: "This coupon has just reached its usage limit. Please retry without it.",
        });
      }
      couponUsageId = claimedCoupon._id;
      couponUsageReserved = true;
      coupon = claimedCoupon;
    }

    // Generate order number
    const generateOrderNumber = () => {
      const date = new Date();
      const year = date.getFullYear().toString().slice(-2);
      const month = (date.getMonth() + 1).toString().padStart(2, "0");
      const day = date.getDate().toString().padStart(2, "0");
      const random = Math.floor(Math.random() * 10000).toString().padStart(4, "0");
      return `ORD-${year}${month}${day}-${random}`;
    };

    const orderNumber = generateOrderNumber();

    // Initial status - determine based on payment method
    const initialStatus = "pending";

    // Create status history
    const statusHistory = [{
      status: initialStatus,
      note: `Order placed with ${payment.method} payment`,
      updatedBy: orderUser._id,
      updatedAt: new Date()
    }];

    // Prepare payment details
    const paymentDetails = {
      method: payment.method,
      transactionId: payment.transactionId,
      amount: total,
      currency: payment.currency || "BDT",
      status: "pending",
      mobileNumber: payment.mobileNumber,
      cardLast4: payment.cardLast4,
      cardBrand: payment.cardBrand,
      gatewayResponse:
        payment.method === "bkash" ? {} : payment.gatewayResponse || {},
      requestedAt: new Date(),
      ...(payment.method === "bkash"
        ? { reservationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }
        : {}),
      completedAt: null,
    };

    for (const item of orderItems) {
      const reservedProduct = await reserveProductStock(Product, item);
      if (!reservedProduct) {
        await restoreReservedStock(reservedStockItems);
        reservedStockItems.length = 0;
        if (couponUsageReserved) {
          await releaseCouponUse(couponUsageId);
          couponUsageReserved = false;
        }
        if (createdUserId) {
          await User.findByIdAndDelete(createdUserId);
          createdUserId = null;
        }
        return res.status(409).json({
          success: false,
          message: "Stock changed while checkout was being prepared. Review your cart and try again.",
        });
      }
      reservedStockItems.push(item);
    }

    // Create order
    const order = await Order.create({
      user: orderUser._id,
      items: orderItems,
      orderNumber,
      subtotal,
      shippingCost,
      tax,
      discount,
      total,
      couponId: coupon?._id,
      couponCode: coupon?.code,
      couponDiscount: discount,
      payment: paymentDetails,
      shippingAddress,
      billingAddress: billingAddress || shippingAddress,
      notes: notes || "",
      status: initialStatus,
      statusHistory,
      placedAt: new Date(),
    });
    orderCreated = true;
    reservedStockItems.length = 0;

    if (cart) {
      cart.items = [];
      await cart.save();
    }

    // Populate order for response
    const populatedOrder = await Order.findById(order._id)
      .populate("items.product", "name price images slug")
      .populate("user", "name email phone");

    let credentialsEmailSent;
    const confirmationEmail = emailService.sendOrderConfirmation(populatedOrder, populatedOrder.user);
    confirmationEmail.catch(err => console.error("Order confirmation email error:", err.message));
    if (temporaryPassword) {
      const credentialsEmail = await emailService.sendCheckoutCredentials(
        populatedOrder.user,
        temporaryPassword
      );
      credentialsEmailSent = credentialsEmail.success;
      if (!credentialsEmail.success) {
        console.error("Checkout credentials email error:", credentialsEmail.error);
      }
    }

    res.status(201).json({
      success: true,
      message: "Order created successfully",
      order: populatedOrder,
      accountCreated: Boolean(temporaryPassword),
      credentialsEmailSent,
      ...(checkoutToken ? {
        auth: {
          token: checkoutToken,
          user: {
            _id: orderUser._id,
            name: orderUser.name,
            email: orderUser.email,
            role: orderUser.role,
            phone: orderUser.phone,
          },
        },
      } : {}),
    });
  } catch (error) {
    console.error("Order creation error:", error);
    if (couponUsageReserved && !orderCreated && couponUsageId) {
      try {
        await releaseCouponUse(couponUsageId);
      } catch (couponReleaseError) {
        console.error(
          "Could not release coupon usage after failed checkout:",
          couponReleaseError.message,
        );
      }
    }
    if (!orderCreated && reservedStockItems.length) {
      try {
        await restoreReservedStock(reservedStockItems);
        reservedStockItems.length = 0;
      } catch (stockReleaseError) {
        console.error(
          "Could not restore reserved stock after failed checkout:",
          stockReleaseError.message,
        );
      }
    }
    if (createdUserId && !orderCreated) {
      await User.findByIdAndDelete(createdUserId);
    }
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This email already has an account. Please log in before placing this order.",
      });
    }
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get logged in user's orders
// @route   GET /api/orders/my-orders
// @access  Private
const getMyOrders = async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user._id })
      .sort("-createdAt")
      .populate("items.product", "name price images slug");

    res.json({
      success: true,
      count: orders.length,
      orders,
    });
  } catch (error) {
    console.error("Get my orders error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get single order by ID
// @route   GET /api/orders/:id
// @access  Private
const getOrderById = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate("items.product", "name price images slug")
      .populate("user", "name email phone");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Check if order belongs to user or user is admin
    if (
      order.user._id.toString() !== req.user._id.toString() &&
      req.user.role !== "admin" && req.user.role !== "editor"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view this order",
      });
    }

    res.json({
      success: true,
      order,
    });
  } catch (error) {
    console.error("Get order by ID error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Cancel order (user)
// @route   PUT /api/orders/:id/cancel
// @access  Private
const cancelOrder = async (req, res) => {
  const session = await mongoose.startSession();
  let orderOutcome;
  let cancelledOrder;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne({ _id: req.params.id }).session(session);
      if (!order) {
        orderOutcome = { status: 404, message: "Order not found" };
        return;
      }

      if (order.user.toString() !== req.user._id.toString()) {
        orderOutcome = { status: 403, message: "Not authorized to cancel this order" };
        return;
      }

      if (!["pending", "confirmed"].includes(order.status)) {
        orderOutcome = {
          status: 400,
          message: `Order cannot be cancelled in ${order.status} status`,
        };
        return;
      }

      if (
        order.payment.method === "bkash" &&
        order.payment.bkashPaymentId &&
        order.payment.status === "pending"
      ) {
        orderOutcome = {
          status: 409,
          message:
            "A bKash payment is still in progress. Complete or cancel it through bKash before cancelling this order.",
        };
        return;
      }

      const now = new Date();
      order.status = "cancelled";
      order.cancelledAt = now;
      order.stockReleasedAt = now;
      order.statusHistory.push({
        status: "cancelled",
        note: "Order cancelled by user",
        updatedBy: req.user._id,
        updatedAt: now,
      });

      if (
        order.payment.status !== "completed" &&
        order.couponId &&
        !order.couponUsageReleasedAt
      ) {
        await Coupon.findOneAndUpdate(
          { _id: order.couponId, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 } },
          { session },
        );
        order.couponUsageReleasedAt = now;
      }

      for (const item of order.items) {
        await releaseProductStock(Product, item, session);
      }

      await order.save({ session });
      cancelledOrder = order;
    });

    if (orderOutcome) {
      return res.status(orderOutcome.status).json({
        success: false,
        message: orderOutcome.message,
      });
    }

    return res.json({
      success: true,
      message: "Order cancelled successfully",
      order: cancelledOrder,
    });
  } catch (error) {
    console.error("Cancel order error:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  } finally {
    await session.endSession();
  }
};

// @desc    Get payment details for an order
// @route   GET /api/orders/:id/payment
// @access  Private
const getPaymentDetails = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .select("orderNumber payment status user")
      .populate("user", "name email");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Check authorization
    const isOwner = order.user && order.user._id.toString() === req.user._id.toString();
    const isAdminOrEditor = req.user.role === "admin" || req.user.role === "editor";

    if (!isOwner && !isAdminOrEditor) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view this order",
      });
    }

    res.json({
      success: true,
      payment: order.payment || {
        method: "Not set",
        status: "pending",
        transactionId: null,
      },
    });
  } catch (error) {
    console.error("Get payment details error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get order tracking history
// @route   GET /api/orders/:id/tracking
// @access  Private
const getOrderTracking = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .select('orderNumber status statusHistory trackingNumber carrier trackingUrl estimatedDelivery actualDelivery user');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Check authorization
    const isOwner = order.user.toString() === req.user._id.toString();
    const isAdminOrEditor = req.user.role === "admin" || req.user.role === "editor";

    if (!isOwner && !isAdminOrEditor) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view this order",
      });
    }

    res.json({
      success: true,
      tracking: {
        orderNumber: order.orderNumber,
        currentStatus: order.status,
        trackingNumber: order.trackingNumber,
        carrier: order.carrier,
        trackingUrl: order.trackingUrl,
        estimatedDelivery: order.estimatedDelivery,
        actualDelivery: order.actualDelivery,
        history: order.statusHistory.sort((a, b) => b.updatedAt - a.updatedAt)
      }
    });
  } catch (error) {
    console.error("Get order tracking error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ============================================
// ADMIN/EDITOR CONTROLLERS
// ============================================

const trackOrderByNumber = async (req, res) => {
  try {
    const orderNumber = typeof req.query.orderNumber === "string"
      ? req.query.orderNumber.trim().toUpperCase()
      : "";
    if (!/^[A-Z0-9-]{1,40}$/.test(orderNumber)) {
      return res.status(400).json({
        success: false,
        message: "A valid order number is required",
      });
    }

    const order = await Order.findOne({ orderNumber })
      .select("orderNumber status createdAt updatedAt statusHistory");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found. Please check the order number.",
      });
    }

    return res.json({
      success: true,
      order: {
        orderNumber: order.orderNumber,
        status: order.status,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        statusHistory: Array.isArray(order.statusHistory)
          ? order.statusHistory.map(({ status, updatedAt }) => ({ status, updatedAt }))
          : [],
      },
    });
  } catch (error) {
    console.error("Track order by number error:", error);
    return res.status(500).json({
      success: false,
      message: "Could not retrieve order status",
    });
  }
};

const trackAdminOrderByNumber = async (req, res) => {
  try {
    const orderNumber = typeof req.params.orderNumber === "string"
      ? req.params.orderNumber.trim().toUpperCase()
      : "";
    if (!orderNumber) {
      return res.status(400).json({
        success: false,
        message: "Order number is required",
      });
    }

    const order = await Order.findOne({ orderNumber })
      .populate("user", "name phone")
      .populate("items.product", "name price images");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found. Please check the order number.",
      });
    }

    return res.json({ success: true, order });
  } catch (error) {
    console.error("Admin order lookup failed:", error);
    return res.status(500).json({
      success: false,
      message: "Could not retrieve order status",
    });
  }
};

// @desc    Get all orders (admin/editor only)
// @route   GET /api/orders
// @access  Private/Admin/Editor
const getAllOrders = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.paymentStatus) filter["payment.status"] = req.query.paymentStatus;

    const orders = await Order.find(filter)
      .sort("-createdAt")
      .skip(skip)
      .limit(limit)
      .populate("user", "name email phone")
      .populate("items.product", "name price");

    const total = await Order.countDocuments(filter);

    res.json({
      success: true,
      count: orders.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      orders,
    });
  } catch (error) {
    console.error("Get all orders error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Update order status (admin/editor)
// @route   PUT /api/orders/:id/status
// @access  Private/Admin/Editor
const updateOrderStatus = async (req, res) => {
  let session;
  let outcome;
  let updatedOrder;
  try {
    session = await mongoose.startSession();
    const { status, note } = req.body;

    const validStatuses = [
      "pending", "confirmed", "processing", "shipped",
      "in_transit", "out_for_delivery", "delivered",
      "cancelled", "refunded", "on_hold"
    ];

    if (!validStatuses.includes(status)) {
      outcome = { status: 400, message: `Invalid status. Must be one of: ${validStatuses.join(", ")}` };
    } else {
      await session.withTransaction(async () => {
        const order = await Order.findById(req.params.id).session(session);
        if (!order) {
          outcome = { status: 404, message: "Order not found" };
          return;
        }

        const validTransitions = {
          pending: ["confirmed", "cancelled", "on_hold"],
          confirmed: ["processing", "cancelled", "on_hold", "refunded"],
          processing: ["shipped", "cancelled", "on_hold"],
          shipped: ["in_transit", "cancelled", "on_hold"],
          in_transit: ["out_for_delivery", "cancelled", "on_hold"],
          out_for_delivery: ["delivered", "cancelled", "on_hold"],
          delivered: ["refunded"],
          partially_refunded: ["refunded"],
          cancelled: [],
          refunded: [],
          on_hold: ["confirmed", "processing", "shipped", "in_transit", "out_for_delivery", "cancelled"],
        };

        if (order.status !== status && !validTransitions[order.status]?.includes(status)) {
          outcome = { status: 400, message: `Cannot transition from ${order.status} to ${status}` };
          return;
        }

        if (
          status === "cancelled" &&
          order.payment?.method === "bkash" &&
          order.payment?.bkashPaymentId &&
          order.payment?.status === "pending"
        ) {
          outcome = {
            status: 409,
            message:
              "A bKash payment is in progress. Complete or cancel it through bKash before cancelling this order.",
          };
          return;
        }

        if (
          status === "cancelled" &&
          order.payment?.status === "completed" &&
          order.status !== "cancelled"
        ) {
          outcome = {
            status: 409,
            message: "Completed payments must be refunded before cancelling the order",
          };
          return;
        }

        if (
          (status === "cancelled" || status === "refunded") &&
          order.status !== "cancelled" &&
          order.status !== "refunded" &&
          order.status !== "partially_refunded"
        ) {
          for (const item of order.items) {
            await releaseProductStock(Product, item, session);
          }
        }

        if (
          status === "cancelled" &&
          order.payment.status !== "completed" &&
          order.couponId &&
          !order.couponUsageReleasedAt
        ) {
          await Coupon.findOneAndUpdate(
            { _id: order.couponId, usedCount: { $gt: 0 } },
            { $inc: { usedCount: -1 } },
            { session },
          );
          order.couponUsageReleasedAt = new Date();
        }

        const timestampFields = {
          confirmed: "confirmedAt",
          processing: "processedAt",
          shipped: "shippedAt",
          in_transit: "inTransitAt",
          out_for_delivery: "outForDeliveryAt",
          delivered: "deliveredAt",
          cancelled: "cancelledAt",
          refunded: "refundedAt",
          on_hold: "onHoldAt",
        };

        if (timestampFields[status] && order.status !== status) {
          order[timestampFields[status]] = new Date();
        }
        if (status === "refunded") {
          order.refundedAmount = Math.max(0, Number(order.total) || 0);
          if (order.payment) {
            order.payment.status = "refunded";
            order.payment.refundedAt = new Date();
          }
        }
        order.statusHistory.push({
          status,
          note: note || `Status updated to ${status}`,
          updatedBy: req.user._id,
          updatedAt: new Date(),
        });
        order.status = status;
        await order.save({ session });
        updatedOrder = order;
      });
    }

    if (outcome) {
      return res.status(outcome.status).json({ success: false, message: outcome.message });
    }

    // Send email notification (async)
    try {
      const user = await User.findById(updatedOrder.user);
      if (user && user.email) {
        emailService.sendOrderStatusUpdate(updatedOrder, user, note).catch(err => {
          console.error('Status update email error:', err.message);
        });
      }
    } catch (emailError) {
      console.error('Email error:', emailError.message);
    }

    res.json({
      success: true,
      message: `Order status updated to ${status}`,
      order: updatedOrder,
    });
  } catch (error) {
    console.error("Update order status error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  } finally {
    if (session) await session.endSession();
  }
};

// @desc    Update payment status (admin/editor)
// @route   PUT /api/orders/:id/payment
// @access  Private/Admin/Editor
const updatePaymentStatus = async (req, res) => {
  try {
    const { paymentStatus, transactionId, mobileNumber, gatewayResponse, note } = req.body;

    const validStatuses = ["pending", "completed", "failed", "refunded"];

    if (!validStatuses.includes(paymentStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid payment status. Must be one of: ${validStatuses.join(", ")}`,
      });
    }

    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const previousPaymentStatus = order.payment.status;
    order.payment.status = paymentStatus;
    if (transactionId) order.payment.transactionId = transactionId;
    if (mobileNumber) order.payment.mobileNumber = mobileNumber;
    if (gatewayResponse) order.payment.gatewayResponse = gatewayResponse;

    if (paymentStatus === "completed" && previousPaymentStatus !== "completed") {
      order.payment.completedAt = new Date();
      order.statusHistory.push({
        status: order.status,
        note: note || "Payment completed",
        updatedBy: req.user._id,
        updatedAt: new Date()
      });
    } else if (paymentStatus === "refunded" && previousPaymentStatus !== "refunded") {
      const previousOrderStatus = order.status;
      order.refundedAmount = Math.max(0, Number(order.total) || 0);
      order.status = "refunded";
      order.refundedAt = new Date();
      order.payment.refundedAt = new Date();
      order.statusHistory.push({
        status: "refunded",
        note: note || "Payment refunded",
        updatedBy: req.user._id,
        updatedAt: new Date()
      });

      if (!["cancelled", "refunded", "partially_refunded"].includes(previousOrderStatus)) {
        for (const item of order.items) {
          await releaseProductStock(Product, item);
        }
      }
    }

    await order.save();

    res.json({
      success: true,
      message: `Payment status updated to ${paymentStatus}`,
      order,
    });
  } catch (error) {
    console.error("Update payment status error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Add tracking information (admin/editor)
// @route   PUT /api/orders/:id/tracking
// @access  Private/Admin/Editor
const addTrackingInfo = async (req, res) => {
  try {
    const { trackingNumber, carrier, trackingUrl, estimatedDelivery } = req.body;

    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    order.trackingNumber = trackingNumber;
    order.carrier = carrier || order.carrier;
    if (trackingUrl) order.trackingUrl = trackingUrl;
    if (estimatedDelivery) order.estimatedDelivery = new Date(estimatedDelivery);

    order.statusHistory.push({
      status: order.status,
      note: `Tracking info added: ${trackingNumber} (${carrier})`,
      updatedBy: req.user._id,
      updatedAt: new Date()
    });

    await order.save();

    // Send email notification (async)
    try {
      const user = await User.findById(order.user);
      if (user && user.email) {
        emailService.sendOrderStatusUpdate(order, user, `Tracking number: ${trackingNumber}`).catch(err => {
          console.error('Tracking email error:', err.message);
        });
      }
    } catch (emailError) {
      console.error('Email error:', emailError.message);
    }

    res.json({
      success: true,
      message: "Tracking information added successfully",
      order,
    });
  } catch (error) {
    console.error("Add tracking info error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get order statistics (admin/editor)
// @route   GET /api/orders/stats/dashboard
// @access  Private/Admin/Editor
const getOrderStats = async (req, res) => {
  try {
    const totalOrders = await Order.countDocuments();

    const stats = {
      pending: await Order.countDocuments({ status: "pending" }),
      confirmed: await Order.countDocuments({ status: "confirmed" }),
      processing: await Order.countDocuments({ status: "processing" }),
      shipped: await Order.countDocuments({ status: "shipped" }),
      in_transit: await Order.countDocuments({ status: "in_transit" }),
      out_for_delivery: await Order.countDocuments({ status: "out_for_delivery" }),
      delivered: await Order.countDocuments({ status: "delivered" }),
      partially_refunded: await Order.countDocuments({ status: "partially_refunded" }),
      cancelled: await Order.countDocuments({ status: "cancelled" }),
      refunded: await Order.countDocuments({ status: "refunded" }),
      on_hold: await Order.countDocuments({ status: "on_hold" }),
    };

    const paymentStats = {
      paid: await Order.countDocuments({ "payment.status": "completed" }),
      partially_refunded: await Order.countDocuments({ "payment.status": "partially_refunded" }),
      refunded: await Order.countDocuments({ "payment.status": "refunded" }),
      pending: await Order.countDocuments({ "payment.status": "pending" }),
      failed: await Order.countDocuments({ "payment.status": "failed" }),
    };

    const revenueResult = await Order.aggregate([
      {
        $match: {
          status: { $in: ["delivered", "partially_refunded"] },
          "payment.status": { $in: ["completed", "partially_refunded"] },
        },
      },
      {
        $group: {
          _id: null,
          totalRevenue: {
            $sum: {
              $max: [
                0,
                { $subtract: ["$total", { $ifNull: ["$refundedAmount", 0] }] },
              ],
            },
          },
        },
      },
    ]);

    const totalRevenue = revenueResult.length > 0 ? revenueResult[0].totalRevenue : 0;

    res.json({
      success: true,
      stats: {
        totalOrders,
        byStatus: stats,
        byPayment: paymentStats,
        totalRevenue,
      },
    });
  } catch (error) {
    console.error("Get order stats error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Verify payment webhook
// @route   POST /api/orders/verify-payment
// @access  Public
const verifyPayment = async (_req, res) => {
  return res.status(503).json({
    success: false,
    message:
      "Online payment verification is not configured. Order status was not changed.",
  });
};

// @desc    Bulk update orders (admin only)
// @route   PUT /api/orders/bulk-status
// @access  Private/Admin
const bulkUpdateOrderStatus = async (req, res) => {
  try {
    const { orderIds, status, note } = req.body;

    if (!orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Order IDs array is required",
      });
    }
    if (
      orderIds.some((id) => !mongoose.isValidObjectId(id)) ||
      new Set(orderIds.map(String)).size !== orderIds.length
    ) {
      return res.status(400).json({
        success: false,
        message: "Order IDs must be valid and unique.",
      });
    }

    const validStatuses = [
      "pending", "confirmed", "processing", "shipped",
      "in_transit", "out_for_delivery", "delivered",
      "cancelled", "refunded", "on_hold"
    ];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${validStatuses.join(", ")}`,
      });
    }

    if (status === "cancelled" || status === "refunded") {
      const session = await mongoose.startSession();
      let outcome;
      let modifiedCount = 0;
      try {
        await session.withTransaction(async () => {
          modifiedCount = 0;
          const orders = await Order.find({ _id: { $in: orderIds } }).session(session);
          if (orders.length !== orderIds.length) {
            outcome = { status: 404, message: "One or more orders were not found." };
            return;
          }
          const transitions = {
            pending: ["confirmed", "cancelled", "on_hold"],
            confirmed: ["processing", "cancelled", "on_hold", "refunded"],
            processing: ["shipped", "cancelled", "on_hold"],
            shipped: ["in_transit", "cancelled", "on_hold"],
            in_transit: ["out_for_delivery", "cancelled", "on_hold"],
            out_for_delivery: ["delivered", "cancelled", "on_hold"],
            delivered: ["refunded"],
            partially_refunded: ["refunded"],
            cancelled: [],
            refunded: [],
            on_hold: ["confirmed", "processing", "shipped", "in_transit", "out_for_delivery", "cancelled"],
          };
          for (const order of orders) {
            if (order.status !== status && !transitions[order.status]?.includes(status)) {
              outcome = {
                status: 400,
                message: `Order ${order.orderNumber} cannot transition from ${order.status} to ${status}.`,
              };
              return;
            }
          }

          for (const order of orders) {
            const previousStatus = order.status;
            const now = new Date();
            if (
              previousStatus !== "cancelled" &&
              previousStatus !== "refunded" &&
              previousStatus !== "partially_refunded"
            ) {
              for (const item of order.items) {
                await releaseProductStock(Product, item, session);
              }
            }
            if (
              status === "cancelled" &&
              order.payment.status !== "completed" &&
              order.couponId &&
              !order.couponUsageReleasedAt
            ) {
              await Coupon.findOneAndUpdate(
                { _id: order.couponId, usedCount: { $gt: 0 } },
                { $inc: { usedCount: -1 } },
                { session },
              );
              order.couponUsageReleasedAt = now;
            }
            if (status === "cancelled") order.cancelledAt = now;
            if (status === "refunded") {
              order.refundedAt = now;
              order.refundedAmount = Math.max(0, Number(order.total) || 0);
              if (order.payment) {
                order.payment.status = "refunded";
                order.payment.refundedAt = now;
              }
            }
            order.status = status;
            order.statusHistory.push({
              status,
              note: note || `Bulk status update to ${status}`,
              updatedBy: req.user._id,
              updatedAt: now,
            });
            await order.save({ session });
            modifiedCount += 1;
          }
        });
        if (outcome) {
          return res.status(outcome.status).json({ success: false, message: outcome.message });
        }
        return res.json({
          success: true,
          message: `Updated ${modifiedCount} orders`,
          result: { modifiedCount },
        });
      } finally {
        await session.endSession();
      }
    }

    const result = await Order.updateMany(
      { _id: { $in: orderIds } },
      {
        $set: { status },
        $push: {
          statusHistory: {
            status,
            note: note || `Bulk status update to ${status}`,
            updatedBy: req.user._id,
            updatedAt: new Date()
          }
        }
      }
    );

    res.json({
      success: true,
      message: `Updated ${result.modifiedCount} orders`,
      result,
    });
  } catch (error) {
    console.error("Bulk update error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

module.exports = {
  // User functions
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  getPaymentDetails,
  getOrderTracking,
  trackOrderByNumber,
  trackAdminOrderByNumber,

  // Admin/Editor functions
  getAllOrders,
  updateOrderStatus,
  updatePaymentStatus,
  addTrackingInfo,
  getOrderStats,
  updatePendingOrderItems,
  verifyPayment,
  bulkUpdateOrderStatus,
};