const Cart = require("../models/Cart");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/apiResponse");

const MAX_ITEM_QUANTITY = Number(process.env.MAX_ITEM_QUANTITY) || 20;

const getOrCreateCart = async (userId) => {
  let cart = await Cart.findOne({ user: userId });
  if (!cart) {
    cart = await Cart.create({ user: userId, items: [] });
  }
  return cart;
};

const CART_PRODUCT_SELECT =
  "slug images gstRate price discountPrice title stock isActive weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight";

const syncAndPopulateCart = async (cart) => {
  await cart.populate("items.product", CART_PRODUCT_SELECT);

  let needsSave = false;
  const validItems = [];

  for (const item of cart.items) {
    // Drop items whose product no longer exists in the database
    if (!item.product) {
      needsSave = true;
      continue;
    }

    const livePrice =
      item.product.discountPrice > 0 ? item.product.discountPrice : item.product.price;
    const liveImage = item.product.images?.[0]?.url || item.image;
    const liveGstRate = item.product.gstRate || null;

    if (item.name !== item.product.title) {
      item.name = item.product.title;
      needsSave = true;
    }
    if (Number(item.price) !== Number(livePrice)) {
      item.price = Number(livePrice);
      needsSave = true;
    }
    if (liveImage && item.image !== liveImage) {
      item.image = liveImage;
      needsSave = true;
    }
    if (item.gstRate !== liveGstRate) {
      item.gstRate = liveGstRate;
      needsSave = true;
    }

    validItems.push(item);
  }

  if (validItems.length !== cart.items.length) {
    cart.items = validItems;
    needsSave = true;
  }

  if (needsSave) {
    await cart.save();
    await cart.populate("items.product", CART_PRODUCT_SELECT);
  }

  return cart;
};

// @desc    Get current user's cart
// @route   GET /api/cart
// @access  Private
const getCart = asyncHandler(async (req, res) => {
  const cart = await getOrCreateCart(req.user._id);
  await syncAndPopulateCart(cart);
  return sendSuccess(res, 200, "Cart fetched successfully", cart);
});

// @desc    Add item to cart
// @route   POST /api/cart/items
// @access  Private
const addItemToCart = asyncHandler(async (req, res) => {
  const { productId, variantId, quantity = 1, color = "", size = "" } = req.body;

  const product = await Product.findById(productId).populate("seller", "sellerProfile.isVacationMode sellerProfile.businessName");
  if (!product || !product.isActive) {
    throw ApiError.notFound("Product not found");
  }

  if (product.seller?.sellerProfile?.isVacationMode) {
    throw ApiError.badRequest(
      `"${product.title}" cannot be added to cart because the merchant is currently on vacation.`
    );
  }

  let availableStock = product.stock;
  if (variantId) {
    const variant = product.variants.id(variantId);
    if (!variant) throw ApiError.notFound("Product variant not found");
    availableStock = variant.stock;
  }

  if (availableStock < quantity) {
    throw ApiError.badRequest(`Only ${availableStock} items in stock`);
  }

  const cart = await getOrCreateCart(req.user._id);

  const existingItem = cart.items.find(
    (item) =>
      item.product.toString() === productId &&
      String(item.variantId || "") === String(variantId || "")
  );

  const currentCartQty = existingItem ? existingItem.quantity : 0;
  const requestedTotalQty = currentCartQty + Number(quantity);

  if (requestedTotalQty > MAX_ITEM_QUANTITY) {
    throw ApiError.badRequest(
      `You can order at most ${MAX_ITEM_QUANTITY} units of "${product.title}" at a time`
    );
  }

  if (availableStock < requestedTotalQty) {
    throw ApiError.badRequest(
      `Cannot add ${quantity} item(s). Only ${availableStock} in stock (${currentCartQty} already in cart)`
    );
  }

  const price = product.discountPrice > 0 ? product.discountPrice : product.price;

  if (existingItem) {
    existingItem.quantity = requestedTotalQty;
    if (product.gstRate) existingItem.gstRate = product.gstRate;
  } else {
    cart.items.push({
      product: product._id,
      variantId: variantId || null,
      name: product.title,
      image: product.images?.[0]?.url || "",
      price,
      color,
      size,
      quantity: Number(quantity),
      gstRate: product.gstRate || null,
    });
  }

  await cart.save();
  await syncAndPopulateCart(cart);

  return sendSuccess(res, 200, "Item added to cart", cart);
});

// @desc    Update cart item quantity
// @route   PUT /api/cart/items/:itemId
// @access  Private
const updateCartItem = asyncHandler(async (req, res) => {
  const { quantity } = req.body;
  const newQty = Number(quantity);

  if (!newQty || newQty < 1) {
    throw ApiError.badRequest("Quantity must be at least 1");
  }
  if (newQty > MAX_ITEM_QUANTITY) {
    throw ApiError.badRequest(`You can order at most ${MAX_ITEM_QUANTITY} units at a time`);
  }

  const cart = await getOrCreateCart(req.user._id);
  const item = cart.items.id(req.params.itemId);

  if (!item) {
    throw ApiError.notFound("Cart item not found");
  }

  // Stock check
  const product = await Product.findById(item.product);
  if (!product || !product.isActive) {
    throw ApiError.badRequest("This product is no longer available");
  }

  let availableStock = product.stock;
  if (item.variantId) {
    const variant = product.variants.id(item.variantId);
    if (!variant) {
      throw ApiError.badRequest("This product variant is no longer available");
    }
    availableStock = variant.stock;
  }

  if (availableStock < newQty) {
    throw ApiError.badRequest(`Only ${availableStock} item(s) available in stock`);
  }

  item.quantity = newQty;
  if (product.gstRate) {
    item.gstRate = product.gstRate;
  }
  await cart.save();
  await syncAndPopulateCart(cart);

  return sendSuccess(res, 200, "Cart item updated", cart);
});

// @desc    Remove item from cart
// @route   DELETE /api/cart/items/:itemId
// @access  Private
const removeCartItem = asyncHandler(async (req, res) => {
  const cart = await getOrCreateCart(req.user._id);
  const item = cart.items.id(req.params.itemId);

  if (!item) {
    throw ApiError.notFound("Cart item not found");
  }

  cart.items.pull(req.params.itemId);
  await cart.save();
  await syncAndPopulateCart(cart);

  return sendSuccess(res, 200, "Item removed from cart", cart);
});

// @desc    Clear entire cart
// @route   DELETE /api/cart
// @access  Private
const clearCart = asyncHandler(async (req, res) => {
  const cart = await getOrCreateCart(req.user._id);
  cart.items = [];
  cart.coupon = { code: null, discountType: null, discountValue: 0, maxDiscountAmount: null };
  await cart.save();

  return sendSuccess(res, 200, "Cart cleared successfully", cart);
});

// @desc    Apply coupon to cart
// @route   POST /api/cart/coupon
// @access  Private
const applyCoupon = asyncHandler(async (req, res) => {
  const { code } = req.body;

  const coupon = await Coupon.findOne({ code: code.toUpperCase() });
  if (!coupon || !coupon.isValid()) {
    throw ApiError.badRequest("Invalid or expired coupon code");
  }

  if (coupon.usersUsed.some((u) => u.toString() === req.user._id.toString())) {
    throw ApiError.badRequest("You have already used this coupon");
  }

  const cart = await getOrCreateCart(req.user._id);

  if (coupon.scope === "seller" && coupon.seller) {
    const productIds = cart.items.map((it) => it.product);
    const sellerProducts = await Product.find({
      _id: { $in: productIds },
      seller: coupon.seller,
    }).select("_id");
    const sellerProductIds = new Set(sellerProducts.map((p) => p._id.toString()));
    const eligibleSubtotal = cart.items
      .filter((it) => sellerProductIds.has(it.product.toString()))
      .reduce((sum, it) => sum + (it.price * it.quantity), 0);

    if (eligibleSubtotal <= 0) {
      throw ApiError.badRequest("This coupon only applies to products from the issuing merchant");
    }
    if (eligibleSubtotal < coupon.minPurchaseAmount) {
      throw ApiError.badRequest(
        `Minimum purchase of ₹${coupon.minPurchaseAmount} required from this seller for coupon ${coupon.code}`
      );
    }
  } else {
    if (cart.subtotal < coupon.minPurchaseAmount) {
      throw ApiError.badRequest(`Minimum purchase of ₹${coupon.minPurchaseAmount} required for this coupon`);
    }
  }

  cart.coupon = {
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    maxDiscountAmount: coupon.maxDiscountAmount || null,
  };

  await cart.save();
  await cart.populate(
    "items.product",
    "gstRate price discountPrice title stock isActive weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight"
  );

  return sendSuccess(res, 200, "Coupon applied successfully", cart);
});

// @desc    Remove coupon from cart
// @route   DELETE /api/cart/coupon
// @access  Private
const removeCoupon = asyncHandler(async (req, res) => {
  const cart = await getOrCreateCart(req.user._id);
  cart.coupon = { code: null, discountType: null, discountValue: 0, maxDiscountAmount: null };
  await cart.save();
  await cart.populate(
    "items.product",
    "gstRate price discountPrice title stock isActive weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight"
  );

  return sendSuccess(res, 200, "Coupon removed", cart);
});

module.exports = {
  getCart,
  addItemToCart,
  updateCartItem,
  removeCartItem,
  clearCart,
  applyCoupon,
  removeCoupon,
};
