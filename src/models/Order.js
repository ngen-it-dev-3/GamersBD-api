const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: true
  },
  variantId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
  },
  variantSku: String,
  variantLabel: String,
  variantAttributes: [{
    name: { type: String, required: true },
    value: { type: String, required: true },
  }],
  quantity: {
    type: Number,
    required: true,
    min: 1
  },
  platform: String,
  priceAtTime: {
    type: Number,
    required: true
  }
});

const trackingHistorySchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'processing', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'cancelled', 'refunded', 'partially_refunded', 'on_hold'],
    required: true
  },
  note: String,
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

const afterSalesEventSchema = new mongoose.Schema({
  status: { type: String, required: true },
  note: { type: String, default: '' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedAt: { type: Date, default: Date.now }
}, { _id: false });

const afterSalesRequestSchema = new mongoose.Schema({
  type: { type: String, enum: ['return', 'warranty'], required: true },
  reason: {
    type: String,
    enum: ['changed_mind', 'damaged_on_delivery', 'wrong_item', 'warranty_defect'],
    required: true
  },
  warrantyIssue: {
    type: String,
    enum: ['manufacturing_defect', 'physical_damage', 'misuse', 'unauthorized_repair']
  },
  status: {
    type: String,
    enum: [
      'requested', 'approved', 'rejected', 'inspection', 'repairing',
      'repair_completed', 'replacement_approved', 'replacement_unavailable',
      'replacement_completed', 'refund_approved', 'refund_initiated', 'completed'
    ],
    default: 'requested'
  },
  items: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, min: 1 },
    nameAtRequest: { type: String, required: true }
  }],
  details: { type: String, required: true, maxlength: 2000 },
  unusedOriginalPackaging: { type: Boolean, default: false },
  productOpened: { type: Boolean, default: false },
  evidenceUrls: [{ type: String, maxlength: 2048 }],
  refundMethod: {
    type: String,
    enum: ['original_payment', 'bkash', 'nagad', 'rocket', 'bank_transfer', 'store_credit', 'wallet']
  },
  refundReference: { type: String, maxlength: 120 },
  refundAmount: { type: Number, min: 0 },
  refundApprovedAt: Date,
  refundInitiatedAt: Date,
  refundExpectedBy: Date,
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  events: { type: [afterSalesEventSchema], default: [] }
}, { timestamps: true });

const paymentDetailsSchema = new mongoose.Schema({
  method: {
    type: String,
    enum: ['bkash', 'nagad', 'rocket', 'credit_card', 'debit_card', 'cash_on_delivery'],
    required: true
  },
  transactionId: String,
  reference: String,
  bkashPaymentId: String,
  bkashSignature: String,
  bkashCreateInProgress: {
    type: Boolean,
    default: false
  },
  reservationExpiresAt: Date,
  amount: Number,
  currency: {
    type: String,
    default: 'BDT'
  },
  status: {
    type: String,
    enum: ['pending', 'completed', 'failed', 'refunded', 'partially_refunded'],
    default: 'pending'
  },
  mobileNumber: String,
  cardLast4: String,
  cardBrand: String,
  gatewayResponse: mongoose.Schema.Types.Mixed,
  requestedAt: Date,
  completedAt: Date,
  refundedAt: Date
});

const orderSchema = new mongoose.Schema({
  orderNumber: {
    type: String,
    unique: true,
    sparse: true
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  items: [orderItemSchema],
  
  subtotal: { type: Number, required: true },
  shippingCost: { type: Number, default: 0 },
  tax: { type: Number, default: 0 },
  discount: { type: Number, default: 0 },
  total: { type: Number, required: true },
  refundedAmount: { type: Number, min: 0 },
  couponId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Coupon',
  },
  couponCode: String,
  couponDiscount: { type: Number, default: 0 },
  couponUsageReleasedAt: Date,
  
  payment: paymentDetailsSchema,
  
  status: {
    type: String,
    enum: [
      'pending', 'confirmed', 'processing', 'shipped', 
      'in_transit', 'out_for_delivery', 'delivered', 
      'cancelled', 'refunded', 'partially_refunded', 'on_hold'
    ],
    default: 'pending'
  },
  
  statusHistory: [trackingHistorySchema],
  afterSalesRequests: { type: [afterSalesRequestSchema], default: [] },
  
  trackingNumber: String,
  carrier: String,
  trackingUrl: String,
  estimatedDelivery: Date,
  actualDelivery: Date,
  
  shippingAddress: {
    fullName: { type: String, required: true },
    addressLine1: { type: String, required: true },
    addressLine2: String,
    city: { type: String, required: true },
    state: { type: String, required: true },
    postalCode: { type: String, required: true },
    country: { type: String, required: true },
    phone: { type: String, required: true }
  },
  
  billingAddress: {
    fullName: String,
    addressLine1: String,
    addressLine2: String,
    city: String,
    state: String,
    postalCode: String,
    country: String,
    phone: String
  },
  
  notes: String,
  adminNotes: String,
  
  placedAt: Date,
  confirmedAt: Date,
  processedAt: Date,
  shippedAt: Date,
  inTransitAt: Date,
  outForDeliveryAt: Date,
  deliveredAt: Date,
  cancelledAt: Date,
  stockReleasedAt: Date,
  refundedAt: Date,
  partiallyRefundedAt: Date,
  onHoldAt: Date
}, {
  timestamps: true
});

// ✅ FIXED: Proper pre-save middleware with async/await and next()
orderSchema.pre('save', async function() {
  if (!this.orderNumber) {
    const date = new Date();
    const year = date.getFullYear().toString().slice(-2);
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);
    const Order = mongoose.model('Order');
    const count = await Order.countDocuments({
      createdAt: { $gte: startOfDay, $lte: endOfDay }
    });
    this.orderNumber = `ORD-${year}${month}${day}-${(count + 1).toString().padStart(4, '0')}`;
  }
});

// Add index for better query performance
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ orderNumber: 1 });
orderSchema.index({ status: 1 });
orderSchema.index({
  status: 1,
  'payment.method': 1,
  'payment.status': 1,
  'payment.reservationExpiresAt': 1
});

module.exports = mongoose.model('Order', orderSchema);