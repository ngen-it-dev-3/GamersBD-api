const mongoose = require("mongoose");
const Order = require("../models/Order");
const {
  addBusinessDays,
  countElapsedBusinessDays,
  getReturnEligibility,
  getWarrantyEligibility,
} = require("../services/afterSales.policy");
const {
  calculateRefundAmount,
  getTotalRefundedAmount,
} = require("../services/afterSales.refunds");

const activeRequestStatuses = [
  "requested",
  "approved",
  "inspection",
  "repairing",
  "repair_completed",
  "replacement_approved",
  "replacement_unavailable",
  "replacement_completed",
  "refund_approved",
  "refund_initiated",
];

const createAfterSalesRequest = async (req, res) => {
  try {
    const {
      type,
      reason,
      warrantyIssue,
      items,
      details,
      unusedOriginalPackaging,
      productOpened,
      evidenceUrls,
    } = req.body;
    if (!["return", "warranty"].includes(type)) {
      return res.status(400).json({ success: false, message: "Request type must be return or warranty." });
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > 10) {
      return res.status(400).json({ success: false, message: "Select between 1 and 10 order items." });
    }
    if (typeof details !== "string" || details.trim().length < 10 || details.trim().length > 2000) {
      return res.status(400).json({ success: false, message: "Details must be between 10 and 2000 characters." });
    }
    if (type === "return" && !["changed_mind", "damaged_on_delivery", "wrong_item"].includes(reason)) {
      return res.status(400).json({ success: false, message: "Select a valid return reason." });
    }
    if (type === "warranty" && reason !== "warranty_defect") {
      return res.status(400).json({ success: false, message: "Select a valid warranty reason." });
    }
    if (
      type === "warranty" &&
      !["manufacturing_defect", "physical_damage", "misuse", "unauthorized_repair"].includes(warrantyIssue)
    ) {
      return res.status(400).json({ success: false, message: "Select the issue type for the warranty claim." });
    }
    if (type === "warranty" && warrantyIssue !== "manufacturing_defect") {
      return res.status(400).json({
        success: false,
        message: "Warranty excludes physical damage, misuse, and unauthorized repairs.",
      });
    }
    const urls = Array.isArray(evidenceUrls) ? evidenceUrls : [];
    if (
      urls.length > 5 ||
      urls.some((value) => {
        try {
          return new URL(value).protocol !== "https:";
        } catch {
          return true;
        }
      })
    ) {
      return res.status(400).json({ success: false, message: "Evidence must contain up to 5 HTTPS image links." });
    }

    const order = await Order.findById(req.params.orderId).populate(
      "items.product",
      "name returnable isPerishable isHygieneProduct isFinalSale expiresAt warrantyMonths",
    );
    if (!order) return res.status(404).json({ success: false, message: "Order not found." });
    if (String(order.user) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "You can only request after-sales support for your own orders." });
    }
    if (!["delivered", "partially_refunded"].includes(order.status)) {
      return res.status(409).json({ success: false, message: "Return or warranty requests are available after delivery." });
    }

    const deliveredAt = order.actualDelivery || order.deliveredAt;
    const requestItems = [];
    const selectedIds = new Set();
    const alreadyRefundedQuantities = new Map();
    for (const existing of order.afterSalesRequests) {
      if (
        existing.type !== "return" ||
        !["refund_approved", "refund_initiated", "completed"].includes(existing.status) ||
        (existing.status === "completed" && !existing.refundInitiatedAt)
      ) {
        continue;
      }
      for (const item of existing.items) {
        const existingProductId = String(item.product);
        alreadyRefundedQuantities.set(
          existingProductId,
          (alreadyRefundedQuantities.get(existingProductId) || 0) + Number(item.quantity || 0),
        );
      }
    }
    for (const requestedItem of items) {
      const productId = String(requestedItem.product || "");
      const quantity = Number(requestedItem.quantity);
      if (!mongoose.Types.ObjectId.isValid(productId) || !Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({ success: false, message: "Each selected item needs a valid product and quantity." });
      }
      if (selectedIds.has(productId)) {
        return res.status(400).json({ success: false, message: "An order item can only be selected once." });
      }
      selectedIds.add(productId);
      const orderItem = order.items.find((item) => String(item.product?._id) === productId);
      const alreadyRefunded = alreadyRefundedQuantities.get(productId) || 0;
      if (!orderItem || quantity + alreadyRefunded > orderItem.quantity) {
        return res.status(400).json({ success: false, message: "Selected quantity exceeds the quantity on this order." });
      }
      const product = orderItem.product;
      const eligibility = type === "return"
        ? getReturnEligibility({
            product,
            deliveredAt,
            reason,
            unusedOriginalPackaging: Boolean(unusedOriginalPackaging),
            productOpened: Boolean(productOpened),
          })
        : getWarrantyEligibility({ product, deliveredAt });
      if (!eligibility.eligible) {
        return res.status(400).json({ success: false, message: `${product.name}: ${eligibility.reason}` });
      }
      const hasActiveDuplicate = order.afterSalesRequests.some(
        (existing) =>
          existing.type === type &&
          activeRequestStatuses.includes(existing.status) &&
          existing.items.some((existingItem) => String(existingItem.product) === productId),
      );
      if (hasActiveDuplicate) {
        return res.status(409).json({ success: false, message: `${product.name} already has an open ${type} request.` });
      }
      requestItems.push({
        product: product._id,
        quantity,
        nameAtRequest: product.name,
      });
    }

    const request = order.afterSalesRequests.create({
      type,
      reason,
      warrantyIssue: type === "warranty" ? warrantyIssue : undefined,
      items: requestItems,
      details: details.trim(),
      unusedOriginalPackaging: Boolean(unusedOriginalPackaging),
      productOpened: Boolean(productOpened),
      evidenceUrls: urls,
      events: [{
        status: "requested",
        note: "Customer submitted the request.",
        updatedBy: req.user._id,
      }],
    });
    order.afterSalesRequests.push(request);
    await order.save();
    return res.status(201).json({ success: true, request });
  } catch (error) {
    console.error("Create after-sales request error:", error);
    return res.status(500).json({ success: false, message: "Unable to submit the after-sales request." });
  }
};

const listAfterSalesRequests = async (req, res) => {
  try {
    const orders = await Order.find({ "afterSalesRequests.0": { $exists: true } })
      .select("orderNumber user status payment afterSalesRequests createdAt")
      .populate("user", "name email")
      .populate("afterSalesRequests.items.product", "name")
      .sort({ updatedAt: -1 })
      .lean();
    const requests = orders.flatMap((order) =>
      order.afterSalesRequests.map((request) => ({ ...request, order })),
    );
    return res.json({ success: true, count: requests.length, requests });
  } catch (error) {
    console.error("List after-sales requests error:", error);
    return res.status(500).json({ success: false, message: "Unable to load after-sales requests." });
  }
};

const updateAfterSalesRequest = async (req, res) => {
  let session;
  let outcome;
  let updatedRequest;
  try {
    const { action, note = "", refundMethod, refundReference } = req.body;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.orderId).session(session);
      if (!order) {
        outcome = { status: 404, message: "Order not found." };
        return;
      }
      const request = order.afterSalesRequests.id(req.params.requestId);
      if (!request) {
        outcome = { status: 404, message: "After-sales request not found." };
        return;
      }

      const transitions = {
        requested: { approve: "approved", reject: "rejected" },
        approved: { receive: "inspection" },
        inspection: request.type === "return"
          ? { approve_refund: "refund_approved", reject: "rejected" }
          : { start_repair: "repairing", reject: "rejected" },
        repairing: { repair_complete: "repair_completed", approve_replacement: "replacement_approved" },
        repair_completed: { complete: "completed" },
        replacement_approved: {
          replacement_sent: "replacement_completed",
          replacement_unavailable: "replacement_unavailable",
        },
        replacement_unavailable: { approve_refund: "refund_approved" },
        replacement_completed: { complete: "completed" },
        refund_approved: { refund_initiated: "refund_initiated" },
        refund_initiated: { complete: "completed" },
      };
      const nextStatus = transitions[request.status]?.[action];
      if (!nextStatus) {
        outcome = {
          status: 409,
          message: `Action ${action} is not valid while request is ${request.status}.`,
        };
        return;
      }
      if (
        ["rejected", "refund_approved"].includes(nextStatus) &&
        (!String(note).trim() || String(note).trim().length > 1000)
      ) {
        outcome = {
          status: 400,
          message: "A staff decision note (including the shipping-fee decision for refunds) is required.",
        };
        return;
      }
      if (nextStatus === "refund_initiated") {
        if (!order.payment) {
          outcome = { status: 409, message: "Order payment details are unavailable." };
          return;
        }
        if (countElapsedBusinessDays(request.refundApprovedAt, new Date()) < 3) {
          outcome = {
            status: 409,
            message: "Refund initiation must be recorded 3–7 business days after refund approval.",
          };
          return;
        }
        const isCod = order.payment.method === "cash_on_delivery";
        const codMethods = ["bkash", "nagad", "rocket", "bank_transfer", "store_credit", "wallet"];
        if (isCod ? !codMethods.includes(refundMethod) : refundMethod !== "original_payment") {
          outcome = {
            status: 400,
            message: isCod
              ? "Choose an agreed MFS, bank transfer, store credit, or wallet refund method."
              : "Online payments must be refunded to the original payment method.",
          };
          return;
        }
        request.refundMethod = refundMethod;
        request.refundReference = String(refundReference || "").trim();
        request.refundInitiatedAt = new Date();
      }
      if (nextStatus === "refund_approved") {
        if (!order.payment) {
          outcome = { status: 409, message: "Order payment details are unavailable." };
          return;
        }
        const refundAmount = calculateRefundAmount(order, request);
        if (refundAmount <= 0) {
          outcome = {
            status: 409,
            message: "The approved request has no remaining refundable amount.",
          };
          return;
        }
        request.refundAmount = refundAmount;
        request.refundApprovedAt = new Date();
        request.refundExpectedBy = addBusinessDays(request.refundApprovedAt, 7);

        const total = Math.max(0, Number(order.total) || 0);
        order.refundedAmount = Math.min(
          total,
          Math.round((getTotalRefundedAmount(order) + refundAmount) * 100) / 100,
        );
        const fullyRefunded = order.refundedAmount >= total;
        const orderStatus = fullyRefunded ? "refunded" : "partially_refunded";
        order.status = orderStatus;
        order.payment.status = orderStatus;
        order.payment.refundedAt = new Date();
        if (fullyRefunded) {
          order.refundedAt = new Date();
        } else {
          order.partiallyRefundedAt = new Date();
        }
        order.statusHistory.push({
          status: orderStatus,
          note: String(note).trim(),
          updatedBy: req.user._id,
          updatedAt: new Date(),
        });
      }

      request.status = nextStatus;
      request.reviewedBy = req.user._id;
      request.events.push({
        status: nextStatus,
        note: String(note).trim(),
        updatedBy: req.user._id,
      });
      await order.save({ session });
      updatedRequest = request;
    });
    if (outcome) return res.status(outcome.status).json({ success: false, message: outcome.message });
    return res.json({ success: true, request: updatedRequest });
  } catch (error) {
    console.error("Update after-sales request error:", error);
    return res.status(500).json({ success: false, message: "Unable to update the after-sales request." });
  } finally {
    if (session) await session.endSession();
  }
};

module.exports = {
  createAfterSalesRequest,
  listAfterSalesRequests,
  updateAfterSalesRequest,
};
