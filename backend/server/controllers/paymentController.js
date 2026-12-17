const mongoose = require("mongoose");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/apiResponse");
const { getKeyId, getWebhookSecret } = require("../config/razorpay");
const PaymentSession = require("../models/PaymentSession");
const PaymentEvent = require("../models/PaymentEvent");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const Shipment = require("../models/Shipment");
const shiprocketService = require("../services/shiprocketService");
const { restoreStockForItems } = require("../services/stockService");
const { handleSubOrderCancellation } = require("../services/settlementService");
const { pickShippingAddress, assertShippingAddress, releaseCoupon } = require("../services/checkoutService");
const {
  verifyCheckoutSignature,
  verifyWebhookSignature,
  createRazorpaySession,
  finalizePaymentSession,
} = require("../services/paymentService");

// @desc    Create or reuse a Razorpay order session for current cart
// @route   POST /api/payments/razorpay/order
// @access  Private
const createRazorpayOrder = asyncHandler(async (req, res) => {
  const shippingAddress = pickShippingAddress(req.body.shippingAddress);
  assertShippingAddress(shippingAddress);

  if (shiprocketService.isEnabled()) {
    const pinCheck = await shiprocketService.checkServiceability({
      pickupPostcode: shiprocketService.defaultWarehousePincode,
      deliveryPostcode: shippingAddress.postalCode,
      cod: 0,
    });
    if (!pinCheck.serviceable) {
      throw ApiError.badRequest(
        `Delivery is currently not serviceable to pincode ${shippingAddress.postalCode}`
      );
    }
  }

  const session = await createRazorpaySession({
    user: req.user,
    shippingAddress,
  });

  return sendSuccess(res, 200, "Payment session created", {
    keyId: getKeyId(),
    razorpayOrderId: session.razorpayOrderId,
    amount: session.amount, // in paise
    currency: session.currency,
    sessionId: session._id,
    orderSummary: {
      totalPrice: session.totalPrice,
      itemsPrice: session.itemsPrice,
      discountAmount: session.discountAmount,
      shippingPrice: session.shippingPrice,
      taxPrice: session.taxPrice,
      itemsCount: session.items.length,
    },
    prefill: {
      name: shippingAddress.fullName || req.user.name || "",
      email: req.user.email || "",
      contact: shippingAddress.phone || req.user.phone || "",
    },
  });
});

// @desc    Verify Razorpay checkout signature and finalize the order
// @route   POST /api/payments/razorpay/verify
// @access  Private
const verifyRazorpayPayment = asyncHandler(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    throw ApiError.badRequest("Missing required Razorpay payment verification fields");
  }

  const isValidSignature = verifyCheckoutSignature({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
  });

  if (!isValidSignature) {
    throw ApiError.badRequest("Payment signature verification failed. Please contact support if amount was deducted.");
  }

  const session = await PaymentSession.findOne({
    razorpayOrderId: razorpay_order_id,
    user: req.user._id,
  });

  if (!session) {
    throw ApiError.notFound("Payment session not found or does not belong to the current user");
  }

  const result = await finalizePaymentSession({
    session,
    paymentId: razorpay_payment_id,
  });

  return sendSuccess(res, 200, "Payment verified and order placed successfully", {
    orderId: result.order?._id,
    orderNumber: result.order?.orderNumber,
    status: result.status,
  });
});

// @desc    Poll payment session status (fallback for slow webhooks / tab closed)
// @route   GET /api/payments/session/:sessionId/status
// @access  Private
const getPaymentSessionStatus = asyncHandler(async (req, res) => {
  const session = await PaymentSession.findOne({
    _id: req.params.sessionId,
    user: req.user._id,
  });

  if (!session) {
    throw ApiError.notFound("Payment session not found");
  }

  let orderNumber = null;
  if (session.order) {
    const order = await Order.findById(session.order).select("orderNumber");
    orderNumber = order?.orderNumber;
  }

  return sendSuccess(res, 200, "Payment session status retrieved", {
    status: session.status,
    orderId: session.order,
    orderNumber,
    failureReason: session.failureReason,
  });
});

// @desc    Razorpay Webhook listener (idempotent, server-to-server)
// @route   POST /api/payments/razorpay/webhook
// @access  Public (verified via Razorpay HMAC signature)
const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers["x-razorpay-signature"];
  const eventId = req.headers["x-razorpay-event-id"];
  const webhookSecret = getWebhookSecret();

  if (!webhookSecret) {
    console.warn("[Razorpay Webhook] RAZORPAY_WEBHOOK_SECRET is not configured; skipping webhook");
    return res.status(200).json({ status: "ignored_unconfigured" });
  }

  // Use rawBody buffer captured before json parsing
  const rawBody = req.rawBody || JSON.stringify(req.body);
  const isValid = verifyWebhookSignature(rawBody, signature, webhookSecret);

  if (!isValid) {
    console.error("[Razorpay Webhook] Invalid webhook signature received");
    throw ApiError.unauthorized("Invalid webhook signature");
  }

  const event = req.body;
  const eventType = event.event;

  // Deduplication check
  if (eventId) {
    try {
      await PaymentEvent.create({
        eventId,
        type: eventType,
        razorpayOrderId:
          event.payload?.payment?.entity?.order_id ||
          event.payload?.order?.entity?.id ||
          "",
        razorpayPaymentId:
          event.payload?.payment?.entity?.id ||
          event.payload?.refund?.entity?.payment_id ||
          "",
      });
    } catch (err) {
      if (err.code === 11000) {
        // Event already processed
        return res.status(200).json({ status: "duplicate_ignored" });
      }
      throw err;
    }
  }

  const paymentEntity = event.payload?.payment?.entity;

  if (eventType === "payment.captured" || eventType === "order.paid") {
    const orderId = paymentEntity?.order_id || event.payload?.order?.entity?.id;
    const paymentId = paymentEntity?.id;

    if (orderId && paymentId) {
      const session = await PaymentSession.findOne({ razorpayOrderId: orderId });
      if (session && session.status !== "completed") {
        await finalizePaymentSession({ session, paymentId }).catch((err) => {
          console.error("[Razorpay Webhook] Error finalizing payment:", err.message);
        });
      }
    }
  } else if (eventType === "payment.failed") {
    const orderId = paymentEntity?.order_id;
    if (orderId) {
      const session = await PaymentSession.findOne({ razorpayOrderId: orderId });
      if (session && session.status === "created") {
        session.lastPaymentError = paymentEntity?.error_description || "Payment failed";
        await session.save();
      }
    }
  } else if (
    eventType === "refund.created" ||
    eventType === "refund.processed" ||
    eventType === "refund.failed"
  ) {
    const refundEntity = event.payload?.refund?.entity;
    const rzpPaymentId = refundEntity?.payment_id;
    const rzpRefundId = refundEntity?.id;

    if (rzpPaymentId && rzpRefundId) {
      const order = await Order.findOne({ "payment.razorpayPaymentId": rzpPaymentId });
      if (order) {
        if (!order.payment) order.payment = {};
        if (!Array.isArray(order.payment.refunds)) order.payment.refunds = [];
        if (!Array.isArray(order.statusHistory)) order.statusHistory = [];

        const nextRefundStatus =
          eventType === "refund.failed"
            ? "failed"
            : eventType === "refund.processed"
            ? "processed"
            : refundEntity.status || "pending";

        const existingRefund = order.payment.refunds.find((r) => r.refundId === rzpRefundId);
        if (existingRefund) {
          existingRefund.status = nextRefundStatus;
          if (refundEntity.amount) existingRefund.amount = refundEntity.amount;
        } else {
          order.payment.refunds.push({
            refundId: rzpRefundId,
            amount: refundEntity.amount || order.payment.amount || 0,
            status: nextRefundStatus,
            method: "razorpay",
          });
        }

        if (eventType === "refund.failed") {
          order.paymentStatus = "refund_pending";
          order.statusHistory.push({
            status: order.orderStatus,
            note: `Razorpay refund ${rzpRefundId} failed — manual review required.`,
          });
          await order.save();
        } else if (eventType === "refund.processed" || nextRefundStatus === "processed") {
          const totalOrderPaise =
            order.payment.amount || Math.round((Number(order.totalPrice) || 0) * 100);
          const totalRefundedPaise = order.payment.refunds
            .filter((r) => r.status !== "failed")
            .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
          const isFullRefund = totalOrderPaise > 0 ? totalRefundedPaise >= totalOrderPaise : true;

          order.paymentStatus = isFullRefund ? "refunded" : "partially_refunded";

          // If full refund was initiated directly from Razorpay Dashboard while order wasn't yet cancelled/refunded
          if (isFullRefund && !["cancelled", "refunded"].includes(order.orderStatus)) {
            const wasPreShip = ["pending", "processing"].includes(order.orderStatus);
            const alreadyClaimed = Boolean(order.cancellationClaimedAt);

            if (!alreadyClaimed) {
              order.cancellationClaimedAt = new Date();
              if (wasPreShip) {
                let activeShipments = [];
                if (mongoose.connection?.readyState === 1 && typeof Shipment.find === "function") {
                  activeShipments =
                    (await Shipment.find({
                      order: order._id,
                      direction: { $ne: "reverse" },
                      status: { $nin: ["Cancelled", "Returned", "RTO", "RTO Initiated", "RTO Delivered"] },
                    })) || [];
                } else {
                  const single = await Shipment.findOne({
                    order: order._id,
                    status: { $nin: ["Cancelled", "Returned", "RTO", "RTO Initiated", "RTO Delivered"] },
                  });
                  if (single) activeShipments = [single];
                }
                for (const shipment of activeShipments) {
                  if (shiprocketService.isEnabled()) {
                    if (shipment.waybillNumber) {
                      await shiprocketService.cancelShipmentAwbs([shipment.waybillNumber]).catch(() => {});
                    }
                    if (shipment.shiprocketOrderId) {
                      await shiprocketService.cancelOrders([shipment.shiprocketOrderId]).catch(() => {});
                    }
                  }
                  shipment.status = "Cancelled";
                  await shipment.save();
                }
                order.trackingNumber = "";
                order.trackingUrl = "";
                order.shippingPlatform = "";
                order.shippingPlatformLabel = "";
                order.trackingAssignedAt = null;
              }

              await restoreStockForItems(order.items || []);
              if (order.couponCode && typeof releaseCoupon === "function") {
                await releaseCoupon(order.couponCode, order.user);
              }

              const children = (await SubOrder.find({ parentOrder: order._id })) || [];
              for (const child of children) {
                child.orderStatus = "refunded";
                child.paymentStatus = "refunded";
                if (wasPreShip) {
                  child.trackingNumber = "";
                  child.trackingUrl = "";
                  child.shippingPlatform = "";
                  child.shippingPlatformLabel = "";
                  child.trackingAssignedAt = null;
                }
                await handleSubOrderCancellation({
                  subOrder: child,
                  reason: `Refunded via Razorpay (${rzpRefundId})`,
                });
                await child.save();
              }
            }

            order.orderStatus = "refunded";
            order.statusHistory.push({
              status: "refunded",
              note: `Razorpay refund ${rzpRefundId} processed.`,
            });
          }

          await order.save();
        } else {
          await order.save();
        }
      }
    }
  }

  return res.status(200).json({ status: "processed" });
});

module.exports = {
  createRazorpayOrder,
  verifyRazorpayPayment,
  getPaymentSessionStatus,
  handleRazorpayWebhook,
};
