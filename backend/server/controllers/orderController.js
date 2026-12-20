const mongoose = require("mongoose");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const Payout = require("../models/Payout");
const User = require("../models/User");
const Cart = require("../models/Cart");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const Notification = require("../models/Notification");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/apiResponse");
const emailService = require("../services/emailService");
const {
  loadCustomerContext,
  emailCustomerOrderStatusUpdate,
  emailCustomerOrderCancelled,
  emailCustomerOrderConfirmation,
  emailCustomerShipmentTracking,
} = require("../utils/orderCustomerNotifications");
const { assertForwardStatusTransition } = require("../utils/orderStatusRules");
const {
  SHIPPING_PLATFORMS,
  getPlatformById,
  buildTrackingUrl,
  buildDefaultShipmentEmailText,
} = require("../config/shippingPlatforms");
const Shipment = require("../models/Shipment");
const shiprocketService = require("../services/shiprocketService");
const {
  resolveSellerLogisticsProfile,
  autoFulfillPlacedOrder,
  normalizeShiprocketStatus,
} = require("../controllers/shippingController");

const PICKED_UP_SHIPMENT_STATUSES = ["Picked Up", "In Transit", "Out for Delivery", "Delivered"];

const PRODUCT_SHIPPING_FIELDS =
  "title slug images sku lyId hsnNumber weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight seller";
const { restoreStockForItems, deductStockForItems } = require("../services/stockService");
const { refundPayment } = require("../services/paymentService");
const {
  handleSubOrderDelivery,
  handleSubOrderCancellation,
} = require("../services/settlementService");
const {
  buildCheckoutSnapshot,
  createOrderFromSnapshot,
  afterOrderPlaced,
  pickShippingAddress,
  assertShippingAddress,
  releaseCoupon,
} = require("../services/checkoutService");

const TAX_RATE = Number(process.env.TAX_RATE) || 0; // 0 default for GST-inclusive catalog prices
const FLAT_SHIPPING_RATE = Number(process.env.FLAT_SHIPPING_RATE) || 99;

const calculateTotals = (cart) => {
  const itemsPrice = cart.subtotal;

  let discountAmount = 0;
  if (cart.coupon?.code) {
    if (cart.coupon.discountType === "percentage") {
      discountAmount = (itemsPrice * cart.coupon.discountValue) / 100;
    } else {
      discountAmount = cart.coupon.discountValue;
    }
  }

  const discountedSubtotal = Math.max(itemsPrice - discountAmount, 0);
  const taxPrice = Math.round(discountedSubtotal * TAX_RATE * 100) / 100;
  const shippingPrice = FLAT_SHIPPING_RATE;
  const totalPrice = Math.round((discountedSubtotal + taxPrice + shippingPrice) * 100) / 100;

  return { itemsPrice, discountAmount, taxPrice, shippingPrice, totalPrice };
};



// @desc    Create a payment intent (deprecated - Stripe removed)
// @route   POST /api/orders/create-payment-intent
// @access  Private
const createPaymentIntent = asyncHandler(async (req, res) => {
  throw ApiError.badRequest("Stripe payments are no longer supported. Please use Razorpay via /api/payments/razorpay/order.");
});

// @desc    Place a Cash on Delivery order
// @route   POST /api/orders
// @access  Private
const createOrder = asyncHandler(async (req, res) => {
  const { shippingAddress, paymentMethod } = req.body;

  if (paymentMethod === "stripe") {
    throw ApiError.badRequest("Stripe payments are no longer supported. Please use Razorpay or Cash on Delivery.");
  }

  if (paymentMethod !== "cod") {
    throw ApiError.badRequest("Online payments must be initiated via /api/payments/razorpay/order.");
  }

  const shipping = pickShippingAddress(shippingAddress);
  assertShippingAddress(shipping);

  if (shiprocketService.isEnabled()) {
    const pinCheck = await shiprocketService.checkPincodeServiceability(shipping.postalCode);
    if (!pinCheck.serviceable) {
      throw ApiError.badRequest(
        `Delivery is currently not serviceable to pincode ${shipping.postalCode}`
      );
    }
    if (!pinCheck.codAvailable) {
      throw ApiError.badRequest(
        `Cash on Delivery is not available for pincode ${shipping.postalCode}. Please use online payment.`
      );
    }
  }

  const snapshot = await buildCheckoutSnapshot(req.user, {
    shippingAddress: shipping,
    paymentMethod: "cod",
  });

  const order = await createOrderFromSnapshot({
    user: req.user,
    snapshot,
    shippingAddress: shipping,
    paymentMethod: "cod",
  });

  await afterOrderPlaced({ user: req.user, order });

  return sendSuccess(res, 201, "Order placed successfully with Cash on Delivery", order);
});



// @desc    Get logged-in user's orders
// @route   GET /api/orders/my-orders
// @access  Private
const getMyOrders = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));

  const orders = await Order.find({ user: req.user._id })
    .sort("-createdAt")
    .skip((page - 1) * limit)
    .limit(limit);

  const total = await Order.countDocuments({ user: req.user._id });

  return sendSuccess(res, 200, "Orders fetched successfully", orders, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
});

// [SINGLE-SELLER MODE] Resolve SubOrder._id -> parent Order._id when connected, and attach parent return/tracking metadata cleanly.
const resolveParentOrderId = async (id) => {
  if (mongoose.isValidObjectId(id)) {
    if (mongoose.connection?.readyState === 1) {
      const sub = await SubOrder.findById(id).select("parentOrder").lean();
      if (sub?.parentOrder) return sub.parentOrder;
    } else if (typeof SubOrder.findOne === "function") {
      const sub = await Promise.resolve(SubOrder.findOne({ _id: id })).catch(() => null);
      if (sub?.parentOrder) return sub.parentOrder;
    }
  }
  return id;
};

const attachParentReturnMetadata = async (formatted, parentOrderId) => {
  if (!parentOrderId || mongoose.connection?.readyState !== 1) return formatted;
  const parent = await Order.findById(parentOrderId)
    .select(
      "orderNumber returnStatus returnReason returnRejectionReason returnPayoutDetails isExchange exchangeDetails cancelReason payment paymentMethod paymentStatus isPaid"
    )
    .lean();
  if (parent) {
    formatted.parentOrderNumber = parent.orderNumber;
    formatted.returnStatus = parent.returnStatus;
    formatted.returnReason = parent.returnReason;
    formatted.returnRejectionReason = parent.returnRejectionReason || "";
    formatted.returnPayoutDetails = parent.returnPayoutDetails || null;
    formatted.isExchange = parent.isExchange;
    formatted.exchangeDetails = parent.exchangeDetails;
    formatted.cancelReason = parent.cancelReason || formatted.cancelReason || "";
    formatted.payment = parent.payment || null;
    formatted.paymentMethod = parent.paymentMethod || formatted.paymentMethod;
    formatted.paymentStatus = parent.paymentStatus || formatted.paymentStatus;
    formatted.isPaid = Boolean(parent.isPaid);
  }
  return formatted;
};

const attachShipmentsToOrder = async (formatted, orderId) => {
  if (!orderId || mongoose.connection?.readyState !== 1) return formatted;
  try {
    const shipments = await Shipment.find({ order: orderId }).sort("-createdAt").lean();
    formatted.shipments = shipments || [];
  } catch {
    formatted.shipments = [];
  }
  return formatted;
};

const cancelShiprocketShipmentIfActive = async (shipment, logPrefix = "[Shiprocket]") => {
  if (!shipment) return;
  if (shiprocketService.isEnabled()) {
    if (shipment.waybillNumber) {
      try {
        await shiprocketService.cancelShipmentAwbs([shipment.waybillNumber]);
      } catch (err) {
        console.error(`${logPrefix} AWB cancel warning:`, err.message);
      }
    }
    if (shipment.shiprocketOrderId) {
      try {
        await shiprocketService.cancelOrders([shipment.shiprocketOrderId]);
      } catch (err) {
        console.error(`${logPrefix} Order cancel warning:`, err.message);
      }
    }
  }
  shipment.status = "Cancelled";
  await shipment.save();
};

const syncSubOrderShipmentToParent = async (subOrder, { platformLabel }) => {
  if (!subOrder?.parentOrder) return;
  const trackingPatch = {
    trackingNumber: subOrder.trackingNumber,
    shippingPlatform: subOrder.shippingPlatform,
    shippingPlatformLabel: subOrder.shippingPlatformLabel,
    trackingUrl: subOrder.trackingUrl,
    trackingAssignedAt: subOrder.trackingAssignedAt,
  };
  const siblings = await SubOrder.find({ parentOrder: subOrder.parentOrder });
  const allShipped = siblings.every((s) => ["shipped", "delivered"].includes(s.orderStatus));
  const updateOps = { $set: trackingPatch };
  if (allShipped) {
    updateOps.$set.orderStatus = "shipped";
    updateOps.$push = {
      statusHistory: {
        status: "shipped",
        note: `Dispatched via ${platformLabel}. AWB: ${subOrder.trackingNumber}`,
      },
    };
  }
  await Order.findByIdAndUpdate(subOrder.parentOrder, updateOps);
};

// @desc    Get single order by id
// @route   GET /api/orders/:id
// @access  Private
const getOrderById = asyncHandler(async (req, res) => {
  const isSeller = req.user.role === "seller";
  const isAdmin = req.user.role === "admin";

  // If caller is seller, look up their specific SubOrder
  if (isSeller) {
    let subOrderQuery = mongoose.isValidObjectId(req.params.id)
      ? { $or: [{ _id: req.params.id }, { parentOrder: req.params.id }] }
      : { subOrderNumber: req.params.id };

    const subOrder = await SubOrder.findOne({ ...subOrderQuery, seller: req.user._id })
      .populate("customer", "name email phone")
      .populate("items.product", PRODUCT_SHIPPING_FIELDS);

    if (subOrder) {
      const formatted = subOrder.toObject();
      formatted.orderNumber = subOrder.subOrderNumber;
      formatted.user = subOrder.customer;
      await attachParentReturnMetadata(formatted, subOrder.parentOrder);
      await attachShipmentsToOrder(formatted, subOrder.parentOrder);
      return sendSuccess(res, 200, "Sub-order fetched successfully", formatted);
    }
  }

  const order = await Order.findById(req.params.id)
    .populate("user", "name email phone")
    .populate("items.product", PRODUCT_SHIPPING_FIELDS)
    .populate("subOrders");

  if (!order) {
    throw ApiError.notFound("Order not found");
  }

  if (order.user._id.toString() !== req.user._id.toString() && !isSeller && !isAdmin) {
    throw ApiError.forbidden("You do not have access to this order");
  }

  // If seller queried parent order ID but has no items in it
  if (isSeller && !isAdmin) {
    const sellerSubOrder = await SubOrder.findOne({ parentOrder: order._id, seller: req.user._id })
      .populate("customer", "name email phone")
      .populate("items.product", PRODUCT_SHIPPING_FIELDS);
    if (!sellerSubOrder) {
      throw ApiError.forbidden("You do not have items in this order");
    }
    const formatted = sellerSubOrder.toObject();
    formatted.orderNumber = sellerSubOrder.subOrderNumber;
    formatted.user = sellerSubOrder.customer;
    await attachParentReturnMetadata(formatted, sellerSubOrder.parentOrder);
    await attachShipmentsToOrder(formatted, sellerSubOrder.parentOrder);
    return sendSuccess(res, 200, "Sub-order fetched successfully", formatted);
  }

  const orderObj = order.toObject ? order.toObject() : order;
  await attachShipmentsToOrder(orderObj, order._id);
  return sendSuccess(res, 200, "Order fetched successfully", orderObj);
});

/**
 * Enforces strict tenant ownership whenever a seller attempts to manage or ship an order.
 */
const assertSellerOwnsOrder = async (order, reqUser) => {
  if (!order || !reqUser || reqUser.role !== "seller") return;
  const userIdStr = String(reqUser._id || "");
  const orderOwnerStr = String(order.user?._id || order.user || "");
  if (userIdStr && orderOwnerStr && userIdStr === orderOwnerStr) return;

  const itemsWithSeller = Array.isArray(order.items) ? order.items.filter((it) => it.seller) : [];
  const ownsDirectItem = itemsWithSeller.some(
    (it) => String(it.seller?._id || it.seller) === userIdStr
  );
  if (ownsDirectItem) return;

  const sub = await Promise.resolve(
    SubOrder.findOne({ parentOrder: order._id, seller: reqUser._id })
  ).catch(() => null);
  if (sub) return;

  if (itemsWithSeller.length > 0 || mongoose.connection?.readyState === 1) {
    throw ApiError.forbidden("You do not have permission to manage this order");
  }
};

/**
 * Unified, race-safe pre-shipment cancellation + live pickup check + Razorpay refund + Shiprocket cancel + stock/coupon/payout reversal.
 */
const executeOrderCancellation = async ({
  rawId,
  reqUser,
  reasonInput,
  sourceLabel = "[Shiprocket]",
  isAdminAction = false,
}) => {
  const targetOrderId = await resolveParentOrderId(rawId);
  const initialOrder = await Order.findById(targetOrderId);
  if (!initialOrder) throw ApiError.notFound("Order not found");

  const userIdStr = String(reqUser?._id || "");
  const orderOwnerStr = String(initialOrder.user?._id || initialOrder.user || "");
  const isOwner = Boolean(userIdStr && orderOwnerStr && userIdStr === orderOwnerStr);
  const isAdmin = reqUser?.role === "admin";
  const isSeller = reqUser?.role === "seller";

  if (!isOwner && !isAdmin && !isSeller) {
    throw ApiError.forbidden("You do not have access to this order");
  }

  // Strict tenant check when a seller initiates cancellation
  if (isSeller && !isOwner) {
    await assertSellerOwnsOrder(initialOrder, reqUser);
  }

  // Atomically claim cancellation to prevent concurrent double-refund / double-stock-restore
  const claimedOrder = await Order.findOneAndUpdate(
    {
      _id: initialOrder._id,
      cancellationClaimedAt: null,
      orderStatus: { $in: ["pending", "processing"] },
    },
    { $set: { cancellationClaimedAt: new Date() } },
    { new: true }
  );

  if (!claimedOrder) {
    const existing = await Order.findById(initialOrder._id);
    if (!existing) throw ApiError.notFound("Order not found");
    if (existing.cancellationClaimedAt || ["cancelled", "refunded"].includes(existing.orderStatus)) {
      throw ApiError.badRequest("Order is already cancelled or cancellation is in progress");
    }
    throw ApiError.badRequest("Cannot cancel an order that has already shipped or delivered");
  }

  const order = claimedOrder;

  const releaseCancelClaim = async () => {
    if (typeof Order.findByIdAndUpdate === "function") {
      await Promise.resolve(
        Order.findByIdAndUpdate(order._id, { $set: { cancellationClaimedAt: null } })
      ).catch(() => {});
    }
    order.cancellationClaimedAt = null;
  };

  // Fetch ALL active forward Shiprocket shipments on this order
  let activeShipments = [];
  if (mongoose.connection?.readyState === 1 && typeof Shipment.find === "function") {
    activeShipments =
      (await Shipment.find({
        order: order._id,
        direction: { $ne: "reverse" },
        status: { $nin: ["Cancelled", "Returned", "RTO", "RTO Initiated", "RTO Delivered"] },
      })) || [];
  } else {
    const singleShipment = await Shipment.findOne({
      order: order._id,
      status: { $nin: ["Cancelled", "Returned", "RTO", "RTO Initiated", "RTO Delivered"] },
    });
    if (singleShipment) activeShipments = [singleShipment];
  }

  // Guard against late-webhook pickup race: verify courier has NOT already picked up the parcel before issuing refund
  for (const sh of activeShipments) {
    let liveStatus = sh.status;
    if (
      !PICKED_UP_SHIPMENT_STATUSES.includes(liveStatus) &&
      shiprocketService.isEnabled() &&
      sh.waybillNumber &&
      typeof shiprocketService.trackByAwb === "function"
    ) {
      const liveTrack = await Promise.resolve(shiprocketService.trackByAwb(sh.waybillNumber)).catch(
        () => null
      );
      const td = liveTrack?.tracking_data;
      if (td) {
        const trackInfo = td.shipment_track?.[0] || {};
        const rawStatus = trackInfo.current_status || td.shipment_status_label || "";
        const statusId = td.shipment_status ?? trackInfo.current_status_id ?? null;
        liveStatus = normalizeShiprocketStatus(statusId, rawStatus, sh.status);
      }
    }

    if (PICKED_UP_SHIPMENT_STATUSES.includes(liveStatus)) {
      if (sh.status !== liveStatus) {
        sh.status = liveStatus;
        await sh.save().catch(() => {});
      }
      order.cancellationClaimedAt = null;
      if (liveStatus === "Delivered") {
        order.orderStatus = "delivered";
        order.isDelivered = true;
        order.deliveredAt = order.deliveredAt || new Date();
        if (order.paymentMethod === "cod" && !order.isPaid) {
          order.isPaid = true;
          order.paidAt = new Date();
          order.paymentStatus = "captured";
        }
      } else {
        order.orderStatus = "shipped";
      }
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
      order.statusHistory.push({
        status: order.orderStatus,
        note: `Cancellation blocked — live Shiprocket scan confirmed courier status "${liveStatus}" (AWB: ${sh.waybillNumber || "N/A"}).`,
      });
      await order.save().catch(() => {});
      throw ApiError.badRequest(
        "Your parcel has already been picked up by the courier and can no longer be cancelled. You may refuse delivery at your doorstep or request a return after delivery."
      );
    }
  }

  const defaultReason =
    isAdminAction || ((isAdmin || isSeller) && !isOwner)
      ? `Cancelled by ${isAdmin ? "admin" : "seller"}`
      : "Cancelled by customer";
  const reason = String(reasonInput || "").trim() || defaultReason;

  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];

  // Issue Razorpay refund FIRST before cancelling Shiprocket AWB so a transient Razorpay failure never strands a dead AWB
  if (
    order.paymentMethod === "razorpay" &&
    order.isPaid &&
    order.payment?.razorpayPaymentId &&
    order.paymentStatus !== "refunded"
  ) {
    const refundAmountPaise =
      order.payment.amount || Math.round((Number(order.totalPrice) || 0) * 100);
    try {
      const refund = await refundPayment({
        paymentId: order.payment.razorpayPaymentId,
        amountPaise: refundAmountPaise,
        reason,
        orderId: order._id,
      });
      order.orderStatus = "refunded";
      order.paymentStatus = "refunded";
      if (!order.payment.refunds) order.payment.refunds = [];
      order.payment.refunds.push({
        refundId: refund?.id,
        amount: refundAmountPaise,
        status: refund?.status || "processed",
        method: "razorpay",
      });
      order.statusHistory.push({
        status: "refunded",
        note: `Order cancelled & refund issued via Razorpay (${refund?.id || "processed"}): ${reason}`,
      });
    } catch (err) {
      await releaseCancelClaim();
      throw ApiError.internal("Refund failed: " + (err?.error?.description || err.message));
    }
  } else if (order.paymentMethod === "stripe" && order.isPaid) {
    order.orderStatus = "cancelled";
    order.statusHistory.push({
      status: "cancelled",
      note: `Legacy Stripe order cancelled: ${reason} (Manual refund required if paid)`,
    });
  } else {
    order.orderStatus = "cancelled";
    order.statusHistory.push({ status: "cancelled", note: reason });
  }

  // Cancel ALL active forward Shiprocket shipments AFTER payment refund succeeds
  for (const sh of activeShipments) {
    await cancelShiprocketShipmentIfActive(sh, sourceLabel);
  }

  // Clear stale tracking fields so customer never sees "Your Order is on the Way!" after cancelling
  order.trackingNumber = "";
  order.trackingUrl = "";
  order.shippingPlatform = "";
  order.shippingPlatformLabel = "";
  order.trackingAssignedAt = null;

  // Restore inventory AFTER refund succeeds
  await restoreStockForItems(order.items);

  // Unlock single-use coupon so customer can reuse it
  if (order.couponCode && typeof releaseCoupon === "function") {
    await releaseCoupon(order.couponCode, order.user);
  }

  // Void child SubOrders, clear their stale tracking, and void associated seller payouts
  const childSubOrders = (await SubOrder.find({ parentOrder: order._id })) || [];
  for (const child of childSubOrders) {
    child.orderStatus = order.orderStatus;
    if (order.paymentStatus === "refunded") {
      child.paymentStatus = "refunded";
    }
    child.cancelReason = reason;
    child.trackingNumber = "";
    child.trackingUrl = "";
    child.shippingPlatform = "";
    child.shippingPlatformLabel = "";
    child.trackingAssignedAt = null;
    await handleSubOrderCancellation({ subOrder: child, reason });
    await child.save();
  }

  order.cancelReason = reason;
  await order.save();

  const notifTitle =
    isAdminAction || ((isAdmin || isSeller) && !isOwner)
      ? "Order Cancelled"
      : order.orderStatus === "refunded"
      ? "Order Cancelled & Refund Initiated"
      : "Order Cancelled";
  const notifMsg =
    order.orderStatus === "refunded"
      ? `Your order ${order.orderNumber} has been cancelled and a full refund has been initiated. Reason: ${reason}`
      : `Your order ${order.orderNumber} has been cancelled. Reason: ${reason}`;

  await Notification.create({
    user: order.user,
    title: notifTitle,
    message: notifMsg,
    type: "order",
    link: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  await emailCustomerOrderCancelled(order, reason).catch((err) =>
    console.error("[EmailService] Order cancellation email error:", err.message)
  );

  return order;
};

// @desc    Cancel an order (Customer or Admin/Seller)
// @route   PUT /api/orders/:id/cancel or POST /api/orders/:id/cancel-request
// @access  Private
const cancelOrder = asyncHandler(async (req, res) => {
  const order = await executeOrderCancellation({
    rawId: req.params.id,
    reqUser: req.user,
    reasonInput: req.body?.reason,
    sourceLabel: "[Shiprocket]",
    isAdminAction: false,
  });

  return sendSuccess(
    res,
    200,
    order.orderStatus === "refunded"
      ? "Order cancelled and Razorpay refund initiated successfully"
      : "Order cancelled successfully",
    order
  );
});

// @desc    Admin / Seller cancel order
// @route   POST /api/orders/:id/admin-cancel
// @access  Private/Seller/Admin
const adminCancelOrder = asyncHandler(async (req, res) => {
  const order = await executeOrderCancellation({
    rawId: req.params.id,
    reqUser: req.user,
    reasonInput: req.body?.reason,
    sourceLabel: "[Shiprocket Admin]",
    isAdminAction: true,
  });

  return sendSuccess(
    res,
    200,
    order.orderStatus === "refunded"
      ? "Order cancelled and Razorpay refund initiated successfully"
      : "Order cancelled successfully",
    order
  );
});

// @desc    Customer requests return or exchange
// @route   POST /api/orders/:id/return-request
// @access  Private
const returnRequest = asyncHandler(async (req, res) => {
  const { reason, isExchange, exchangeDetails, returnPayoutDetails } = req.body;

  const order = await Order.findById(req.params.id);
  if (!order) throw ApiError.notFound("Order not found");

  if (order.user.toString() !== req.user._id.toString() && req.user.role !== "admin" && req.user.role !== "seller") {
    throw ApiError.forbidden("You do not have access to this order");
  }

  // Order must be delivered
  if (order.orderStatus !== "delivered") {
    throw ApiError.badRequest("Order must be delivered before requesting a return or exchange");
  }

  // Check 7-day policy
  const deliveredDate = order.deliveredAt || order.updatedAt;
  const sevenDaysInMs = 7 * 24 * 60 * 60 * 1000;
  if (Date.now() - new Date(deliveredDate).getTime() > sevenDaysInMs) {
    throw ApiError.badRequest("Return window expired (must be within 7 days of delivery)");
  }

  // Check if already requested or processed
  if (order.returnStatus && order.returnStatus !== "Not Requested") {
    throw ApiError.badRequest("A return or exchange request has already been submitted for this order");
  }

  if (!reason) {
    throw ApiError.badRequest("Please provide a reason for the return or exchange");
  }

  // For COD return & refund (not exchange), require UPI ID or Bank details so admin can transfer the refund
  const cleanedPayout = {
    upiId: String(returnPayoutDetails?.upiId || "").trim(),
    accountHolderName: String(returnPayoutDetails?.accountHolderName || "").trim(),
    accountNumber: String(returnPayoutDetails?.accountNumber || "").trim(),
    ifscCode: String(returnPayoutDetails?.ifscCode || "").trim().toUpperCase(),
  };

  if (!Boolean(isExchange) && order.paymentMethod === "cod") {
    const hasValidUpi = /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(cleanedPayout.upiId);
    const hasValidBank =
      cleanedPayout.accountHolderName.length >= 2 &&
      /^\d{6,20}$/.test(cleanedPayout.accountNumber) &&
      /^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanedPayout.ifscCode);

    if (!hasValidUpi && !hasValidBank) {
      throw ApiError.badRequest(
        "For Cash on Delivery returns, please provide a valid UPI ID (e.g. name@upi) or complete Bank Account + IFSC details to receive your refund."
      );
    }
  }

  order.returnStatus = "Requested";
  order.returnReason = reason;
  order.returnRejectionReason = "";
  order.isExchange = Boolean(isExchange);
  if (exchangeDetails) {
    order.exchangeDetails = exchangeDetails;
  }
  if (cleanedPayout.upiId || cleanedPayout.accountNumber) {
    order.returnPayoutDetails = cleanedPayout;
  }

  order.statusHistory.push({
    status: order.orderStatus,
    note: isExchange ? `Exchange requested: ${reason}` : `Return requested: ${reason}`,
  });

  await order.save();

  await Notification.create({
    user: order.user,
    title: isExchange ? "Exchange Request Submitted" : "Return Request Submitted",
    message: `Your ${isExchange ? "exchange" : "return"} request for order ${order.orderNumber} has been received and is awaiting admin approval.`,
    type: "order",
    link: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  return sendSuccess(res, 200, `${isExchange ? "Exchange" : "Return"} request submitted successfully`, order);
});

// @desc    Admin approves return & schedules Shiprocket reverse pickup
// @route   POST /api/orders/:id/approve-return
// @access  Private/Admin
const approveReturn = asyncHandler(async (req, res) => {
  const targetOrderId = await resolveParentOrderId(req.params.id);
  const order = await Order.findById(targetOrderId);
  if (!order) throw ApiError.notFound("Order not found");
  await assertSellerOwnsOrder(order, req.user);

  if (order.returnStatus !== "Requested") {
    throw ApiError.badRequest("No pending return request to approve for this order");
  }

  const sellerProfile = await resolveSellerLogisticsProfile({
    order,
    fallbackUser: req.user,
  });

  const pickupWarehouse =
    req.body.pickupWarehouseName ||
    sellerProfile.pickupLocation ||
    shiprocketService.defaultPickupLocation;
  const warehousePin =
    req.body.warehousePincode ||
    sellerProfile.warehouseOptions?.warehousePincode ||
    shiprocketService.defaultWarehousePincode;

  const reversePayload = shiprocketService.buildReturnOrderPayload(order, {
    ...sellerProfile.warehouseOptions,
    ...(req.body || {}),
    warehousePincode: warehousePin,
  });

  let srOrderId = null;
  let srShipmentId = null;
  let waybillNumber = shiprocketService.isEnabled() ? null : `REV-SR-${Date.now()}`;
  let courierName = "Shiprocket";
  let reversePickupResult = null;
  let pickupScheduledDate = "";

  if (shiprocketService.isEnabled()) {
    try {
      reversePickupResult = await shiprocketService.createReturnOrder(reversePayload);
      srOrderId = reversePickupResult?.order_id ? Number(reversePickupResult.order_id) : null;
      srShipmentId = reversePickupResult?.shipment_id ? Number(reversePickupResult.shipment_id) : null;
      if (!srOrderId && !srShipmentId) {
        throw ApiError.internal(
          reversePickupResult?.message || "Shiprocket rejected reverse return creation"
        );
      }
      waybillNumber = reversePickupResult?.awb_code
        ? String(reversePickupResult.awb_code).trim()
        : null;
      courierName = reversePickupResult?.courier_name || "Shiprocket";

      if (!waybillNumber && srShipmentId) {
        const awbRes = await shiprocketService.assignAwb({ shipmentId: srShipmentId }).catch(() => null);
        const awbData = awbRes?.response?.data || awbRes?.data || awbRes || {};
        if (awbData?.awb_code && awbRes?.awb_assign_status !== 0) {
          waybillNumber = String(awbData.awb_code).trim();
          courierName = awbData.courier_name || courierName;
        }
      }

      if (waybillNumber && srShipmentId && shiprocketService.isAutoPickupEnabled()) {
        const pickRes = await shiprocketService.generatePickup([srShipmentId]).catch(() => null);
        pickupScheduledDate = pickRes?.response?.pickup_scheduled_date || "";
      }
    } catch (srErr) {
      console.error("[Shiprocket] Reverse pickup error:", srErr.response?.data || srErr.message);
      if (srErr instanceof ApiError) throw srErr;
      throw ApiError.internal(`Shiprocket reverse pickup failed: ${srErr.message}`);
    }
  }

  // Create reverse Shipment record
  const returnShipment = new Shipment({
    order: order._id,
    vendor: sellerProfile.sellerId || req.user?._id || order.user,
    direction: "reverse",
    provider: "shiprocket",
    channelOrderId: reversePayload.order_id,
    shiprocketOrderId: srOrderId,
    shiprocketShipmentId: srShipmentId,
    pickupWarehouseName: pickupWarehouse,
    waybillNumber,
    courierName,
    courier: courierName,
    paymentMode: "Pickup",
    dimensions: shiprocketService.extractPackageMetrics(order, req.body || {}),
    pickupScheduledDate,
    trackingUrl: waybillNumber ? `https://shiprocket.co/tracking/${encodeURIComponent(waybillNumber)}` : "",
    status: pickupScheduledDate ? "Pickup Scheduled" : waybillNumber ? "AWB Assigned" : "Created",
    isTest: !shiprocketService.isEnabled(),
  });
  await returnShipment.save();

  order.returnStatus = "Approved";
  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({
    status: order.orderStatus,
    note: waybillNumber
      ? `Return approved by admin. Reverse pickup scheduled via Shiprocket (AWB: ${waybillNumber})`
      : `Return approved by admin. Reverse return order created in Shiprocket (Order ID: ${srOrderId})`,
  });
  await order.save();

  await Notification.create({
    user: order.user,
    title: "Return Request Approved",
    message: waybillNumber
      ? `Your return request for order ${order.orderNumber} has been approved. Courier pickup AWB: ${waybillNumber}.`
      : `Your return request for order ${order.orderNumber} has been approved and pickup is being scheduled.`,
    type: "order",
    link: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  await emailCustomerOrderStatusUpdate(order, {
    newStatus: order.orderStatus,
    note: waybillNumber
      ? `Return approved. Courier reverse pickup AWB: ${waybillNumber}`
      : `Return approved. Shiprocket reverse pickup is being arranged.`,
  }).catch((err) => console.error("[EmailService] Return approval email error:", err.message));

  return sendSuccess(res, 200, "Return approved and reverse pickup scheduled successfully", {
    order,
    shipment: returnShipment,
    shiprocket: reversePickupResult,
  });
});

// @desc    Admin/Seller rejects return or exchange request
// @route   POST /api/orders/:id/reject-return
// @access  Private/Seller/Admin
const rejectReturn = asyncHandler(async (req, res) => {
  const targetOrderId = await resolveParentOrderId(req.params.id);
  const order = await Order.findById(targetOrderId);
  if (!order) throw ApiError.notFound("Order not found");
  await assertSellerOwnsOrder(order, req.user);

  if (order.returnStatus !== "Requested") {
    throw ApiError.badRequest("Only pending return requests can be rejected");
  }

  const reason = String(req.body?.reason || "Return request did not meet eligibility criteria").trim();
  order.returnStatus = "Rejected";
  order.returnRejectionReason = reason;
  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({
    status: order.orderStatus,
    note: `Return request rejected: ${reason}`,
  });
  await order.save();

  await Notification.create({
    user: order.user,
    title: "Return Request Rejected",
    message: `Your return request for order ${order.orderNumber} was declined. Reason: ${reason}`,
    type: "order",
    link: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  await emailCustomerOrderStatusUpdate(order, {
    newStatus: order.orderStatus,
    note: `Return request declined: ${reason}`,
  }).catch((err) => console.error("[EmailService] Return rejection email error:", err.message));

  return sendSuccess(res, 200, "Return request rejected", { order });
});

// @desc    Admin/Seller completes return inspection, restores stock, voids payout, and issues refund
// @route   POST /api/orders/:id/complete-return-refund
// @access  Private/Seller/Admin
const completeReturnRefund = asyncHandler(async (req, res) => {
  const targetOrderId = await resolveParentOrderId(req.params.id);
  const initialOrder = await Order.findById(targetOrderId);
  if (!initialOrder) throw ApiError.notFound("Order not found");
  await assertSellerOwnsOrder(initialOrder, req.user);

  if (initialOrder.isExchange) {
    throw ApiError.badRequest("This is an exchange request. Use Process Exchange instead.");
  }

  if (!["Approved", "Picked Up", "Returned"].includes(initialOrder.returnStatus)) {
    throw ApiError.badRequest("Return must be approved, picked up, or returned to warehouse before issuing refund");
  }

  const refundReference = String(req.body?.refundReference || "").trim();
  const noteText = String(req.body?.note || "").trim();

  if (initialOrder.paymentMethod === "cod" && !refundReference) {
    throw ApiError.badRequest(
      "Please enter the UPI or Bank UTR reference number before marking this COD return as refunded."
    );
  }

  // Atomically claim cancellationClaimedAt so double-clicks and concurrent Razorpay refund webhooks never double-refund or double-restore stock
  const order = await Order.findOneAndUpdate(
    {
      _id: initialOrder._id,
      cancellationClaimedAt: null,
      returnStatus: { $in: ["Approved", "Picked Up", "Returned"] },
    },
    { $set: { cancellationClaimedAt: new Date() } },
    { new: true }
  );

  if (!order) {
    throw ApiError.badRequest("Return refund is already completed or currently in progress");
  }

  if (
    order.paymentMethod === "razorpay" &&
    order.isPaid &&
    order.payment?.razorpayPaymentId &&
    order.paymentStatus !== "refunded"
  ) {
    const refundAmountPaise =
      order.payment.amount || Math.round((Number(order.totalPrice) || 0) * 100);
    try {
      const refund = await refundPayment({
        paymentId: order.payment.razorpayPaymentId,
        amountPaise: refundAmountPaise,
        reason: noteText || `Return refund for order ${order.orderNumber}`,
        orderId: order._id,
      });
      if (!order.payment.refunds) order.payment.refunds = [];
      order.payment.refunds.push({
        refundId: refund?.id,
        amount: refundAmountPaise,
        status: refund?.status || "processed",
        method: "razorpay",
      });
    } catch (err) {
      if (typeof Order.findByIdAndUpdate === "function") {
        await Promise.resolve(
          Order.findByIdAndUpdate(order._id, { $set: { cancellationClaimedAt: null } })
        ).catch(() => {});
      }
      order.cancellationClaimedAt = null;
      throw ApiError.internal("Razorpay return refund failed: " + (err?.error?.description || err.message));
    }
  } else if (order.paymentMethod === "cod") {
    if (!order.payment) order.payment = {};
    if (!order.payment.refunds) order.payment.refunds = [];
    order.payment.refunds.push({
      refundId: refundReference,
      amount: Math.round((Number(order.totalPrice) || 0) * 100),
      status: "processed",
      method: "manual_cod",
      reference: refundReference,
    });
  }

  await restoreStockForItems(order.items);

  const childSubOrders = await SubOrder.find({ parentOrder: order._id });
  for (const child of childSubOrders) {
    child.orderStatus = "refunded";
    child.paymentStatus = "refunded";
    child.returnStatus = "Refunded";
    await handleSubOrderCancellation({
      subOrder: child,
      reason: noteText || "Return completed and refunded",
    });
    await child.save();
  }

  order.returnStatus = "Refunded";
  order.orderStatus = "refunded";
  order.paymentStatus = "refunded";
  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({
    status: "refunded",
    note: refundReference
      ? `Return completed & refunded (Ref: ${refundReference})`
      : noteText || "Return completed, stock restored, and refund issued",
  });
  await order.save();

  await Notification.create({
    user: order.user,
    title: "Return Refund Issued",
    message: `Your return for order ${order.orderNumber} is complete and your refund has been issued.`,
    type: "order",
    link: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  await emailCustomerOrderStatusUpdate(order, {
    newStatus: "refunded",
    note: refundReference
      ? `Return completed & refund issued (Ref: ${refundReference})`
      : "Return completed and refund issued to your original payment method.",
  }).catch((err) => console.error("[EmailService] Return refund email error:", err.message));

  return sendSuccess(res, 200, "Return completed and refund processed successfully", { order });
});

// @desc    Admin processes exchange and generates replacement order + seller SubOrders + auto-ships
// @route   POST /api/orders/:id/process-exchange
// @access  Private/Admin
const processExchange = asyncHandler(async (req, res) => {
  const targetOrderId = await resolveParentOrderId(req.params.id);
  const initialOrder = await Order.findById(targetOrderId);
  if (!initialOrder) throw ApiError.notFound("Order not found");
  await assertSellerOwnsOrder(initialOrder, req.user);

  if (!initialOrder.isExchange) {
    throw ApiError.badRequest("This order was not requested as an exchange");
  }

  if (!["Approved", "Picked Up", "Returned"].includes(initialOrder.returnStatus)) {
    throw ApiError.badRequest("Return must be approved or picked up before processing exchange");
  }

  // Atomically claim exchange transition so double-clicks cannot spawn duplicate replacement orders/shipments
  const order = await Order.findOneAndUpdate(
    {
      _id: initialOrder._id,
      isExchange: true,
      returnStatus: { $in: ["Approved", "Picked Up", "Returned"] },
    },
    { $set: { returnStatus: "Exchanged" } },
    { new: true }
  );

  if (!order) {
    throw ApiError.badRequest("Exchange has already been processed or is in progress");
  }

  order.returnStatus = "Exchanged";

  // Create zero-dollar replacement order preserving seller attribution
  const replacementOrderNumber =
    "NC-EXC-" + Date.now().toString(36).toUpperCase() + "-" + Math.floor(1000 + Math.random() * 9000);

  const rawItems = Array.isArray(req.body.items) && req.body.items.length > 0 ? req.body.items : order.items;
  const replacementItems = rawItems.map((item, idx) => ({
    product: item.product,
    variantId: item.variantId,
    name: item.name,
    image: item.image,
    price: 0,
    color: item.color,
    size: item.size,
    quantity: item.quantity,
    seller: item.seller || order.items?.[idx]?.seller || order.items?.[0]?.seller || null,
  }));

  const replacementOrder = new Order({
    orderNumber: replacementOrderNumber,
    user: order.user,
    items: replacementItems,
    shippingAddress: order.shippingAddress,
    paymentMethod: "razorpay",
    paymentStatus: "captured",
    totalPrice: 0,
    itemsPrice: 0,
    taxPrice: 0,
    shippingPrice: 0,
    discountAmount: 0,
    isPaid: true,
    paidAt: new Date(),
    orderStatus: "processing",
    statusHistory: [
      {
        status: "processing",
        note: `Replacement order for original order ${order.orderNumber}`,
      },
    ],
  });

  await replacementOrder.save();

  // Create seller SubOrder(s) so sellers see and track the replacement order
  try {
    const sellerItemsMap = new Map();
    for (const item of replacementItems) {
      const key = item.seller ? String(item.seller) : "default_seller";
      if (!sellerItemsMap.has(key)) sellerItemsMap.set(key, []);
      sellerItemsMap.get(key).push(item);
    }

    let fallbackSellerId = req.user?._id || null;
    if (!fallbackSellerId && mongoose.connection?.readyState === 1) {
      const adminUser = await User.findOne({ role: "admin" }).select("_id").lean().catch(() => null);
      fallbackSellerId = adminUser?._id || order.user;
    }

    const createdSubOrderIds = [];
    let subIdx = 1;
    for (const [sellerKey, sellerItems] of sellerItemsMap.entries()) {
      const resolvedSeller = sellerKey !== "default_seller" ? sellerKey : fallbackSellerId;
      if (!resolvedSeller) continue;
      const subOrder = await SubOrder.create({
        parentOrder: replacementOrder._id,
        subOrderNumber: `${replacementOrder.orderNumber}-S${String(subIdx++).padStart(2, "0")}`,
        seller: resolvedSeller,
        customer: order.user,
        items: sellerItems,
        shippingAddress: order.shippingAddress,
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        itemsPrice: 0,
        taxPrice: 0,
        shippingPrice: 0,
        discountAmount: 0,
        totalPrice: 0,
        commissionRate: 0,
        commissionAmount: 0,
        gstOnCommission: 0,
        tcsAmount: 0,
        sellerEarnings: 0,
        payoutStatus: "paid",
        orderStatus: "processing",
        statusHistory: [
          { status: "processing", note: `Exchange replacement sub-order for ${order.orderNumber}` },
        ],
      });
      if (subOrder?._id) createdSubOrderIds.push(subOrder._id);
    }

    if (createdSubOrderIds.length > 0) {
      replacementOrder.hasSubOrders = true;
      replacementOrder.subOrders = createdSubOrderIds;
      await replacementOrder.save();
    }
  } catch (subErr) {
    console.warn("[Exchange] SubOrder creation warning:", subErr.message);
  }

  // Deduct stock for replacement items if available
  try {
    await deductStockForItems(replacementOrder.items);
  } catch (stockErr) {
    console.warn("[Exchange] Note: Stock deduction for replacement items skipped/failed:", stockErr.message);
  }

  // Automatically ship replacement order via Shiprocket (non-blocking)
  await autoFulfillPlacedOrder(replacementOrder, req.user).catch((err) =>
    console.warn("[Exchange] Auto-ship warning:", err.message)
  );

  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({
    status: order.orderStatus,
    note: `Exchange processed. Replacement order ${replacementOrder.orderNumber} generated.`,
  });
  await order.save();

  await Notification.create({
    user: order.user,
    title: "Exchange Replacement Order Placed",
    message: `A replacement order ${replacementOrder.orderNumber} has been created for your exchange.`,
    type: "order",
    link: `/dashboard/orders/${replacementOrder._id}`,
  }).catch(() => {});

  await Promise.allSettled([
    emailCustomerOrderConfirmation(replacementOrder).catch((err) =>
      console.error("[EmailService] Replacement order confirmation email error:", err.message)
    ),
    emailCustomerOrderStatusUpdate(order, {
      newStatus: order.orderStatus,
      note: `Exchange processed. Replacement order ${replacementOrder.orderNumber} is being prepared.`,
    }).catch((err) => console.error("[EmailService] Exchange processed email error:", err.message)),
  ]);

  return sendSuccess(res, 200, "Exchange processed and replacement order created", {
    originalOrder: order,
    replacementOrder,
  });
});

// @desc    Get all orders (admin or seller)
// @route   GET /api/orders
// @access  Private/Admin/Seller
const getAllOrders = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

  // Strict tenant scoping for sellers: return ONLY their SubOrders
  if (req.user.role === "seller") {
    const subFilter = { seller: req.user._id };
    if (req.query.status) subFilter.orderStatus = req.query.status;

    const total = await SubOrder.countDocuments(subFilter);
    const subOrders = await SubOrder.find(subFilter)
      .populate("customer", "name email phone")
      .populate("items.product", "title slug images")
      .sort("-createdAt")
      .skip((page - 1) * limit)
      .limit(limit);

    let parentReturnMap = new Map();
    if (mongoose.connection?.readyState === 1 && subOrders.length > 0) {
      const parentIds = subOrders.map((so) => so.parentOrder).filter(Boolean);
      if (parentIds.length > 0) {
        const parents = await Order.find({ _id: { $in: parentIds } })
          .select(
            "orderNumber returnStatus returnReason returnRejectionReason returnPayoutDetails isExchange exchangeDetails cancelReason payment paymentMethod paymentStatus isPaid"
          )
          .lean();
        parentReturnMap = new Map(parents.map((p) => [String(p._id), p]));
      }
    }

    // Format sub-order objects so seller portal renders seamlessly
    const formatted = subOrders.map((so) => {
      const obj = so.toObject();
      obj.orderNumber = so.subOrderNumber; // Alias for UI table
      obj.user = so.customer;
      const parent = parentReturnMap.get(String(so.parentOrder));
      if (parent) {
        obj.parentOrderNumber = parent.orderNumber;
        obj.returnStatus = parent.returnStatus;
        obj.returnReason = parent.returnReason;
        obj.returnRejectionReason = parent.returnRejectionReason || "";
        obj.returnPayoutDetails = parent.returnPayoutDetails || null;
        obj.isExchange = parent.isExchange;
        obj.exchangeDetails = parent.exchangeDetails;
        obj.cancelReason = parent.cancelReason || obj.cancelReason || "";
        obj.payment = parent.payment || null;
        obj.paymentMethod = parent.paymentMethod || obj.paymentMethod;
        obj.paymentStatus = parent.paymentStatus || obj.paymentStatus;
        obj.isPaid = Boolean(parent.isPaid);
      }
      return obj;
    });

    return sendSuccess(res, 200, "Seller orders fetched successfully", formatted, {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    });
  }

  const filter = {};
  if (req.query.status) filter.orderStatus = req.query.status;

  const orders = await Order.find(filter)
    .populate("user", "name email phone")
    .populate("subOrders")
    .sort("-createdAt")
    .skip((page - 1) * limit)
    .limit(limit);

  const total = await Order.countDocuments(filter);

  return sendSuccess(res, 200, "Orders fetched successfully", orders, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
  });
});

// @desc    Update order status (admin or seller)
// @route   PUT /api/orders/:id/status
// @access  Private/Admin/Seller
const updateOrderStatus = asyncHandler(async (req, res) => {
  const { status, note, trackingNumber } = req.body;
  const isSeller = req.user.role === "seller";

  // Route any cancellation or refund dropdown action through the full Shiprocket + Razorpay + Stock + Payout cancellation engine
  if (status && ["cancelled", "refunded"].includes(status)) {
    const targetOrderId = await resolveParentOrderId(req.params.id);
    const currentOrder = await Order.findById(targetOrderId);
    if (!currentOrder) throw ApiError.notFound("Order not found");
    assertForwardStatusTransition(currentOrder.orderStatus, status);

    const cancelledOrder = await executeOrderCancellation({
      rawId: targetOrderId,
      reqUser: req.user,
      reasonInput: note,
      sourceLabel: isSeller ? "[Shiprocket Seller]" : "[Shiprocket Admin]",
      isAdminAction: true,
    });
    return sendSuccess(
      res,
      200,
      cancelledOrder.orderStatus === "refunded"
        ? "Order cancelled and Razorpay refund initiated successfully"
        : "Order cancelled successfully",
      cancelledOrder
    );
  }

  // If seller is updating, find and update their specific SubOrder
  if (isSeller) {
    const subQuery = mongoose.isValidObjectId(req.params.id)
      ? { $or: [{ _id: req.params.id }, { parentOrder: req.params.id }] }
      : { subOrderNumber: req.params.id };

    const subOrder = await SubOrder.findOne({ ...subQuery, seller: req.user._id });
    if (!subOrder) throw ApiError.notFound("Sub-order not found or unauthorized");

    const prevStatus = subOrder.orderStatus;
    if (status) {
      assertForwardStatusTransition(prevStatus, status);
      subOrder.orderStatus = status;
      subOrder.statusHistory.push({ status, note: note || `Updated by seller` });
      if (status === "delivered") {
        if (subOrder.paymentMethod === "cod") {
          subOrder.paymentStatus = "captured";
        }
        await handleSubOrderDelivery({ subOrder });
      } else if (["cancelled", "refunded"].includes(status)) {
        await handleSubOrderCancellation({ subOrder, reason: note });
      }
    }

    if (trackingNumber !== undefined) {
      subOrder.trackingNumber = String(trackingNumber).trim();
      subOrder.trackingAssignedAt = new Date();
    }

    await subOrder.save();

    // Check sibling SubOrders and sync parent Order status & tracking
    if (subOrder.parentOrder) {
      const siblings = await SubOrder.find({ parentOrder: subOrder.parentOrder });
      const parentOrder = await Order.findById(subOrder.parentOrder);
      if (parentOrder && siblings.length > 0) {
        let parentDirty = false;
        if (trackingNumber !== undefined) {
          parentOrder.trackingNumber = subOrder.trackingNumber;
          parentOrder.trackingAssignedAt = subOrder.trackingAssignedAt;
          parentDirty = true;
        }
        const allDelivered = siblings.every((s) => s.orderStatus === "delivered");
        const allShipped = siblings.every((s) => ["shipped", "delivered"].includes(s.orderStatus));
        if (!Array.isArray(parentOrder.statusHistory)) parentOrder.statusHistory = [];
        if (allDelivered && parentOrder.orderStatus !== "delivered") {
          parentOrder.orderStatus = "delivered";
          parentOrder.isDelivered = true;
          parentOrder.deliveredAt = new Date();
          if (parentOrder.paymentMethod === "cod" && !parentOrder.isPaid) {
            parentOrder.isPaid = true;
            parentOrder.paidAt = new Date();
            parentOrder.paymentStatus = "captured";
          }
          parentOrder.statusHistory.push({ status: "delivered", note: "All seller packages delivered" });
          parentDirty = true;
        } else if (allShipped && !["shipped", "delivered"].includes(parentOrder.orderStatus)) {
          parentOrder.orderStatus = "shipped";
          parentOrder.statusHistory.push({ status: "shipped", note: "All seller packages dispatched" });
          parentDirty = true;
        }
        if (parentDirty) {
          await parentOrder.save();
        }
      }
    }

    const formatted = subOrder.toObject();
    formatted.orderNumber = subOrder.subOrderNumber;
    formatted.user = subOrder.customer;
    await attachParentReturnMetadata(formatted, subOrder.parentOrder);
    return sendSuccess(res, 200, "Sub-order status updated successfully", formatted);
  }

  // Admin global order update
  const order = await Order.findById(req.params.id);
  if (!order) throw ApiError.notFound("Order not found");

  const prevStatus = order.orderStatus;

  if (status) {
    assertForwardStatusTransition(prevStatus, status);
    // If order is transitioning TO cancelled/refunded from an active status, restore stock
    if (
      ["cancelled", "refunded"].includes(status) &&
      !["cancelled", "refunded"].includes(prevStatus)
    ) {
      await restoreStockForItems(order.items);
    }
    // If order was cancelled/refunded and is reinstated to an active status, re-deduct stock
    else if (
      !["cancelled", "refunded"].includes(status) &&
      ["cancelled", "refunded"].includes(prevStatus)
    ) {
      await deductStockForItems(order.items);
    }

    order.orderStatus = status;
    order.statusHistory.push({ status, note: note || "" });
  }

  const trackingTrimmed = typeof trackingNumber === "string" ? trackingNumber.trim() : trackingNumber;
  const isTrackingUpdated = Boolean(trackingTrimmed && trackingTrimmed !== order.trackingNumber);

  if (trackingTrimmed !== undefined) {
    order.trackingNumber = trackingTrimmed;
  }

  if (isTrackingUpdated && !status) {
    order.statusHistory.push({
      status: order.orderStatus,
      note: note || `Tracking/AWB assigned: ${trackingTrimmed}`,
    });
  }

  if (status === "delivered") {
    order.isDelivered = true;
    order.deliveredAt = new Date();
    if (order.paymentMethod === "cod" && !order.isPaid) {
      order.isPaid = true;
      order.paidAt = new Date();
      order.paymentStatus = "captured";
    }
    const deliveredChildren = await SubOrder.find({ parentOrder: order._id });
    for (const child of deliveredChildren) {
      child.orderStatus = "delivered";
      if (child.paymentMethod === "cod") {
        child.paymentStatus = "captured";
      }
      await handleSubOrderDelivery({ subOrder: child });
      await child.save();
    }
  } else if (["cancelled", "refunded"].includes(status)) {
    const cancelledChildren = await SubOrder.find({ parentOrder: order._id });
    for (const child of cancelledChildren) {
      child.orderStatus = status;
      await handleSubOrderCancellation({ subOrder: child, reason: note });
      await child.save();
    }
  }

  await order.save();

  return sendSuccess(res, 200, "Order status updated successfully", order);
});

// @desc    List manual shipping platforms + default email template snippet
// @route   GET /api/orders/shipment/platforms
// @access  Private/Seller
const getShipmentPlatforms = asyncHandler(async (req, res) => {
  return sendSuccess(res, 200, "Shipping platforms retrieved", SHIPPING_PLATFORMS);
});

// @desc    Preview default shipment email body for an order
// @route   POST /api/orders/:id/shipment/preview-email
// @access  Private/Seller
const previewShipmentEmail = asyncHandler(async (req, res) => {
  let order = null;
  let matchedSub = false;
  if (req.user.role === "seller") {
    order = await SubOrder.findOne({
      $or: [{ _id: req.params.id }, { subOrderNumber: req.params.id }],
      seller: req.user._id,
    });
    if (order) matchedSub = true;
  }
  if (!order) {
    order = await Order.findById(req.params.id);
    if (order && req.user.role === "seller" && !matchedSub) {
      await assertSellerOwnsOrder(order, req.user);
    }
  }
  if (!order) throw ApiError.notFound("Order not found");

  const trackingNumber = (req.body.trackingNumber || order.trackingNumber || "").trim();
  const platformId = req.body.shippingPlatform || order.shippingPlatform || "other";
  const platform = getPlatformById(platformId);
  const platformLabel =
    req.body.shippingPlatformLabel?.trim() || platform?.label || order.shippingPlatformLabel || "Courier";
  const trackingUrl = buildTrackingUrl(
    platformId,
    trackingNumber,
    req.body.trackingUrl || order.trackingUrl
  );

  const ctx = await loadCustomerContext(order);
  const recipientName =
    ctx?.recipientUser?.name || order.shippingAddress?.fullName || "Customer";
  const emailBody = buildDefaultShipmentEmailText({
    recipientName,
    orderNumber: order.subOrderNumber || order.orderNumber,
    platformLabel,
    trackingNumber,
    trackingUrl,
  });

  const defaultSubject = `Order #${order.subOrderNumber || order.orderNumber} shipped — ${platformLabel} tracking ${trackingNumber}`;

  return sendSuccess(res, 200, "Shipment email preview generated", {
    emailSubject: defaultSubject,
    emailBody,
    platformLabel,
    trackingUrl,
    recipientEmail: ctx?.email || null,
  });
});

const applyShipmentFieldsToOrder = (order, body) => {
  if (["cancelled", "refunded"].includes(order.orderStatus)) {
    throw ApiError.badRequest(`Cannot assign shipment tracking to a ${order.orderStatus} order`);
  }

  const trackingNumber = String(body.trackingNumber || "").trim();
  if (!trackingNumber) {
    throw ApiError.badRequest("Tracking / AWB number is required");
  }

  const platformId = body.shippingPlatform || "other";
  const platform = getPlatformById(platformId);
  const platformLabel =
    body.shippingPlatformLabel?.trim() || platform?.label || "Courier";
  const trackingUrl = buildTrackingUrl(platformId, trackingNumber, body.trackingUrl);

  const isNewTracking = trackingNumber !== order.trackingNumber;

  order.trackingNumber = trackingNumber;
  order.shippingPlatform = platformId;
  order.shippingPlatformLabel = platformLabel;
  order.trackingUrl = trackingUrl;
  if (isNewTracking || !order.trackingAssignedAt) {
    order.trackingAssignedAt = new Date();
  }

  if (body.markAsShipped && !["shipped", "delivered", "cancelled", "refunded"].includes(order.orderStatus)) {
    assertForwardStatusTransition(order.orderStatus, "shipped");
    order.orderStatus = "shipped";
    order.statusHistory.push({
      status: "shipped",
      note: body.note || `Dispatched via ${platformLabel}. AWB: ${trackingNumber}`,
    });
  } else if (isNewTracking) {
    order.statusHistory.push({
      status: order.orderStatus,
      note: body.note || `Tracking assigned (${platformLabel}): ${trackingNumber}`,
    });
  }

  return { platformLabel, trackingUrl, isNewTracking };
};

// @desc    Save shipment / tracking details (no customer email)
// @route   PUT /api/orders/:id/shipment
// @access  Private/Seller
const saveOrderShipment = asyncHandler(async (req, res) => {
  let order = null;
  let isSubOrder = false;

  if (req.user.role === "seller") {
    order = await SubOrder.findOne({
      $or: [{ _id: req.params.id }, { subOrderNumber: req.params.id }],
      seller: req.user._id,
    });
    if (order) isSubOrder = true;
  }
  if (!order) {
    order = await Order.findById(req.params.id);
    if (order && req.user.role === "seller" && !isSubOrder) {
      await assertSellerOwnsOrder(order, req.user);
    }
  }
  if (!order) throw ApiError.notFound("Order not found");

  const { platformLabel, trackingUrl } = applyShipmentFieldsToOrder(order, req.body);
  await order.save();

  if (isSubOrder && order.parentOrder) {
    await syncSubOrderShipmentToParent(order, { platformLabel });
  }

  const customerId = order.customer || order.user;
  if (customerId) {
    await Notification.create({
      user: customerId,
      title: "Tracking details added",
      message: `Tracking for order #${order.subOrderNumber || order.orderNumber} is available (${platformLabel}: ${order.trackingNumber}).`,
      type: "order",
      link: `/dashboard/orders/${order.parentOrder || order._id}`,
    }).catch(() => {});
  }

  return sendSuccess(res, 200, "Shipment details saved", {
    order,
    platformLabel,
    trackingUrl,
  });
});

// @desc    Save shipment details + send customizable tracking email + optional in-app notification
// @route   POST /api/orders/:id/shipment/notify
// @access  Private/Seller
const notifyOrderShipment = asyncHandler(async (req, res) => {
  let order = null;
  let isSubOrder = false;

  if (req.user.role === "seller") {
    order = await SubOrder.findOne({
      $or: [{ _id: req.params.id }, { subOrderNumber: req.params.id }],
      seller: req.user._id,
    });
    if (order) isSubOrder = true;
  }
  if (!order) {
    order = await Order.findById(req.params.id);
    if (order && req.user.role === "seller" && !isSubOrder) {
      await assertSellerOwnsOrder(order, req.user);
    }
  }
  if (!order) throw ApiError.notFound("Order not found");

  const { emailBody, emailSubject, markAsShipped = true, sendInAppNotification = true } = req.body;

  if (!String(emailBody || "").trim()) {
    throw ApiError.badRequest("Email message body is required before sending");
  }

  const { platformLabel, trackingUrl } = applyShipmentFieldsToOrder(order, {
    ...req.body,
    markAsShipped,
  });
  await order.save();

  if (isSubOrder && order.parentOrder) {
    await syncSubOrderShipmentToParent(order, { platformLabel });
  }

  const ctx = await loadCustomerContext(order);

  const customerId = order.customer || order.user;
  if (sendInAppNotification && customerId) {
    await Notification.create({
      user: customerId,
      title: "Your order has shipped",
      message: `Order #${order.subOrderNumber || order.orderNumber} dispatched via ${platformLabel}. Tracking: ${order.trackingNumber}.`,
      type: "order",
      link: `/dashboard/orders/${order.parentOrder || order._id}`,
    }).catch(() => {});
  }

  let dispatchResult = null;
  let emailSent = false;
  let emailError = null;

  if (ctx?.email) {
    try {
      dispatchResult = await emailCustomerShipmentTracking(order, {
        platformLabel,
        trackingNumber: order.trackingNumber,
        trackingUrl,
        emailBody: String(emailBody).trim(),
        emailSubject: emailSubject?.trim(),
      });

      emailSent = Boolean(dispatchResult?.success);
      if (!emailSent) {
        emailError = dispatchResult?.error || "Email delivery skipped or failed.";
      }
    } catch (err) {
      console.error("[notifyOrderShipment] Email dispatch error:", err.message);
      emailError = err.message || "Failed to send shipment email";
    }
  } else {
    emailError = "No customer email address on file";
  }

  const msg = emailSent
    ? `Shipment notification sent to ${ctx.email}`
    : `Tracking assigned & order marked as Shipped! (${emailError})`;

  return sendSuccess(res, 200, msg, {
    recipient: ctx?.email || null,
    order,
    emailSent,
    emailError,
    dispatchResult,
  });
});

// @desc    Send shipping / tracking email manually
// @route   POST /api/orders/:id/send-tracking-email
// @access  Private/Seller
const sendTrackingEmail = asyncHandler(async (req, res) => {
  let order = null;
  let matchedSub = false;
  if (req.user?.role === "seller") {
    order = await SubOrder.findOne({
      $or: [{ _id: req.params.id }, { subOrderNumber: req.params.id }],
      seller: req.user._id,
    });
    if (order) matchedSub = true;
  }
  if (!order) {
    order = await Order.findById(req.params.id);
    if (order && req.user?.role === "seller" && !matchedSub) {
      await assertSellerOwnsOrder(order, req.user);
    }
  }
  if (!order) throw ApiError.notFound("Order not found");

  if (!order.trackingNumber) {
    throw ApiError.badRequest("Order does not have a tracking / AWB number assigned yet.");
  }

  const ctx = await loadCustomerContext(order);
  if (!ctx?.email) {
    throw ApiError.badRequest("No valid customer email address found for this order.");
  }

  const platformLabel = order.shippingPlatformLabel || "Courier";
  const trackingUrl = order.trackingUrl || "";
  const emailBody =
    buildDefaultShipmentEmailText({
      recipientName: ctx.recipientUser?.name,
      orderNumber: order.subOrderNumber || order.orderNumber,
      platformLabel,
      trackingNumber: order.trackingNumber,
      trackingUrl,
    });

  const dispatchResult = await emailCustomerShipmentTracking(order, {
    platformLabel,
    trackingNumber: order.trackingNumber,
    trackingUrl,
    emailBody,
  });

  if (!dispatchResult?.success) {
    throw ApiError.internal(
      dispatchResult?.error || "Failed to send shipping email. Check SMTP configuration and email logs."
    );
  }

  return sendSuccess(res, 200, `Shipping email sent successfully to ${ctx.email}`, {
    recipient: ctx.email,
    trackingNumber: order.trackingNumber,
    dispatchResult,
  });
});

// @desc    Public tracking endpoint for orders without login
// @route   POST /api/orders/track-public
// @access  Public
const trackOrderPublic = asyncHandler(async (req, res) => {
  const { orderNumber, phoneOrEmail } = req.body;
  if (!orderNumber || !phoneOrEmail) {
    throw ApiError.badRequest("Please provide both Order Number and Phone or Email");
  }

  const cleanOrderNumber = orderNumber.trim().toUpperCase();
  const cleanInput = phoneOrEmail.trim().toLowerCase();

  const order = await Order.findOne({ orderNumber: cleanOrderNumber })
    .populate("user", "name email phone")
    .lean();

  if (!order) {
    throw ApiError.notFound("No order found matching the provided order number");
  }

  // Verify phone or email match (exact 10 digits for phone to prevent single-digit guess bypass)
  const customerEmail = (order.user?.email || order.shippingAddress?.email || "").toLowerCase();
  const customerPhoneDigits = (order.shippingAddress?.phone || order.user?.phone || "").replace(/[^0-9]/g, "");
  const inputPhoneDigits = cleanInput.replace(/[^0-9]/g, "");

  const emailMatches = customerEmail && customerEmail === cleanInput;
  const phoneMatches =
    inputPhoneDigits.length >= 10 &&
    customerPhoneDigits.length >= 10 &&
    customerPhoneDigits.slice(-10) === inputPhoneDigits.slice(-10);

  if (!emailMatches && !phoneMatches) {
    throw ApiError.badRequest("The phone or email does not match our records for this order number.");
  }

  // Return non-sensitive tracking summary (PII like full customer phone omitted)
  return sendSuccess(res, 200, "Order tracking details retrieved", {
    orderNumber: order.orderNumber,
    orderStatus: order.orderStatus,
    createdAt: order.createdAt,
    trackingNumber: order.trackingNumber || null,
    shippingPlatform: order.shippingPlatform || null,
    shippingPlatformLabel: order.shippingPlatformLabel || null,
    trackingUrl: order.trackingUrl || null,
    isDelivered: order.isDelivered,
    deliveredAt: order.deliveredAt || null,
    statusHistory: order.statusHistory || [],
    itemsCount: (order.items || []).reduce((acc, i) => acc + i.quantity, 0),
    items: (order.items || []).map((i) => ({
      name: i.name,
      quantity: i.quantity,
      image: i.image,
      color: i.color,
      size: i.size,
    })),
    shippingCity: order.shippingAddress?.city,
    shippingState: order.shippingAddress?.state,
    shippingPostalCode: order.shippingAddress?.postalCode,
    recipientName: order.shippingAddress?.fullName,
  });
});

module.exports = {
  createPaymentIntent,
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  adminCancelOrder,
  returnRequest,
  approveReturn,
  rejectReturn,
  completeReturnRefund,
  processExchange,
  getAllOrders,
  updateOrderStatus,
  sendTrackingEmail,
  getShipmentPlatforms,
  previewShipmentEmail,
  saveOrderShipment,
  notifyOrderShipment,
  trackOrderPublic,
};

