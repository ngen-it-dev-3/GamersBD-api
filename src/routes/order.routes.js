// routes/order.routes.js
const express = require('express');
const router = express.Router();
const { protect, optionalProtect, authorize } = require('../middleware/auth.middleware');
const {
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  getPaymentDetails,
  getOrderTracking,
  trackOrderByNumber,
  getAllOrders,
  updateOrderStatus,
  updatePaymentStatus,
  addTrackingInfo,
  getOrderStats,
  verifyPayment,
  bulkUpdateOrderStatus
} = require('../controllers/order.controller');
const {
  downloadInvoice,
  previewInvoice
} = require('../controllers/invoice.controller');

// Checkout accepts guest customers; all order-management routes stay protected.
router.post('/checkout', optionalProtect, createOrder);
router.get('/track', trackOrderByNumber);

// Admin/Editor routes
router.get('/stats/dashboard', protect, authorize('admin', 'editor'), getOrderStats);
router.get('/', protect, authorize('admin', 'editor'), getAllOrders);
router.put('/bulk-status', protect, authorize('admin'), bulkUpdateOrderStatus);
router.put('/:id/status', protect, authorize('admin', 'editor'), updateOrderStatus);
router.put('/:id/payment', protect, authorize('admin', 'editor'), updatePaymentStatus);
router.put('/:id/tracking', protect, authorize('admin', 'editor'), addTrackingInfo);

// User routes
router.get('/my-orders', protect, getMyOrders);
router.get('/:id', protect, getOrderById);
router.get('/:id/payment', protect, getPaymentDetails);
router.get('/:id/tracking', protect, getOrderTracking);
router.put('/:id/cancel', protect, cancelOrder);
router.get('/:orderId/invoice', protect, downloadInvoice);
router.get('/:orderId/invoice/preview', protect, previewInvoice);

// Public webhook (no auth)
router.post('/verify-payment', verifyPayment);

module.exports = router;