// routes/order.routes.js
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { protect, optionalProtect } = require('../middleware/auth.middleware');
const { authorizePermission } = require('../middleware/rolePermissions');
const {
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  getPaymentDetails,
  getOrderTracking,
  trackOrderByNumber,
  trackAdminOrderByNumber,
  getAllOrders,
  updateOrderStatus,
  updatePaymentStatus,
  addTrackingInfo,
  getOrderStats,
  updatePendingOrderItems,
  verifyPayment,
  bulkUpdateOrderStatus
} = require('../controllers/order.controller');
const {
  createBkashPayment,
} = require('../controllers/bkash.controller');
const {
  downloadInvoice,
  previewInvoice
} = require('../controllers/invoice.controller');

const publicOrderTrackingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many order lookup attempts. Please try again later.",
  },
});

// Checkout accepts guest customers; all order-management routes stay protected.
router.post('/checkout', optionalProtect, createOrder);
router.get('/track', publicOrderTrackingLimiter, trackOrderByNumber);

// Admin/Editor routes
router.get('/admin/track/:orderNumber', protect, authorizePermission('orders:read'), trackAdminOrderByNumber);
router.get('/stats/dashboard', protect, authorizePermission('analytics:read'), getOrderStats);
router.get('/stats/summary', protect, authorizePermission('orders:read'), getOrderStats);
router.get('/', protect, authorizePermission('orders:read'), getAllOrders);
router.put('/bulk-status', protect, authorizePermission('orders:manage'), bulkUpdateOrderStatus);
router.put('/:id', protect, authorizePermission('orders:manage'), updatePendingOrderItems);
router.put('/:id/status', protect, authorizePermission('orders:manage'), updateOrderStatus);
router.put('/:id/payment', protect, authorizePermission('orders:manage'), updatePaymentStatus);
router.put('/:id/tracking', protect, authorizePermission('orders:manage'), addTrackingInfo);

// User routes
router.get('/my-orders', protect, getMyOrders);
router.post('/:id/bkash', protect, createBkashPayment);
router.get('/:id', protect, getOrderById);
router.get('/:id/payment', protect, getPaymentDetails);
router.get('/:id/tracking', protect, getOrderTracking);
router.put('/:id/cancel', protect, cancelOrder);
router.get('/:orderId/invoice', protect, downloadInvoice);
router.get('/:orderId/invoice/preview', protect, previewInvoice);

// Fail-closed until a provider-backed verification flow is configured.
router.post('/verify-payment', verifyPayment);

module.exports = router;