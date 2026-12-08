const Cart = require("../models/Cart");
const Product = require("../models/Product");
const mongoose = require("mongoose");
const { resolveProductSelection } = require("../services/productInventory");

// Helper function to calculate cart totals
const calculateCartTotals = (items) => {
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
  const issues = [];
  const subtotal = items.reduce((sum, item) => {
    if (!item.product) {
      issues.push({
        itemId: String(item._id),
        message: "Product is no longer available",
      });
      return sum;
    }
    try {
      const { price } = resolveProductSelection(item.product, item.variantId);
      return sum + price * item.quantity;
    } catch (error) {
      issues.push({
        itemId: String(item._id),
        productName: item.product.name,
        message: error.message,
      });
      return sum;
    }
  }, 0);
  return { totalItems, subtotal, issues };
};

// Helper function to populate cart items
const populateCart = async (cart) => {
  if (cart && cart.items.length > 0) {
    await cart.populate({
      path: "items.product",
      select: "name price discountPrice images mainImage stock category slug platform description variants",
    });
  }
  return cart;
};

// @desc    Get user's cart
// @route   GET /api/cart
// @access  Private
const getCart = async (req, res) => {
  try {
    
    let cart = await Cart.findOne({ user: req.user._id });

    if (!cart) {
      cart = await Cart.create({
        user: req.user._id,
        items: [],
      });
    }

    await populateCart(cart);
    
    const { totalItems, subtotal, issues } = calculateCartTotals(cart.items);

    res.json({
      success: true,
      cart: {
        _id: cart._id,
        items: cart.items.map(item => {
          if (!item.product) {
            return {
              _id: item._id,
              product: {
                _id: "",
                name: "Unavailable product",
                price: 0,
                finalPrice: 0,
                images: [],
                stock: 0,
              },
              quantity: item.quantity,
              platform: item.platform,
              variantId: item.variantId || null,
              unavailableReason: "This product is no longer available",
              addedAt: item.addedAt,
            };
          }
          let selection;
          let unavailableReason;
          try {
            selection = resolveProductSelection(item.product, item.variantId);
          } catch (error) {
            selection = { variant: null, price: 0, stock: 0 };
            unavailableReason = error.message;
          }
          return ({
          _id: item._id,
          product: {
            _id: item.product._id,
            name: item.product.name,
            price: selection.variant?.price ?? item.product.price,
            discountPrice: item.product.discountPrice,
            finalPrice: selection.price,
            images: item.product.images || [],
            mainImage: item.product.mainImage,
            stock: selection.stock,
            slug: item.product.slug,
            platform: item.product.platform
          },
          variantId: item.variantId || null,
          unavailableReason,
          variant: selection.variant
            ? {
                _id: selection.variant._id,
                label: selection.variant.label,
                sku: selection.variant.sku,
                attributes: selection.variant.attributes,
                image: selection.variant.image,
                    price: selection.variant.price,
                    discountPrice: selection.variant.discountPrice,
                    stock: selection.variant.stock,
              }
            : null,
          quantity: item.quantity,
          platform: item.platform,
          addedAt: item.addedAt
          });
        }),
        totalItems,
        subtotal,
        finalTotal: subtotal,
        issues,
        couponCode: cart.couponCode,
        discountAmount: cart.discountAmount || 0,
        createdAt: cart.createdAt,
        updatedAt: cart.updatedAt
      },
    });
  } catch (error) {
    console.error("Get cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Add item to cart
// @route   POST /api/cart/add
// @access  Private
const addToCart = async (req, res) => {

  try {
    const { productId, variantId, quantity = 1, platform = "PS5" } = req.body;
    const requestedQuantity = Number(quantity);

    if (
      !mongoose.isValidObjectId(productId) ||
      !Number.isInteger(requestedQuantity) ||
      requestedQuantity < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required",
      });
    }

    // Check product exists and has stock
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    let selection;
    try {
      selection = resolveProductSelection(product, variantId);
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message });
    }

    if (selection.stock < requestedQuantity) {
      return res.status(400).json({
        success: false,
        message: `Only ${selection.stock} items available`,
      });
    }

    // Find or create cart
    let cart = await Cart.findOne({ user: req.user._id });

    if (!cart) {
      cart = new Cart({
        user: req.user._id,
        items: [],
      });
    }

    // Check if product already in cart
    const existingItemIndex = cart.items.findIndex(
      (item) =>
        item.product.toString() === productId &&
        String(item.variantId || "") === String(selection.variant?._id || ""),
    );

    if (existingItemIndex > -1) {
      // Update quantity
      const newQuantity = cart.items[existingItemIndex].quantity + requestedQuantity;

      if (selection.stock < newQuantity) {
        return res.status(400).json({
          success: false,
          message: `Cannot add ${requestedQuantity} more. Only ${selection.stock - cart.items[existingItemIndex].quantity} available.`,
        });
      }

      cart.items[existingItemIndex].quantity = newQuantity;
    } else {
      // Add new item
      cart.items.push({
        product: productId,
        variantId: selection.variant?._id || null,
        quantity: requestedQuantity,
        platform,
      });
    }

    await cart.save();
    await populateCart(cart);
    
    const { totalItems, subtotal } = calculateCartTotals(cart.items);

    res.json({
      success: true,
      message: "Item added to cart",
      cart: {
        _id: cart._id,
        items: cart.items,
        totalItems,
        subtotal,
        finalTotal: subtotal
      },
    });
  } catch (error) {
    console.error("Add to cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Update cart item quantity
// @route   PUT /api/cart/update/:itemId
// @access  Private
const updateCartItem = async (req, res) => {
  try {
    const { quantity } = req.body;
    const { itemId } = req.params;


    const requestedQuantity = Number(quantity);
    if (
      !mongoose.isValidObjectId(productId) ||
      !Number.isInteger(requestedQuantity) ||
      requestedQuantity < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Quantity must be at least 1",
      });
    }

    const cart = await Cart.findOne({ user: req.user._id });

    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found",
      });
    }

    const itemIndex = cart.items.findIndex(
      (item) => item._id.toString() === itemId
    );

    if (itemIndex === -1) {
      return res.status(404).json({
        success: false,
        message: "Item not found in cart",
      });
    }

    const product = await Product.findById(cart.items[itemIndex].product);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    let selection;
    try {
      selection = resolveProductSelection(product, cart.items[itemIndex].variantId);
    } catch (error) {
      return res.status(409).json({ success: false, message: error.message });
    }

    if (selection.stock < requestedQuantity) {
      return res.status(400).json({
        success: false,
        message: `Only ${selection.stock} items available`,
      });
    }

    cart.items[itemIndex].quantity = requestedQuantity;
    await cart.save();
    await populateCart(cart);
    
    const { totalItems, subtotal } = calculateCartTotals(cart.items);

    res.json({
      success: true,
      message: "Cart updated",
      cart: {
        _id: cart._id,
        items: cart.items,
        totalItems,
        subtotal,
        finalTotal: subtotal
      },
    });
  } catch (error) {
    console.error("Update cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Remove item from cart
// @route   DELETE /api/cart/remove/:itemId
// @access  Private
const removeFromCart = async (req, res) => {
  try {
    const { itemId } = req.params;


    const cart = await Cart.findOne({ user: req.user._id });

    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found",
      });
    }

    const originalLength = cart.items.length;
    cart.items = cart.items.filter(
      (item) => item._id.toString() !== itemId
    );

    if (originalLength === cart.items.length) {
      return res.status(404).json({
        success: false,
        message: "Item not found in cart",
      });
    }

    await cart.save();
    await populateCart(cart);
    
    const { totalItems, subtotal } = calculateCartTotals(cart.items);

    res.json({
      success: true,
      message: "Item removed from cart",
      cart: {
        _id: cart._id,
        items: cart.items,
        totalItems,
        subtotal,
        finalTotal: subtotal
      },
    });
  } catch (error) {
    console.error("Remove from cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Clear cart
// @route   DELETE /api/cart/clear
// @access  Private
const clearCart = async (req, res) => {
  try {

    const cart = await Cart.findOne({ user: req.user._id });

    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found",
      });
    }

    cart.items = [];
    await cart.save();

    res.json({
      success: true,
      message: "Cart cleared successfully",
      cart: { _id: cart._id, user: cart.user, items: [], totalItems: 0, subtotal: 0 },
    });
  } catch (error) {
    console.error("Clear cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get cart count
// @route   GET /api/cart/count
// @access  Private
const getCartCount = async (req, res) => {
  try {
    const cart = await Cart.findOne({ user: req.user._id });
    const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0) || 0;

    res.json({
      success: true,
      count,
    });
  } catch (error) {
    console.error("Get cart count error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Validate cart items (check stock)
// @route   GET /api/cart/validate
// @access  Private
const validateCart = async (req, res) => {
  try {
    const cart = await Cart.findOne({ user: req.user._id }).populate("items.product");

    if (!cart || cart.items.length === 0) {
      return res.json({
        success: true,
        valid: false,
        message: "Cart is empty",
        issues: [],
      });
    }

    const issues = [];
    let needsUpdate = false;

    for (const item of cart.items) {
      if (!item.product) {
        issues.push({
          itemId: item._id,
          productId: item.product,
          issue: "Product not found",
        });
        needsUpdate = true;
      } else {
        let selection;
        try {
          selection = resolveProductSelection(item.product, item.variantId);
        } catch (error) {
          issues.push({
            itemId: item._id,
            productId: item.product._id,
            productName: item.product.name,
            issue: error.message,
          });
          needsUpdate = true;
          continue;
        }
        if (selection.stock >= item.quantity) continue;
        issues.push({
          itemId: item._id,
          productId: item.product._id,
          productName: item.product.name,
          requested: item.quantity,
          available: selection.stock,
          issue: "Insufficient stock",
        });
        needsUpdate = true;
      }
    }

    res.json({
      success: true,
      valid: issues.length === 0,
      needsUpdate,
      issues,
    });
  } catch (error) {
    console.error("Validate cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Sync guest cart with user cart after login
// @route   POST /api/cart/sync
// @access  Private
const syncGuestCart = async (req, res) => {
  try {
    const { guestItems } = req.body;
    const userId = req.user._id;


    // Find or create user cart
    let cart = await Cart.findOne({ user: userId });

    if (!cart) {
      cart = await Cart.create({ user: userId, items: [] });
    }

    // If no guest items, just return current cart
    if (!guestItems || !Array.isArray(guestItems) || guestItems.length === 0) {
      await populateCart(cart);
      const { totalItems, subtotal } = calculateCartTotals(cart.items);
      
      return res.json({
        success: true,
        message: "No guest items to sync",
        cart: {
          _id: cart._id,
          items: cart.items,
          totalItems,
          subtotal,
          finalTotal: subtotal
        },
      });
    }

    // Merge guest items with existing cart
    let syncedCount = 0;
    let failedCount = 0;

    for (const guestItem of guestItems) {
      const { productId, variantId, quantity, platform = "PS5" } = guestItem;
      const requestedQuantity = Number(quantity);
      if (!Number.isInteger(requestedQuantity) || requestedQuantity < 1) {
        failedCount++;
        continue;
      }

      // Verify product exists and has stock
      const product = await Product.findById(productId);
      if (!product) {
        console.warn(`⚠️ Product not found: ${productId}, skipping`);
        failedCount++;
        continue;
      }

      let selection;
      try {
        selection = resolveProductSelection(product, variantId);
      } catch (error) {
        failedCount++;
        continue;
      }

      // Check if product already in cart
      const existingItemIndex = cart.items.findIndex(
        (item) =>
          item.product.toString() === productId &&
          String(item.variantId || "") === String(selection.variant?._id || ""),
      );

      if (selection.stock < requestedQuantity) {
        failedCount++;
        continue;
      }

      if (existingItemIndex > -1) {
        const newQuantity = cart.items[existingItemIndex].quantity + requestedQuantity;
        if (newQuantity > selection.stock) {
          failedCount++;
          continue;
        }
        cart.items[existingItemIndex].quantity = newQuantity;
      } else {
        cart.items.push({
          product: productId,
          variantId: selection.variant?._id || null,
          quantity: requestedQuantity,
          platform,
        });
      }
      syncedCount++;
    }

    await cart.save();
    await populateCart(cart);
    
    const { totalItems, subtotal } = calculateCartTotals(cart.items);


    res.json({
      success: true,
      message: `Cart synced successfully. Added ${syncedCount} items.`,
      cart: {
        _id: cart._id,
        items: cart.items,
        totalItems,
        subtotal,
        finalTotal: subtotal
      },
      stats: {
        synced: syncedCount,
        failed: failedCount
      }
    });
  } catch (error) {
    console.error("Sync cart error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Test cart routes
// @route   GET /api/cart/test
// @access  Public
const testCart = (req, res) => {
  res.json({
    success: true,
    message: "Cart routes are working!",
    endpoints: [
      "GET    /api/cart",
      "GET    /api/cart/count",
      "GET    /api/cart/validate",
      "GET    /api/cart/test",
      "POST   /api/cart/add",
      "PUT    /api/cart/update/:itemId",
      "DELETE /api/cart/remove/:itemId",
      "DELETE /api/cart/clear",
      "POST   /api/cart/sync",
    ],
    timestamp: new Date().toISOString()
  });
};

module.exports = {
  getCart,
  addToCart,
  updateCartItem,
  removeFromCart,
  clearCart,
  getCartCount,
  validateCart,
  testCart,
  syncGuestCart,
};