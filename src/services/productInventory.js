const getId = (value) => String(value?._id || value || "");

const getEffectivePrice = (product, variant) => {
  const basePrice = Number(variant?.price ?? product.price) || 0;
  const discountPrice =
    variant?.discountPrice != null
      ? Number(variant.discountPrice)
      : variant?.price == null
        ? Number(product.discountPrice)
        : 0;

  return discountPrice > 0 && discountPrice < basePrice
    ? discountPrice
    : basePrice;
};

const resolveProductSelection = (product, variantId) => {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length === 0) {
    if (variantId) throw new Error("This product has no selectable variants");
    return {
      variant: null,
      price: getEffectivePrice(product),
      stock: Number(product.stock) || 0,
    };
  }

  if (!variantId) throw new Error("Choose a product variant");

  const variant = variants.find(
    (candidate) =>
      getId(candidate) === String(variantId) && candidate.isActive !== false,
  );
  if (!variant) throw new Error("The selected product variant is unavailable");

  return {
    variant,
    price: getEffectivePrice(product, variant),
    stock: Number(variant.stock) || 0,
  };
};

const reserveProductStock = (Product, item, session) => {
  const options = { new: false };
  if (session) options.session = session;

  if (item.variantId) {
    return Product.findOneAndUpdate(
      {
        _id: item.product,
        isActive: true,
        variants: {
          $elemMatch: {
            _id: item.variantId,
            isActive: { $ne: false },
            stock: { $gte: item.quantity },
          },
        },
      },
      {
        $inc: {
          stock: -item.quantity,
          soldCount: item.quantity,
          "variants.$.stock": -item.quantity,
        },
      },
      options,
    );
  }

  return Product.findOneAndUpdate(
    {
      _id: item.product,
      isActive: true,
      stock: { $gte: item.quantity },
    },
    {
      $inc: {
        stock: -item.quantity,
        soldCount: item.quantity,
      },
    },
    options,
  );
};

const releaseProductStock = (Product, item, session) => {
  const options = {};
  if (session) options.session = session;

  if (item.variantId) {
    return Product.findOneAndUpdate(
      { _id: item.product, "variants._id": item.variantId },
      {
        $inc: {
          stock: item.quantity,
          soldCount: -item.quantity,
          "variants.$.stock": item.quantity,
        },
      },
      options,
    );
  }

  return Product.findByIdAndUpdate(
    item.product,
    { $inc: { stock: item.quantity, soldCount: -item.quantity } },
    options,
  );
};

module.exports = {
  releaseProductStock,
  reserveProductStock,
  resolveProductSelection,
};
