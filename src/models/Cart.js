const mongoose = require('mongoose');

const cartItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: true
  },
  variantId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
  },
  quantity: {
    type: Number,
    required: true,
    min: 1,
    default: 1
  },
  platform: {
    type: String,
    default: 'PS5'
  },
  addedAt: {
    type: Date,
    default: Date.now
  }
});

const cartSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  items: [cartItemSchema],
  couponCode: {
    type: String,
    default: null
  },
  discountAmount: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

// Virtual for subtotal
cartSchema.virtual('subtotal').get(function() {
  return this.items.reduce((total, item) => {
    const product = item.product;
    if (!product || typeof product !== "object") return total;

    const variant = item.variantId && product.variants?.id(item.variantId);
    const basePrice = Number(variant?.price ?? product.price) || 0;
    const discountPrice =
      variant?.discountPrice != null
        ? Number(variant.discountPrice)
        : variant?.price == null
          ? Number(product.discountPrice)
          : 0;
    const price =
      discountPrice > 0 && discountPrice < basePrice
        ? discountPrice
        : basePrice;
    return total + price * item.quantity;
  }, 0);
});

// Virtual for total items
cartSchema.virtual('totalItems').get(function() {
  return this.items.reduce((total, item) => total + item.quantity, 0);
});

cartSchema.set('toJSON', { virtuals: true });
cartSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Cart', cartSchema);