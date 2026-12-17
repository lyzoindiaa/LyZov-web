const crypto = require("crypto");
const mongoose = require("mongoose");
const shiprocketService = require("../services/shiprocketService");
const Shipment = require("../models/Shipment");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const User = require("../models/User");
const Product = require("../models/Product");
const Notification = require("../models/Notification");
const {
  emailCustomerOrderStatusUpdate,
  emailCustomerOrderCancelled,
} = require("../utils/orderCustomerNotifications");
const {
  handleSubOrderDelivery,
  handleSubOrderCancellation,
} = require("../services/settlementService");
const { restoreStockForItems } = require("../services/stockService");

const PRODUCT_SHIPPING_FIELDS =
  "title slug images sku lyId hsnNumber weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight seller";

const NON_ACTIVE_SHIPMENT_STATUSES = [
  "Cancelled",
  "Returned",
  "RTO",
  "RTO Initiated",
  "RTO Delivered",
];

const handleShiprocketError = (res, error, context = "Shiprocket request") => {
  const networkCodes = ["ECONNABORTED", "ETIMEDOUT", "ECONNREFUSED", "ENOTFOUND", "ECONNRESET"];

  if (networkCodes.includes(error.code)) {
    console.error(`[Shiprocket] Network error during "${context}":`, error.code, error.message);
    return res.status(503).json({
      success: false,
      message: "Shipping partner unreachable, please retry in a moment.",
      errorCode: error.code,
    });
  }

  if (error.response) {
    const status = error.response.status || error.status || 502;
    console.error(`[Shiprocket] HTTP ${status} during "${context}":`, error.response.data);
    return res.status(status >= 500 ? 502 : status).json({
      success: false,
      message: error.message || `Shipping partner returned an error (${status}).`,
      detail: error.response.data,
    });
  }

  console.error(`[Shiprocket] Unknown error during "${context}":`, error.message);
  return res.status(500).json({
    success: false,
    message: `Failed: ${context}`,
    error: error.message,
  });
};

/**
 * Normalizes Shiprocket numeric status IDs (1..42) and raw status text to Shipment enum values.
 * Checks RTO before Delivered so "RTO Delivered" never maps to customer "Delivered".
 */
const normalizeShiprocketStatus = (rawStatusId, rawStatusText, fallbackStatus = "Created") => {
  const numericId =
    rawStatusId !== undefined && rawStatusId !== null && rawStatusId !== ""
      ? Number(rawStatusId)
      : NaN;

  if (!Number.isNaN(numericId)) {
    if (numericId === 1) return "AWB Assigned";
    if ([2, 3, 4, 5, 19, 27].includes(numericId)) return "Pickup Scheduled";
    if ([6, 42].includes(numericId)) return "Picked Up";
    if ([18, 38].includes(numericId)) return "In Transit";
    if (numericId === 17) return "Out for Delivery";
    if ([20, 21].includes(numericId)) return "NDR";
    if (numericId === 7) return "Delivered";
    if (numericId === 10) return "RTO Delivered";
    if ([9, 14, 40, 41].includes(numericId)) return "RTO Initiated";
    if ([8, 16].includes(numericId)) return "Cancelled";
  }

  const lower = String(rawStatusText || "").trim().toLowerCase();
  if (!lower) return fallbackStatus;

  if (lower.includes("rto delivered")) return "RTO Delivered";
  if (lower.includes("rto")) return "RTO Initiated";
  if (lower.includes("returned")) return "Returned";
  if (lower.includes("cancelled") || lower.includes("canceled")) return "Cancelled";
  if (lower.includes("undelivered") || lower.includes("ndr") || lower.includes("pickup error")) return "NDR";
  if (lower.includes("out for delivery")) return "Out for Delivery";
  if (lower.includes("picked up") || lower.includes("pickup done") || lower === "shipped") return "Picked Up";
  if (
    lower.includes("pickup scheduled") ||
    lower.includes("pickup generated") ||
    lower.includes("pickup queued") ||
    lower.includes("manifest") ||
    lower.includes("label generated") ||
    lower.includes("out for pickup")
  ) {
    return "Pickup Scheduled";
  }
  if (lower.includes("awb assigned")) return "AWB Assigned";
  if (lower.includes("in transit") || lower.includes("dispatched") || lower.includes("reached")) return "In Transit";
  if (lower.includes("delivered")) return "Delivered";

  return fallbackStatus;
};

exports.normalizeShiprocketStatus = normalizeShiprocketStatus;

/**
 * Resolves a Mongoose query or plain mocked object safely with optional populate calls.
 */
async function resolveQueryWithPopulate(queryOrDoc, populates = []) {
  if (!queryOrDoc) return null;
  let current = queryOrDoc;
  if (typeof current.populate === "function") {
    for (const [path, select] of populates) {
      current = current.populate(path, select);
    }
  }
  return await current;
}

/**
 * Resolves either an Order._id, SubOrder._id, subOrderNumber, or orderNumber,
 * and enforces strict tenant ownership when requestingUser.role === "seller".
 */
async function resolveOrderContext(idOrOrder, requestingUser = null) {
  if (!idOrOrder) {
    return { order: null, subOrder: null, forbidden: false };
  }

  if (typeof idOrOrder === "object" && idOrOrder._id && !mongoose.isValidObjectId(idOrOrder)) {
    return { order: idOrOrder, subOrder: null, forbidden: false };
  }

  const cleanId = String(idOrOrder).trim();
  let order = null;
  let subOrder = null;

  if (mongoose.isValidObjectId(cleanId)) {
    order = await resolveQueryWithPopulate(Order.findById(cleanId), [
      ["user", "name email phone"],
      ["items.product", PRODUCT_SHIPPING_FIELDS],
    ]);
  } else {
    order = await resolveQueryWithPopulate(Order.findOne({ orderNumber: cleanId }), [
      ["user", "name email phone"],
      ["items.product", PRODUCT_SHIPPING_FIELDS],
    ]).catch(() => null);
  }

  if (!order) {
    const subQuery = mongoose.isValidObjectId(cleanId)
      ? { _id: cleanId }
      : { subOrderNumber: cleanId };
    subOrder = await resolveQueryWithPopulate(SubOrder.findOne(subQuery), [
      ["customer", "name email phone"],
      ["items.product", PRODUCT_SHIPPING_FIELDS],
    ]).catch(() => null);

    if (subOrder?.parentOrder) {
      order = await resolveQueryWithPopulate(Order.findById(subOrder.parentOrder), [
        ["user", "name email phone"],
        ["items.product", PRODUCT_SHIPPING_FIELDS],
      ]);
    }
  }

  if (!order && !subOrder) {
    return { order: null, subOrder: null, forbidden: false };
  }

  if (requestingUser && requestingUser.role === "seller") {
    const sellerIdStr = String(requestingUser._id);
    if (subOrder) {
      if (String(subOrder.seller) !== sellerIdStr) {
        return { order: null, subOrder: null, forbidden: true };
      }
    } else if (order) {
      const ownedSub = await resolveQueryWithPopulate(
        SubOrder.findOne({ parentOrder: order._id, seller: requestingUser._id }),
        [
          ["customer", "name email phone"],
          ["items.product", PRODUCT_SHIPPING_FIELDS],
        ]
      ).catch(() => null);

      if (ownedSub) {
        subOrder = ownedSub;
      } else {
        const ownsDirectItem = Array.isArray(order.items) && order.items.some((item) => {
          const itemSeller = item.seller?._id || item.seller || item.product?.seller?._id || item.product?.seller;
          return itemSeller && String(itemSeller) === sellerIdStr;
        });
        if (!ownsDirectItem) {
          return { order: null, subOrder: null, forbidden: true };
        }
      }
    }
  }

  return { order, subOrder, forbidden: false };
}

exports.resolveOrderContext = resolveOrderContext;

/**
 * Enforces that a seller can only operate on shipments belonging to them.
 */
async function assertShipmentAccess(shipment, requestingUser) {
  if (!shipment || !requestingUser || requestingUser.role === "admin") {
    return true;
  }
  if (requestingUser.role !== "seller") {
    return false;
  }

  const sellerIdStr = String(requestingUser._id);
  if (shipment.vendor && String(shipment.vendor) === sellerIdStr) {
    return true;
  }

  if (mongoose.connection?.readyState === 1 && shipment.order) {
    const subQuery = shipment.subOrder
      ? { $or: [{ _id: shipment.subOrder }, { parentOrder: shipment.order }], seller: requestingUser._id }
      : { parentOrder: shipment.order, seller: requestingUser._id };
    const ownsSubOrder = await SubOrder.exists(subQuery).catch(() => null);
    if (ownsSubOrder) return true;

    const orderDoc = await Order.findById(shipment.order).select("items.seller").lean().catch(() => null);
    if (
      orderDoc?.items?.some(
        (it) => it.seller && String(it.seller) === sellerIdStr
      )
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the seller's Shiprocket pickup location nickname and warehouse return address.
 */
async function resolveSellerLogisticsProfile({ order = null, subOrder = null, fallbackUser = null } = {}) {
  const firstItemSeller = Array.isArray(order?.items)
    ? order.items.find((i) => i.seller || i.product?.seller)
    : null;
  const sellerId =
    subOrder?.seller ||
    firstItemSeller?.seller?._id ||
    firstItemSeller?.seller ||
    firstItemSeller?.product?.seller?._id ||
    firstItemSeller?.product?.seller ||
    (fallbackUser?.role === "seller" ? fallbackUser._id : null);

  let sellerDoc = null;
  if (sellerId) {
    try {
      const userQuery = User.findById(sellerId);
      if (userQuery && typeof userQuery.select === "function") {
        const selected = userQuery.select("name email phone sellerProfile");
        sellerDoc = typeof selected.lean === "function" ? await selected.lean() : await selected;
      } else {
        sellerDoc = await userQuery;
      }
    } catch {
      sellerDoc = null;
    }
  }

  const sp = sellerDoc?.sellerProfile || {};
  const ba = sp.businessAddress || {};

  const pickupLocation =
    sp.shiprocketPickupLocation || shiprocketService.defaultPickupLocation;

  const warehouseOptions = {
    sellerBusinessName: sp.businessName || sellerDoc?.name || undefined,
    warehouseAddressLine1: ba.addressLine1 || undefined,
    warehouseAddressLine2: ba.addressLine2 || undefined,
    warehouseCity: ba.city || undefined,
    warehouseState: ba.state || undefined,
    warehousePincode: ba.postalCode || undefined,
    warehouseEmail: sellerDoc?.email || undefined,
    warehousePhone: sellerDoc?.phone || undefined,
  };

  return { sellerId, sellerDoc, pickupLocation, warehouseOptions };
}

exports.resolveSellerLogisticsProfile = resolveSellerLogisticsProfile;

const findShipmentByIdentifier = async (identifier) => {
  const clean = String(identifier || "").trim();
  if (!clean) return null;

  const orConditions = [{ waybillNumber: clean }, { channelOrderId: clean }];
  if (/^\d+$/.test(clean)) {
    const num = Number(clean);
    orConditions.push({ shiprocketShipmentId: num }, { shiprocketOrderId: num });
  }
  if (mongoose.isValidObjectId(clean)) {
    orConditions.push({ _id: clean }, { order: clean }, { subOrder: clean });
  }

  return Shipment.findOne({ $or: orConditions }).sort("-createdAt");
};

const extractAwbData = (awbResponse) => {
  const payload = awbResponse?.response?.data || awbResponse?.data || awbResponse || {};
  return {
    awbAssignStatus: awbResponse?.awb_assign_status ?? payload?.awb_assign_status,
    awbCode: payload?.awb_code ? String(payload.awb_code).trim() : "",
    courierCompanyId: payload?.courier_company_id ? Number(payload.courier_company_id) : null,
    courierName: payload?.courier_name || "",
    errorMessage:
      payload?.awb_assign_error ||
      awbResponse?.message ||
      payload?.message ||
      "",
  };
};

const syncOrderTrackingFromShipment = async (
  order,
  shipment,
  { subOrder = null, markAsShipped = false, note } = {}
) => {
  if (!order) return;

  const trackingUrl = shipment.waybillNumber
    ? shipment.trackingUrl ||
      `https://shiprocket.co/tracking/${encodeURIComponent(shipment.waybillNumber)}`
    : order.trackingUrl || "";
  const platformLabel = shipment.courierName || "Shiprocket";

  if (subOrder) {
    if (shipment.waybillNumber) {
      subOrder.trackingNumber = shipment.waybillNumber;
      subOrder.trackingUrl = trackingUrl;
      subOrder.trackingAssignedAt = subOrder.trackingAssignedAt || new Date();
    }
    subOrder.shippingPlatform = "shiprocket";
    subOrder.shippingPlatformLabel = platformLabel;

    if (markAsShipped && !["shipped", "delivered", "cancelled", "refunded"].includes(subOrder.orderStatus)) {
      subOrder.orderStatus = "shipped";
    } else if (subOrder.orderStatus === "pending") {
      subOrder.orderStatus = "processing";
    }

    if (!Array.isArray(subOrder.statusHistory)) subOrder.statusHistory = [];
    subOrder.statusHistory.push({
      status: subOrder.orderStatus,
      note:
        note ||
        (shipment.waybillNumber
          ? `Manifested via Shiprocket (${platformLabel}). AWB: ${shipment.waybillNumber}`
          : `Order created in Shiprocket (Order ID: ${shipment.shiprocketOrderId}). Pending AWB assignment.`),
    });
    await subOrder.save();
  }

  if (shipment.waybillNumber) {
    order.trackingNumber = shipment.waybillNumber;
    order.trackingUrl = trackingUrl;
    order.trackingAssignedAt = order.trackingAssignedAt || new Date();
  }
  order.shippingPlatform = "shiprocket";
  order.shippingPlatformLabel = platformLabel;

  if (markAsShipped && !["shipped", "delivered", "cancelled", "refunded"].includes(order.orderStatus)) {
    order.orderStatus = "shipped";
  } else if (order.orderStatus === "pending") {
    order.orderStatus = "processing";
  }

  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({
    status: order.orderStatus,
    note:
      note ||
      (shipment.waybillNumber
        ? `Manifested via Shiprocket (${platformLabel}). AWB: ${shipment.waybillNumber}`
        : `Order created in Shiprocket (Order ID: ${shipment.shiprocketOrderId}). Pending AWB assignment.`),
  });

  await order.save();

  if (!subOrder && order.hasSubOrders && Array.isArray(order.subOrders) && order.subOrders.length === 1) {
    await SubOrder.findByIdAndUpdate(order.subOrders[0], {
      $set: {
        trackingNumber: order.trackingNumber,
        shippingPlatform: order.shippingPlatform,
        shippingPlatformLabel: order.shippingPlatformLabel,
        trackingUrl: order.trackingUrl,
        trackingAssignedAt: order.trackingAssignedAt,
        orderStatus: order.orderStatus,
      },
    }).catch(() => {});
  }
};

/**
 * Core reusable fulfillment engine used by both manual API manifestation and automatic post-checkout dispatch.
 */
async function fulfillOrderTarget({
  order,
  subOrder = null,
  actorUser = null,
  bodyOptions = {},
  customerUser = null,
}) {
  const targetDoc = subOrder || order;
  if (["cancelled", "refunded"].includes(targetDoc.orderStatus)) {
    const err = new Error("Cannot ship a cancelled or refunded order");
    err.status = 400;
    throw err;
  }

  const shipmentQuery = {
    order: order._id,
    direction: { $ne: "reverse" },
    status: { $nin: NON_ACTIVE_SHIPMENT_STATUSES },
  };
  if (subOrder?._id) {
    shipmentQuery.subOrder = subOrder._id;
  }

  const existingShipment = await Shipment.findOne(shipmentQuery);
  if (existingShipment?.waybillNumber) {
    return {
      alreadyManifested: true,
      shipment: existingShipment,
      order,
      subOrder,
    };
  }

  const sellerProfile = await resolveSellerLogisticsProfile({
    order,
    subOrder,
    fallbackUser: actorUser,
  });

  const pickupWarehouse =
    bodyOptions.pickupWarehouseName ||
    bodyOptions.pickup_location ||
    sellerProfile.pickupLocation ||
    shiprocketService.defaultPickupLocation;

  const isAlreadyPaidOrZero =
    Boolean(targetDoc.isPaid) ||
    Boolean(order.isPaid) ||
    (targetDoc.totalPrice !== undefined && Number(targetDoc.totalPrice) <= 0);
  const paymentMode =
    targetDoc.paymentMethod === "cod" && !isAlreadyPaidOrZero ? "COD" : "Prepaid";

  const payloadOrderSource = subOrder
    ? {
        ...(typeof subOrder.toObject === "function" ? subOrder.toObject() : subOrder),
        orderNumber: subOrder.subOrderNumber,
        user: order.user || customerUser,
      }
    : {
        ...(typeof order.toObject === "function" ? order.toObject() : order),
        user: order.user || customerUser,
      };

  const metrics = shiprocketService.extractPackageMetrics(payloadOrderSource, bodyOptions);
  const requestedCourierId = bodyOptions.courierId ? Number(bodyOptions.courierId) : null;
  const schedulePickup =
    bodyOptions.schedulePickup !== undefined
      ? Boolean(bodyOptions.schedulePickup)
      : shiprocketService.isAutoPickupEnabled();
  const markAsShipped = Boolean(bodyOptions.markAsShipped);

  // Compute unique channelOrderId suffix if previous Shiprocket shipments for this order were cancelled
  let cancelledCount = 0;
  if (typeof Shipment.countDocuments === "function") {
    cancelledCount = await Shipment.countDocuments({
      order: order._id,
      ...(subOrder?._id ? { subOrder: subOrder._id } : {}),
      direction: { $ne: "reverse" },
      status: "Cancelled",
    }).catch(() => 0);
  }
  const baseChannelId = String(subOrder?.subOrderNumber || order.orderNumber || order._id);
  const channelOrderId =
    bodyOptions.channelOrderId ||
    (cancelledCount > 0 ? `${baseChannelId}-R${cancelledCount + 1}` : baseChannelId);

  const vendorId =
    sellerProfile.sellerId ||
    actorUser?._id ||
    order.user?._id ||
    order.user;

  if (shiprocketService.isEnabled()) {
    let shipment = existingShipment;
    let createRes = null;

    if (!shipment || !shipment.shiprocketShipmentId) {
      const payload = shiprocketService.buildForwardOrderPayload(payloadOrderSource, {
        ...bodyOptions,
        channelOrderId,
        pickupLocation: pickupWarehouse,
        paymentMode,
        customerEmail: bodyOptions.customerEmail || customerUser?.email || order.user?.email,
      });

      createRes = await shiprocketService.createAdhocOrder(payload);
      const srOrderId = createRes?.order_id ? Number(createRes.order_id) : null;
      const srShipmentId = createRes?.shipment_id ? Number(createRes.shipment_id) : null;

      if (!srOrderId && !srShipmentId) {
        const err = new Error(createRes?.message || "Shiprocket rejected order creation");
        err.status = 502;
        err.response = { status: 502, data: createRes };
        throw err;
      }

      const initialAwb = createRes?.awb_code ? String(createRes.awb_code).trim() : null;
      shipment = new Shipment({
        order: order._id,
        subOrder: subOrder?._id || null,
        vendor: vendorId,
        direction: "forward",
        provider: "shiprocket",
        channelOrderId,
        shiprocketOrderId: srOrderId,
        shiprocketShipmentId: srShipmentId,
        waybillNumber: initialAwb,
        courierCompanyId: createRes?.courier_company_id
          ? Number(createRes.courier_company_id)
          : requestedCourierId,
        courierName: createRes?.courier_name || "Shiprocket",
        courier: createRes?.courier_name || "shiprocket",
        pickupWarehouseName: pickupWarehouse,
        paymentMode,
        dimensions: metrics,
        trackingUrl: initialAwb ? `https://shiprocket.co/tracking/${encodeURIComponent(initialAwb)}` : "",
        status: initialAwb ? "AWB Assigned" : "Created",
        isTest: false,
      });
      await shipment.save();
    }

    let awbError = null;
    let awbRes = null;
    if (!shipment.waybillNumber && shipment.shiprocketShipmentId && bodyOptions.assignAwb !== false) {
      try {
        awbRes = await shiprocketService.assignAwb({
          shipmentId: shipment.shiprocketShipmentId,
          courierId: requestedCourierId || shipment.courierCompanyId || undefined,
        });
        const awbInfo = extractAwbData(awbRes);
        if (awbInfo.awbCode && awbInfo.awbAssignStatus !== 0) {
          shipment.waybillNumber = awbInfo.awbCode;
          shipment.courierCompanyId = awbInfo.courierCompanyId || shipment.courierCompanyId;
          shipment.courierName = awbInfo.courierName || shipment.courierName || "Shiprocket";
          shipment.courier = shipment.courierName;
          shipment.trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(awbInfo.awbCode)}`;
          shipment.status = "AWB Assigned";
          await shipment.save();
        } else {
          awbError = awbInfo.errorMessage || "AWB assignment pending (check Shiprocket wallet or courier)";
        }
      } catch (err) {
        awbError = err.message || "AWB assignment failed";
      }
    }

    let pickupRes = null;
    if (shipment.waybillNumber && schedulePickup && shipment.shiprocketShipmentId) {
      try {
        pickupRes = await shiprocketService.generatePickup([shipment.shiprocketShipmentId]);
        const pickupInfo = pickupRes?.response || pickupRes || {};
        shipment.status = "Pickup Scheduled";
        shipment.pickupScheduledDate = pickupInfo.pickup_scheduled_date || shipment.pickupScheduledDate;
        shipment.pickupTokenNumber = pickupInfo.pickup_token_number || shipment.pickupTokenNumber;
        await shipment.save();
      } catch (pickupErr) {
        console.warn("[Shiprocket] Auto pickup scheduling failed:", pickupErr.message);
      }
    }

    // Best-effort label pre-generation so seller can open PDF in 1 click
    if (shipment.waybillNumber && shipment.shiprocketShipmentId && !shipment.labelUrl) {
      try {
        const labelRes = await shiprocketService.generateLabel([shipment.shiprocketShipmentId]);
        const labelUrl = labelRes?.label_url || labelRes?.response?.label_url || "";
        if (labelUrl) {
          shipment.labelUrl = labelUrl;
          await shipment.save();
        }
      } catch {
        // Non-blocking: label can still be generated on demand
      }
    }

    await syncOrderTrackingFromShipment(order, shipment, { subOrder, markAsShipped });

    if (shipment.waybillNumber) {
      await Notification.create({
        user: order.user?._id || order.user,
        title: "Order Dispatched for Packing",
        message: `Your order ${order.orderNumber} is being prepared with ${shipment.courierName}. Tracking AWB: ${shipment.waybillNumber}`,
        type: "order",
        link: `/dashboard/orders/${order._id}`,
      }).catch(() => {});

      emailCustomerOrderStatusUpdate(order, {
        newStatus: order.orderStatus,
        note: `Shipment manifested via ${shipment.courierName}. Tracking AWB: ${shipment.waybillNumber}`,
        trackingNumber: shipment.waybillNumber,
      }).catch((err) => console.error("[EmailService] Manifest tracking email error:", err.message));
    }

    return {
      alreadyManifested: false,
      partialManifest: !shipment.waybillNumber,
      awbError,
      shipment,
      order,
      subOrder,
      shiprocket: { create: createRes, awb: awbRes, pickup: pickupRes },
    };
  }

  // Offline / Simulated Mode (SHIPROCKET_ENABLED=false)
  const simOrderId = Math.floor(1000000 + Math.random() * 8999999);
  const simShipmentId = simOrderId + 1;
  const waybill = bodyOptions.waybill || `SR-AWB-${Date.now()}`;
  const courierName = bodyOptions.courierName || "Shiprocket Standard (Test)";
  const trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(waybill)}`;

  const newShipment = new Shipment({
    order: order._id,
    subOrder: subOrder?._id || null,
    vendor: vendorId,
    direction: "forward",
    provider: "shiprocket",
    channelOrderId,
    shiprocketOrderId: simOrderId,
    shiprocketShipmentId: simShipmentId,
    waybillNumber: waybill,
    courierCompanyId: requestedCourierId,
    courierName,
    courier: courierName,
    pickupWarehouseName: pickupWarehouse,
    paymentMode,
    dimensions: metrics,
    trackingUrl,
    status: schedulePickup ? "Pickup Scheduled" : "AWB Assigned",
    pickupScheduledDate: schedulePickup ? new Date().toISOString().slice(0, 10) : "",
    isTest: true,
  });
  await newShipment.save();

  await syncOrderTrackingFromShipment(order, newShipment, { subOrder, markAsShipped });

  await Notification.create({
    user: order.user?._id || order.user,
    title: "Order Dispatched for Packing",
    message: `Your order ${order.orderNumber} is being prepared for shipping. Tracking AWB: ${waybill}`,
    type: "order",
    link: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  emailCustomerOrderStatusUpdate(order, {
    newStatus: order.orderStatus,
    note: `Shipment manifested. Tracking AWB: ${waybill}`,
    trackingNumber: waybill,
  }).catch((err) => console.error("[EmailService] Manifest tracking email error:", err.message));

  return {
    alreadyManifested: false,
    partialManifest: false,
    shipment: newShipment,
    order,
    subOrder,
    shiprocket: null,
  };
}

/**
 * Automatically fulfills a newly placed order (or exchange replacement) with zero clicks.
 * Never throws so checkout/payment never fails if Shiprocket experiences a transient issue.
 */
exports.autoFulfillPlacedOrder = async (orderInput, customerUser = null) => {
  if (!orderInput || !shiprocketService.isAutoShipEnabled()) {
    return { skipped: true };
  }

  try {
    let order = orderInput;
    if (orderInput._id && mongoose.connection?.readyState === 1) {
      const hydrated = await resolveQueryWithPopulate(Order.findById(orderInput._id), [
        ["user", "name email phone"],
        ["items.product", PRODUCT_SHIPPING_FIELDS],
      ]).catch(() => null);
      if (hydrated) order = hydrated;
    }

    let subOrders = [];
    if (order.hasSubOrders && mongoose.connection?.readyState === 1) {
      subOrders =
        (await resolveQueryWithPopulate(SubOrder.find({ parentOrder: order._id }), [
          ["customer", "name email phone"],
          ["items.product", PRODUCT_SHIPPING_FIELDS],
        ]).catch(() => [])) || [];
    }

    const shipments = [];
    if (subOrders.length > 1) {
      for (const so of subOrders) {
        const res = await fulfillOrderTarget({
          order,
          subOrder: so,
          customerUser,
        });
        if (res?.shipment) shipments.push(res.shipment);
      }
    } else {
      const res = await fulfillOrderTarget({
        order,
        subOrder: subOrders[0] || null,
        customerUser,
      });
      if (res?.shipment) shipments.push(res.shipment);
    }

    return { success: true, shipments };
  } catch (err) {
    console.error("[Shiprocket AutoShip] Non-blocking auto-fulfillment error:", err.message);
    return { success: false, error: err.message };
  }
};

const isValidIndianPin = (val) => /^[1-9][0-9]{5}$/.test(String(val || "").trim());

/**
 * Resolves the pickup pincode for delivery availability / rate estimation:
 * explicit pickupPostcode > orderTarget seller > product/items seller > active seller > global fallback.
 */
async function resolveSellerPickupPostcode({
  explicitPickupPostcode,
  productId,
  items,
  orderTarget,
} = {}) {
  if (isValidIndianPin(explicitPickupPostcode)) {
    return String(explicitPickupPostcode).trim();
  }

  if (mongoose.connection?.readyState === 1) {
    try {
      const orderSellerId = orderTarget?.seller?._id || orderTarget?.seller;
      if (orderSellerId) {
        const seller = await User.findById(orderSellerId)
          .select("sellerProfile.businessAddress.postalCode")
          .lean();
        const pin = seller?.sellerProfile?.businessAddress?.postalCode;
        if (isValidIndianPin(pin)) return String(pin).trim();
      }

      const candidateProductId =
        productId ||
        (Array.isArray(items) && items.length > 0
          ? items[0]?.productId || items[0]?.product?._id || items[0]?.product
          : null);

      if (candidateProductId && mongoose.Types.ObjectId.isValid(String(candidateProductId))) {
        const prod = await Product.findById(candidateProductId)
          .select("seller")
          .populate("seller", "sellerProfile.businessAddress.postalCode")
          .lean();
        const pin = prod?.seller?.sellerProfile?.businessAddress?.postalCode;
        if (isValidIndianPin(pin)) return String(pin).trim();
      }

      const activeSeller = await User.findOne({
        role: "seller",
        isActive: { $ne: false },
        "sellerProfile.businessAddress.postalCode": { $regex: /^[1-9][0-9]{5}$/ },
      })
        .select("sellerProfile.businessAddress.postalCode")
        .lean();
      const sellerPin = activeSeller?.sellerProfile?.businessAddress?.postalCode;
      if (isValidIndianPin(sellerPin)) return String(sellerPin).trim();
    } catch (err) {
      console.warn("[Shipping] Failed to resolve seller pickup pincode:", err.message);
    }
  }

  return shiprocketService.defaultWarehousePincode;
}

exports.checkPincode = async (req, res) => {
  try {
    const { pincode } = req.params;
    const isValidPin = /^[1-9][0-9]{5}$/.test(String(pincode || "").trim());

    if (!isValidPin) {
      return res.status(200).json({
        success: true,
        data: {
          serviceable: false,
          pincode,
          codAvailable: false,
          message: "Invalid 6-digit pincode",
        },
      });
    }

    const pickupPostcode = await resolveSellerPickupPostcode({
      explicitPickupPostcode: req.query.pickupPostcode,
      productId: req.query.productId,
    });

    if (shiprocketService.isEnabled()) {
      const result = await shiprocketService.checkPincodeServiceability(pincode, {
        weightKg: req.query.weight ? Number(req.query.weight) : undefined,
        pickupPostcode,
      });

      const best = result.fastestCourier || result.recommendedCourier || result.cheapestCourier;
      const etaLabel = result.estimatedDeliveryDate
        ? `Estimated delivery by ${result.estimatedDeliveryDate}`
        : result.estimatedDays
        ? `Estimated delivery in ${result.estimatedDays} days`
        : "Standard delivery available";

      return res.status(200).json({
        success: true,
        data: {
          serviceable: result.serviceable,
          pincode,
          pickupPostcode,
          codAvailable: result.codAvailable,
          minRate: result.minRate,
          estimatedDeliveryDate: result.estimatedDeliveryDate,
          estimatedDays: result.estimatedDays,
          courierName: best?.courierName || "Shiprocket Partner",
          couriers: result.couriers,
          message: result.serviceable
            ? `${etaLabel} • ${result.codAvailable ? "COD Available" : "Prepaid Only"}`
            : "Pincode is currently not serviceable",
          raw: result.raw,
        },
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        serviceable: true,
        pincode,
        pickupPostcode,
        codAvailable: true,
        minRate: 0,
        estimatedDays: "3-7",
        estimatedDeliveryDate: "",
        mode: "offline",
        message: "Standard delivery available (3–7 business days) • Cash on Delivery available",
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "check pincode serviceability");
  }
};

exports.checkServiceability = async (req, res) => {
  try {
    const body = req.body || {};
    let deliveryPostcode = body.deliveryPostcode || body.pincode;
    let pickupPostcode = body.pickupPostcode || "";
    let weightKg = body.weightKg || body.weight || shiprocketService.defaultWeightKg;
    let lengthCm = body.lengthCm || body.length;
    let breadthCm = body.breadthCm || body.breadth;
    let heightCm = body.heightCm || body.height;
    let cod = body.cod !== undefined ? Number(Boolean(body.cod)) : body.paymentMethod === "cod" ? 1 : 0;
    let declaredValue = body.declaredValue || 500;

    if (!body.orderId && Array.isArray(body.items) && body.items.length > 0) {
      const metrics = shiprocketService.extractPackageMetrics({ items: body.items }, body);
      weightKg = metrics.weightKg;
      lengthCm = metrics.lengthCm;
      breadthCm = metrics.breadthCm;
      heightCm = metrics.heightCm;
    }

    let resolvedOrderTarget = null;
    if (body.orderId) {
      const ctx = await resolveOrderContext(body.orderId, req.user || null);
      if (ctx.forbidden) {
        return res.status(403).json({ success: false, message: "Forbidden: you do not own this order" });
      }
      const orderTarget = ctx.subOrder || ctx.order;
      resolvedOrderTarget = orderTarget;
      if (orderTarget) {
        deliveryPostcode = deliveryPostcode || orderTarget.shippingAddress?.postalCode;
        cod = body.cod !== undefined ? Number(Boolean(body.cod)) : orderTarget.paymentMethod === "cod" ? 1 : 0;
        declaredValue = Number(orderTarget.totalPrice) || declaredValue;
        const metrics = shiprocketService.extractPackageMetrics(orderTarget, body);
        weightKg = metrics.weightKg;
        lengthCm = metrics.lengthCm;
        breadthCm = metrics.breadthCm;
        heightCm = metrics.heightCm;
      }
    }

    pickupPostcode = await resolveSellerPickupPostcode({
      explicitPickupPostcode: pickupPostcode,
      productId: body.productId,
      items: body.items,
      orderTarget: resolvedOrderTarget,
    });

    if (!deliveryPostcode || !/^[1-9][0-9]{5}$/.test(String(deliveryPostcode).trim())) {
      return res.status(400).json({
        success: false,
        message: "A valid 6-digit delivery pincode is required",
      });
    }

    if (shiprocketService.isEnabled()) {
      const result = await shiprocketService.checkServiceability({
        pickupPostcode,
        deliveryPostcode,
        weightKg,
        cod,
        declaredValue,
        lengthCm,
        breadthCm,
        heightCm,
      });
      return res.status(200).json({ success: true, data: result });
    }

    return res.status(200).json({
      success: true,
      data: {
        serviceable: true,
        couriers: [
          {
            courierCompanyId: 1,
            courierName: "Shiprocket Standard (Simulated)",
            rate: 0,
            codAvailable: true,
            estimatedDays: "3-7",
            etd: "",
            isSurface: true,
          },
        ],
        recommendedCourier: {
          courierCompanyId: 1,
          courierName: "Shiprocket Standard (Simulated)",
          rate: 0,
          estimatedDays: "3-7",
        },
        minRate: 0,
        estimatedDays: "3-7",
        codAvailable: true,
        mode: "offline",
        message: "Simulated Shiprocket rates (SHIPROCKET_ENABLED=false)",
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "check courier serviceability");
  }
};

exports.estimateRates = exports.checkServiceability;

exports.createOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const ctx = await resolveOrderContext(orderId, req.user);

    if (ctx.forbidden) {
      return res.status(403).json({ success: false, message: "Forbidden: you do not own this order" });
    }
    if (!ctx.order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const result = await fulfillOrderTarget({
      order: ctx.order,
      subOrder: ctx.subOrder,
      actorUser: req.user,
      bodyOptions: req.body || {},
    });

    if (result.alreadyManifested) {
      return res.status(400).json({
        success: false,
        message: `Order is already manifested with AWB: ${result.shipment.waybillNumber}`,
        data: result.shipment,
      });
    }

    if (result.partialManifest) {
      return res.status(202).json({
        success: true,
        partialManifest: true,
        message: `Order created in Shiprocket (ID: ${result.shipment.shiprocketOrderId}), but AWB assignment is pending: ${result.awbError || "retry AWB assignment"}`,
        data: {
          order: result.order,
          shipment: result.shipment,
          awbError: result.awbError,
          shiprocket: result.shiprocket,
        },
      });
    }

    return res.status(201).json({
      success: true,
      message: shiprocketService.isEnabled()
        ? `Order manifested successfully with Shiprocket (${result.shipment.courierName})`
        : "Order manifested successfully with Shiprocket (simulated mode)",
      data: {
        order: result.order,
        shipment: result.shipment,
        shiprocket: result.shiprocket,
      },
    });
  } catch (error) {
    if (error.status === 400) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return handleShiprocketError(res, error, "create order");
  }
};

exports.assignAwb = async (req, res) => {
  try {
    const { shipmentId } = req.params;
    const shipment = await findShipmentByIdentifier(shipmentId);
    if (!shipment) {
      return res.status(404).json({ success: false, message: "Shipment not found" });
    }

    const hasAccess = await assertShipmentAccess(shipment, req.user);
    if (!hasAccess) {
      return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
    }

    const courierId = req.body?.courierId ? Number(req.body.courierId) : shipment.courierCompanyId || undefined;

    if (shiprocketService.isEnabled()) {
      if (!shipment.shiprocketShipmentId) {
        return res.status(400).json({
          success: false,
          message: "Shipment does not have a Shiprocket shipment_id",
        });
      }
      const awbRes = await shiprocketService.assignAwb({
        shipmentId: shipment.shiprocketShipmentId,
        courierId,
      });
      const awbInfo = extractAwbData(awbRes);
      if (!awbInfo.awbCode || awbInfo.awbAssignStatus === 0) {
        return res.status(502).json({
          success: false,
          message: awbInfo.errorMessage || "Shiprocket AWB assignment failed",
          detail: awbRes,
        });
      }

      shipment.waybillNumber = awbInfo.awbCode;
      shipment.courierCompanyId = awbInfo.courierCompanyId || shipment.courierCompanyId;
      shipment.courierName = awbInfo.courierName || shipment.courierName || "Shiprocket";
      shipment.courier = shipment.courierName;
      shipment.trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(awbInfo.awbCode)}`;
      shipment.status = "AWB Assigned";
      await shipment.save();

      const order = await Order.findById(shipment.order);
      const subOrder = shipment.subOrder ? await SubOrder.findById(shipment.subOrder).catch(() => null) : null;
      if (order) {
        await syncOrderTrackingFromShipment(order, shipment, { subOrder });
      }

      return res.status(200).json({
        success: true,
        message: `AWB assigned successfully (${shipment.waybillNumber})`,
        data: { shipment, order, shiprocket: awbRes },
      });
    }

    shipment.waybillNumber = shipment.waybillNumber || `SR-AWB-${Date.now()}`;
    shipment.trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(shipment.waybillNumber)}`;
    shipment.status = "AWB Assigned";
    await shipment.save();

    const order = await Order.findById(shipment.order);
    const subOrder = shipment.subOrder ? await SubOrder.findById(shipment.subOrder).catch(() => null) : null;
    if (order) {
      await syncOrderTrackingFromShipment(order, shipment, { subOrder });
    }

    return res.status(200).json({
      success: true,
      message: "AWB assigned (simulated mode)",
      data: { shipment, order },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "assign AWB");
  }
};

exports.getPackingSlip = async (req, res) => {
  try {
    const identifier = req.params.waybill || req.params.identifier;
    const shipment = await findShipmentByIdentifier(identifier);
    if (shipment) {
      const hasAccess = await assertShipmentAccess(shipment, req.user);
      if (!hasAccess) {
        return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
      }
    }

    if (shiprocketService.isEnabled()) {
      const srShipmentId = shipment?.shiprocketShipmentId || (/^\d+$/.test(identifier) ? Number(identifier) : null);
      if (!srShipmentId) {
        return res.status(400).json({
          success: false,
          message: "A valid Shiprocket shipment ID or manifested AWB is required to generate a label",
        });
      }

      const result = await shiprocketService.generateLabel([srShipmentId]);
      const labelUrl = result?.label_url || result?.response?.label_url || null;

      if (labelUrl && shipment) {
        shipment.labelUrl = labelUrl;
        await shipment.save().catch(() => {});
      }

      return res.status(200).json({
        success: true,
        data: {
          waybill: shipment?.waybillNumber || identifier,
          shipmentId: srShipmentId,
          labelUrl,
          raw: result,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Standard shipping label (simulated mode)",
      data: {
        waybill: shipment?.waybillNumber || identifier,
        shipmentId: shipment?.shiprocketShipmentId || null,
        labelUrl: shipment?.labelUrl || null,
        status: "generated",
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "generate shipping label");
  }
};

exports.generateInvoice = async (req, res) => {
  try {
    const identifier = req.params.identifier;
    const shipment = await findShipmentByIdentifier(identifier);
    if (shipment) {
      const hasAccess = await assertShipmentAccess(shipment, req.user);
      if (!hasAccess) {
        return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
      }
    }

    if (shiprocketService.isEnabled()) {
      const srOrderId = shipment?.shiprocketOrderId || (/^\d+$/.test(identifier) ? Number(identifier) : null);
      if (!srOrderId) {
        return res.status(400).json({
          success: false,
          message: "A valid Shiprocket order ID or manifested shipment is required to generate an invoice",
        });
      }

      const result = await shiprocketService.generateInvoice([srOrderId]);
      const invoiceUrl = result?.invoice_url || result?.invoice_link || null;

      if (invoiceUrl && shipment) {
        shipment.invoiceUrl = invoiceUrl;
        await shipment.save().catch(() => {});
      }

      return res.status(200).json({
        success: true,
        data: {
          shiprocketOrderId: srOrderId,
          invoiceUrl,
          raw: result,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Invoice link unavailable in offline mode",
      data: {
        shiprocketOrderId: shipment?.shiprocketOrderId || null,
        invoiceUrl: shipment?.invoiceUrl || null,
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "generate shipping invoice");
  }
};

exports.generateManifest = async (req, res) => {
  try {
    const body = req.body || {};
    let shipmentIds = Array.isArray(body.shipmentIds) ? body.shipmentIds.map(Number).filter(Boolean) : [];
    let matchedShipment = null;

    if (body.shipmentId || body.orderId || body.waybill) {
      matchedShipment = await findShipmentByIdentifier(body.shipmentId || body.waybill || body.orderId);
      if (matchedShipment) {
        const hasAccess = await assertShipmentAccess(matchedShipment, req.user);
        if (!hasAccess) {
          return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
        }
        if (shipmentIds.length === 0 && matchedShipment.shiprocketShipmentId) {
          shipmentIds = [matchedShipment.shiprocketShipmentId];
        }
      }
    }

    if (shiprocketService.isEnabled()) {
      if (shipmentIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "At least one manifested Shiprocket shipment ID is required",
        });
      }

      const result = await shiprocketService.generateManifest(shipmentIds);
      let manifestUrl = result?.manifest_url || null;

      if (!manifestUrl && matchedShipment?.shiprocketOrderId) {
        const printRes = await shiprocketService.printManifest([matchedShipment.shiprocketOrderId]).catch(() => null);
        manifestUrl = printRes?.manifest_url || null;
      }

      if (manifestUrl && matchedShipment) {
        matchedShipment.manifestUrl = manifestUrl;
        await matchedShipment.save().catch(() => {});
      }

      return res.status(200).json({
        success: true,
        data: { manifestUrl, raw: result },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Manifest generated (simulated mode)",
      data: { manifestUrl: matchedShipment?.manifestUrl || null },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "generate shipping manifest");
  }
};

exports.createPickupRequest = async (req, res) => {
  try {
    const body = req.body || {};
    let shipment = null;
    let srShipmentIds = Array.isArray(body.shipmentIds)
      ? body.shipmentIds.map(Number).filter(Boolean)
      : body.shiprocketShipmentId
      ? [Number(body.shiprocketShipmentId)]
      : [];

    if (body.shipmentId || body.waybill || body.orderId) {
      shipment = await findShipmentByIdentifier(body.shipmentId || body.waybill || body.orderId);
      if (shipment) {
        const hasAccess = await assertShipmentAccess(shipment, req.user);
        if (!hasAccess) {
          return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
        }
        if (srShipmentIds.length === 0 && shipment.shiprocketShipmentId) {
          srShipmentIds = [shipment.shiprocketShipmentId];
        }
      }
    }

    if (shiprocketService.isEnabled()) {
      if (srShipmentIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "A Shiprocket shipment ID is required to schedule pickup",
        });
      }
      const result = await shiprocketService.generatePickup(srShipmentIds);
      const resp = result?.response || result || {};
      if (shipment) {
        shipment.status = "Pickup Scheduled";
        shipment.pickupScheduledDate = resp.pickup_scheduled_date || shipment.pickupScheduledDate;
        shipment.pickupTokenNumber = resp.pickup_token_number || shipment.pickupTokenNumber;
        await shipment.save().catch(() => {});
      }
      return res.status(200).json({ success: true, data: result, shipment });
    }

    if (shipment) {
      shipment.status = "Pickup Scheduled";
      shipment.pickupScheduledDate = new Date().toISOString().slice(0, 10);
      await shipment.save().catch(() => {});
    }

    return res.status(200).json({
      success: true,
      message: "Pickup scheduled successfully (simulated mode)",
      shipment,
    });
  } catch (error) {
    return handleShiprocketError(res, error, "schedule courier pickup");
  }
};

exports.createReturn = async (req, res) => {
  try {
    const { orderId } = req.params;
    const ctx = await resolveOrderContext(orderId, req.user);

    if (ctx.forbidden) {
      return res.status(403).json({ success: false, message: "Forbidden: you do not own this order" });
    }
    const order = ctx.order;
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const sellerProfile = await resolveSellerLogisticsProfile({
      order,
      subOrder: ctx.subOrder,
      fallbackUser: req.user,
    });

    const pickupWarehouse =
      req.body?.pickupWarehouseName ||
      sellerProfile.pickupLocation ||
      shiprocketService.defaultPickupLocation;

    const reversePayload = shiprocketService.buildReturnOrderPayload(order, {
      ...sellerProfile.warehouseOptions,
      ...(req.body || {}),
      warehousePincode:
        req.body?.warehousePincode ||
        sellerProfile.warehouseOptions?.warehousePincode ||
        shiprocketService.defaultWarehousePincode,
    });

    let srOrderId = null;
    let srShipmentId = null;
    let returnWaybill = null;
    let courierName = "Shiprocket";
    let shiprocketResult = null;
    let pickupScheduledDate = "";

    if (shiprocketService.isEnabled()) {
      shiprocketResult = await shiprocketService.createReturnOrder(reversePayload);
      srOrderId = shiprocketResult?.order_id ? Number(shiprocketResult.order_id) : null;
      srShipmentId = shiprocketResult?.shipment_id ? Number(shiprocketResult.shipment_id) : null;

      if (!srOrderId && !srShipmentId) {
        return res.status(502).json({
          success: false,
          message: shiprocketResult?.message || "Shiprocket rejected reverse return creation",
          detail: shiprocketResult,
        });
      }

      returnWaybill = shiprocketResult?.awb_code ? String(shiprocketResult.awb_code).trim() : null;
      courierName = shiprocketResult?.courier_name || "Shiprocket";

      if (!returnWaybill && srShipmentId && req.body?.assignAwb !== false) {
        const awbRes = await shiprocketService
          .assignAwb({
            shipmentId: srShipmentId,
            courierId: req.body?.courierId,
          })
          .catch(() => null);
        const awbInfo = extractAwbData(awbRes);
        if (awbInfo.awbCode) {
          returnWaybill = awbInfo.awbCode;
          courierName = awbInfo.courierName || courierName;
        }
      }

      if (returnWaybill && srShipmentId && shiprocketService.isAutoPickupEnabled()) {
        const pickRes = await shiprocketService.generatePickup([srShipmentId]).catch(() => null);
        pickupScheduledDate = pickRes?.response?.pickup_scheduled_date || "";
      }
    } else {
      srOrderId = Math.floor(2000000 + Math.random() * 7999999);
      srShipmentId = srOrderId + 1;
      returnWaybill = `REV-SR-${Date.now()}`;
    }

    const returnShipment = new Shipment({
      order: order._id,
      subOrder: ctx.subOrder?._id || null,
      vendor: sellerProfile.sellerId || req.user?._id || order.user?._id || order.user,
      direction: "reverse",
      provider: "shiprocket",
      channelOrderId: reversePayload.order_id,
      shiprocketOrderId: srOrderId,
      shiprocketShipmentId: srShipmentId,
      pickupWarehouseName: pickupWarehouse,
      waybillNumber: returnWaybill,
      courierName,
      courier: courierName,
      paymentMode: "Reverse",
      dimensions: shiprocketService.extractPackageMetrics(order, req.body || {}),
      pickupScheduledDate,
      trackingUrl: returnWaybill ? `https://shiprocket.co/tracking/${encodeURIComponent(returnWaybill)}` : "",
      status: pickupScheduledDate ? "Pickup Scheduled" : returnWaybill ? "AWB Assigned" : "Created",
      isTest: !shiprocketService.isEnabled(),
    });
    await returnShipment.save();

    if (order.returnStatus === "Requested" || !order.returnStatus || order.returnStatus === "Not Requested") {
      order.returnStatus = "Approved";
    }
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status: order.orderStatus,
      note: returnWaybill
        ? `Reverse pickup registered via Shiprocket (AWB: ${returnWaybill})`
        : `Reverse return order created in Shiprocket (Order ID: ${srOrderId})`,
    });
    await order.save();

    return res.status(201).json({
      success: true,
      message: "Return pickup registered via Shiprocket",
      data: {
        order,
        shipment: returnShipment,
        shiprocket: shiprocketResult,
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "create return/reverse pickup");
  }
};

exports.cancelOrder = async (req, res) => {
  try {
    const identifier = req.params.waybill || req.params.identifier;
    const shipment = await findShipmentByIdentifier(identifier);

    if (shipment) {
      const hasAccess = await assertShipmentAccess(shipment, req.user);
      if (!hasAccess) {
        return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
      }
    }

    let awbCancelResult = null;
    let orderCancelResult = null;

    if (shiprocketService.isEnabled()) {
      const awb = shipment?.waybillNumber || (!shipment ? identifier : null);
      if (awb) {
        awbCancelResult = await shiprocketService.cancelShipmentAwbs([awb]).catch((err) => ({
          warning: err.message,
        }));
      }
      const srOrderId =
        shipment?.shiprocketOrderId ||
        (/^\d+$/.test(identifier) && !shipment ? Number(identifier) : null);
      if (srOrderId) {
        orderCancelResult = await shiprocketService.cancelOrders([srOrderId]);
      }
    }

    const cancelledAwb = shipment?.waybillNumber || identifier;

    if (shipment) {
      shipment.status = "Cancelled";
      await shipment.save();

      // Clear stale tracking on Order / SubOrder if this was a forward shipment
      if (shipment.direction !== "reverse" && shipment.order) {
        const otherActive = await Promise.resolve(
          Shipment.findOne({
            order: shipment.order,
            _id: { $ne: shipment._id },
            direction: { $ne: "reverse" },
            status: { $nin: NON_ACTIVE_SHIPMENT_STATUSES },
          })
        ).catch(() => null);

        if (shipment.subOrder) {
          await Promise.resolve(
            SubOrder.findByIdAndUpdate(shipment.subOrder, {
              $set: {
                trackingNumber: "",
                trackingUrl: "",
                shippingPlatform: "",
                shippingPlatformLabel: "",
                trackingAssignedAt: null,
              },
            })
          ).catch(() => {});
        } else if (cancelledAwb) {
          await Promise.resolve(
            SubOrder.updateMany(
              { parentOrder: shipment.order, trackingNumber: cancelledAwb },
              {
                $set: {
                  trackingNumber: "",
                  trackingUrl: "",
                  shippingPlatform: "",
                  shippingPlatformLabel: "",
                  trackingAssignedAt: null,
                },
              }
            )
          ).catch(() => {});
        }

        const order = await Promise.resolve(Order.findById(shipment.order)).catch(() => null);
        if (order) {
          if (!otherActive) {
            order.trackingNumber = "";
            order.trackingUrl = "";
            order.shippingPlatform = "";
            order.shippingPlatformLabel = "";
            order.trackingAssignedAt = null;
          } else if (otherActive.waybillNumber) {
            order.trackingNumber = otherActive.waybillNumber;
            order.trackingUrl =
              otherActive.trackingUrl ||
              `https://shiprocket.co/tracking/${encodeURIComponent(otherActive.waybillNumber)}`;
            order.shippingPlatform = "shiprocket";
            order.shippingPlatformLabel = otherActive.courierName || "Shiprocket";
          }
          if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
          order.statusHistory.push({
            status: order.orderStatus,
            note: `Shiprocket shipment cancelled (AWB: ${cancelledAwb})`,
          });
          await order.save().catch(() => {});
        }
      }
    } else {
      await Shipment.findOneAndUpdate({ waybillNumber: identifier }, { status: "Cancelled" });
    }

    return res.status(200).json({
      success: true,
      message: `Shipment ${cancelledAwb} cancelled successfully`,
      data: {
        waybill: cancelledAwb,
        shipment,
        shiprocket: { awbCancelResult, orderCancelResult },
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "cancel shipment");
  }
};

exports.trackOrder = async (req, res) => {
  try {
    const { waybill } = req.params;
    const shipment = await findShipmentByIdentifier(waybill);

    if (shiprocketService.isEnabled()) {
      const result = await shiprocketService.trackByAwb(waybill);
      const td = result?.tracking_data || {};
      const trackInfo = td.shipment_track?.[0] || {};
      const activities = Array.isArray(td.shipment_track_activities)
        ? td.shipment_track_activities.map((a) => ({
            date: a.date || "",
            activity: a.activity || "",
            location: a.location || "",
            status: a["sr-status-label"] || a.status || "",
          }))
        : [];

      const currentStatus =
        trackInfo.current_status || td.shipment_status_label || shipment?.status || "In Transit";
      const courierName = trackInfo.courier_name || shipment?.courierName || "Shiprocket";
      const etd = td.etd || trackInfo.edd || shipment?.etd || "";
      const trackUrl =
        td.track_url ||
        shipment?.trackingUrl ||
        `https://shiprocket.co/tracking/${encodeURIComponent(waybill)}`;

      if (shipment && activities.length > 0) {
        shipment.scans = activities;
        shipment.etd = etd || shipment.etd;
        shipment.courierName = courierName || shipment.courierName;
        await shipment.save().catch(() => {});
      }

      return res.status(200).json({
        success: true,
        data: {
          waybill,
          currentStatus,
          courierName,
          etd,
          trackUrl,
          scans: activities,
          raw: result,
        },
      });
    }

    const populatedShipment = shipment
      ? await Shipment.findById(shipment._id).populate("order")
      : null;

    return res.status(200).json({
      success: true,
      data: {
        waybill,
        currentStatus: populatedShipment ? populatedShipment.status : "In Transit",
        courierName: populatedShipment?.courierName || "Shiprocket",
        etd: populatedShipment?.etd || "",
        trackUrl:
          populatedShipment?.trackingUrl ||
          `https://shiprocket.co/tracking/${encodeURIComponent(waybill)}`,
        scans: populatedShipment?.scans || [],
        order: populatedShipment ? populatedShipment.order : null,
      },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "track shipment");
  }
};

exports.registerPickupLocation = async (req, res) => {
  try {
    if (shiprocketService.isEnabled()) {
      const result = await shiprocketService.addPickupLocation(req.body || {});
      if (req.user?._id && req.body?.pickup_location && mongoose.connection?.readyState === 1) {
        await User.findByIdAndUpdate(req.user._id, {
          $set: { "sellerProfile.shiprocketPickupLocation": String(req.body.pickup_location).trim() },
        }).catch(() => {});
      }
      return res.status(201).json({ success: true, data: result });
    }

    if (req.user?._id && req.body?.pickup_location && mongoose.connection?.readyState === 1) {
      await User.findByIdAndUpdate(req.user._id, {
        $set: { "sellerProfile.shiprocketPickupLocation": String(req.body.pickup_location).trim() },
      }).catch(() => {});
    }

    return res.status(201).json({
      success: true,
      message: "Pickup location saved (simulated mode — will sync when Shiprocket is enabled)",
      data: { pickup_location: req.body?.pickup_location || shiprocketService.defaultPickupLocation },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "register pickup location");
  }
};

/**
 * Shared transition engine used by both push webhooks and manual/cron status sync.
 */
async function applyShipmentStatusTransition(
  shipment,
  { mappedStatus, statusId = null, rawStatus = "", courierName = "", etd = "", scans = [], timestamp = "" }
) {
  const previousStatus = shipment.status;
  const activeWaybill = shipment.waybillNumber || String(shipment.shiprocketOrderId || shipment._id);

  if (previousStatus === mappedStatus) {
    if (scans.length > 0 && (!Array.isArray(shipment.scans) || shipment.scans.length === 0)) {
      shipment.scans = scans;
      await shipment.save().catch(() => {});
    }
    return { duplicate: true, status: mappedStatus, waybill: activeWaybill };
  }

  shipment.status = mappedStatus;
  if (statusId !== null && !Number.isNaN(Number(statusId))) shipment.rawStatusId = Number(statusId);
  if (rawStatus) shipment.rawStatusText = String(rawStatus);
  if (courierName) {
    shipment.courierName = courierName;
    shipment.courier = courierName;
  }
  if (etd) shipment.etd = String(etd);
  if (scans.length > 0) shipment.scans = scans;
  shipment.lastWebhookEventHash = `${mappedStatus}:${timestamp}`;
  await shipment.save();

  const activeCourier = shipment.courierName || "Shiprocket";

  if (shipment.order) {
    const order = await Order.findById(shipment.order);
    if (order) {
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
      const isReverse =
        shipment.direction === "reverse" ||
        shipment.paymentMode === "Pickup" ||
        shipment.paymentMode === "Reverse";

      if (isReverse) {
        if (mappedStatus === "Picked Up" && order.returnStatus !== "Picked Up") {
          order.returnStatus = "Picked Up";
          order.statusHistory.push({
            status: order.orderStatus,
            note: `Return item picked up via ${activeCourier} (AWB: ${activeWaybill})`,
          });
          await order.save();

          await Notification.create({
            user: order.user,
            title: "Return Item Picked Up",
            message: `Your return item for order ${order.orderNumber} was picked up by ${activeCourier}.`,
            type: "order",
            link: `/dashboard/orders/${order._id}`,
          }).catch(() => {});

          emailCustomerOrderStatusUpdate(order, {
            newStatus: order.orderStatus,
            note: `Return item picked up by ${activeCourier} (AWB: ${activeWaybill})`,
          }).catch((err) => console.error("[EmailService] Return pickup email error:", err.message));
        } else if (
          (mappedStatus === "Delivered" || mappedStatus === "Returned") &&
          order.returnStatus !== "Returned"
        ) {
          order.returnStatus = "Returned";
          order.statusHistory.push({
            status: order.orderStatus,
            note: `Return package received at warehouse (AWB: ${activeWaybill}). Awaiting inspection.`,
          });
          await order.save();

          await Notification.create({
            user: order.user,
            title: "Return Package Received at Warehouse",
            message: `Return package for order ${order.orderNumber} arrived at warehouse and is pending inspection.`,
            type: "order",
            link: `/dashboard/orders/${order._id}`,
          }).catch(() => {});

          emailCustomerOrderStatusUpdate(order, {
            newStatus: order.orderStatus,
            note: `Return package received at warehouse (AWB: ${activeWaybill}). Awaiting inspection.`,
          }).catch((err) => console.error("[EmailService] Return warehouse email error:", err.message));
        }
      } else {
        if (mappedStatus === "Delivered" && !order.isDelivered) {
          order.orderStatus = "delivered";
          order.isDelivered = true;
          order.deliveredAt = new Date();
          if (order.paymentMethod === "cod" && !order.isPaid) {
            order.isPaid = true;
            order.paidAt = new Date();
            order.paymentStatus = "captured";
          }
          order.statusHistory.push({
            status: "delivered",
            note: `Delivered via ${activeCourier} (AWB: ${activeWaybill})`,
          });
          await order.save();

          const deliveredChildren = await SubOrder.find({ parentOrder: order._id });
          for (const child of deliveredChildren) {
            child.orderStatus = "delivered";
            if (child.paymentMethod === "cod") {
              child.paymentStatus = "captured";
            }
            await handleSubOrderDelivery({ subOrder: child });
            await child.save();
          }

          emailCustomerOrderStatusUpdate(order, {
            newStatus: "delivered",
            note: `Delivered via ${activeCourier} (AWB: ${activeWaybill})`,
            trackingNumber: activeWaybill,
          }).catch((err) => console.error("[EmailService] Delivered webhook email error:", err.message));
        } else if (
          ["Picked Up", "In Transit", "Out for Delivery"].includes(mappedStatus) &&
          ["pending", "processing"].includes(order.orderStatus)
        ) {
          order.orderStatus = "shipped";
          order.statusHistory.push({
            status: "shipped",
            note: `Dispatched via ${activeCourier} — ${mappedStatus} (AWB: ${activeWaybill})`,
          });
          await order.save();

          if (order.hasSubOrders && Array.isArray(order.subOrders) && order.subOrders.length > 0) {
            await SubOrder.updateMany(
              { parentOrder: order._id, orderStatus: { $in: ["pending", "processing"] } },
              { $set: { orderStatus: "shipped" } }
            ).catch(() => {});
          }

          emailCustomerOrderStatusUpdate(order, {
            newStatus: "shipped",
            note: `Dispatched and ${mappedStatus.toLowerCase()} via ${activeCourier} (AWB: ${activeWaybill})`,
            trackingNumber: order.trackingNumber || activeWaybill,
          }).catch((err) => console.error("[EmailService] Shipped webhook email error:", err.message));
        }

        if (mappedStatus === "Out for Delivery") {
          await Notification.create({
            user: order.user,
            title: "Out for Delivery Today",
            message: `Your order ${order.orderNumber} is out for delivery via ${activeCourier} (AWB: ${activeWaybill}).`,
            type: "order",
            link: `/dashboard/orders/${order._id}`,
          }).catch(() => {});
        } else if (mappedStatus === "NDR") {
          const ndrReason = scans[0]?.activity || rawStatus || "Delivery attempt unsuccessful";
          order.statusHistory.push({
            status: order.orderStatus,
            note: `NDR reported by ${activeCourier} (AWB: ${activeWaybill}): ${ndrReason}`,
          });
          await order.save();
        } else if (
          mappedStatus === "Cancelled" &&
          !["cancelled", "refunded", "delivered"].includes(order.orderStatus)
        ) {
          const otherActive = await Promise.resolve(
            Shipment.findOne({
              order: order._id,
              _id: { $ne: shipment._id },
              direction: { $ne: "reverse" },
              status: { $nin: NON_ACTIVE_SHIPMENT_STATUSES },
            })
          ).catch(() => null);

          if (shipment.subOrder) {
            await Promise.resolve(
              SubOrder.findByIdAndUpdate(shipment.subOrder, {
                $set: {
                  trackingNumber: "",
                  trackingUrl: "",
                  shippingPlatform: "",
                  shippingPlatformLabel: "",
                  trackingAssignedAt: null,
                },
              })
            ).catch(() => {});
          } else if (activeWaybill) {
            await Promise.resolve(
              SubOrder.updateMany(
                { parentOrder: order._id, trackingNumber: activeWaybill },
                {
                  $set: {
                    trackingNumber: "",
                    trackingUrl: "",
                    shippingPlatform: "",
                    shippingPlatformLabel: "",
                    trackingAssignedAt: null,
                  },
                }
              )
            ).catch(() => {});
          }

          if (!otherActive) {
            order.trackingNumber = "";
            order.trackingUrl = "";
            order.shippingPlatform = "";
            order.shippingPlatformLabel = "";
            order.trackingAssignedAt = null;
          }

          order.statusHistory.push({
            status: order.orderStatus,
            note: `Shiprocket shipment cancelled (AWB: ${activeWaybill}). Ready to re-manifest or cancel order.`,
          });
          await order.save();
        } else if (
          ["RTO Initiated", "RTO"].includes(mappedStatus) &&
          !["cancelled", "refunded", "delivered"].includes(order.orderStatus)
        ) {
          order.statusHistory.push({
            status: order.orderStatus,
            note: `Return-to-Origin (${mappedStatus}) initiated by ${activeCourier} (AWB: ${activeWaybill}). Cancellation & refund will complete once package arrives at warehouse.`,
          });
          await order.save();

          await Notification.create({
            user: order.user,
            title: "Delivery Unsuccessful — Returning to Warehouse",
            message: `Courier ${activeCourier} could not complete delivery for order ${order.orderNumber} and is returning the parcel to our warehouse.`,
            type: "order",
            link: `/dashboard/orders/${order._id}`,
          }).catch(() => {});
        } else if (
          mappedStatus === "RTO Delivered" &&
          !["cancelled", "refunded", "delivered"].includes(order.orderStatus) &&
          !order.cancellationClaimedAt
        ) {
          let rtoOrder = order;
          if (mongoose.connection?.readyState === 1 && typeof Order.findOneAndUpdate === "function") {
            rtoOrder = await Order.findOneAndUpdate(
              {
                _id: order._id,
                cancellationClaimedAt: null,
                orderStatus: { $nin: ["cancelled", "refunded", "delivered"] },
              },
              { $set: { cancellationClaimedAt: new Date() } },
              { new: true }
            );
          } else {
            rtoOrder.cancellationClaimedAt = new Date();
          }

          if (rtoOrder) {
            if (!Array.isArray(rtoOrder.statusHistory)) rtoOrder.statusHistory = [];
            const rtoReason = `Courier RTO Delivered back to warehouse (${activeCourier} AWB: ${activeWaybill})`;

            rtoOrder.trackingNumber = "";
            rtoOrder.trackingUrl = "";
            rtoOrder.shippingPlatform = "";
            rtoOrder.shippingPlatformLabel = "";
            rtoOrder.trackingAssignedAt = null;

            if (
              rtoOrder.paymentMethod === "razorpay" &&
              rtoOrder.isPaid &&
              rtoOrder.payment?.razorpayPaymentId &&
              rtoOrder.paymentStatus !== "refunded"
            ) {
              const { refundPayment } = require("../services/paymentService");
              const refundAmountPaise =
                rtoOrder.payment.amount || Math.round((Number(rtoOrder.totalPrice) || 0) * 100);
              try {
                const refund = await refundPayment({
                  paymentId: rtoOrder.payment.razorpayPaymentId,
                  amountPaise: refundAmountPaise,
                  reason: rtoReason,
                  orderId: rtoOrder._id,
                });
                rtoOrder.orderStatus = "refunded";
                rtoOrder.paymentStatus = "refunded";
                if (!rtoOrder.payment.refunds) rtoOrder.payment.refunds = [];
                rtoOrder.payment.refunds.push({
                  refundId: refund?.id,
                  amount: refundAmountPaise,
                  status: refund?.status || "processed",
                  method: "razorpay",
                });
                rtoOrder.statusHistory.push({
                  status: "refunded",
                  note: `${rtoReason} — Automatic Razorpay refund issued (${refund?.id || "processed"}).`,
                });
              } catch (refundErr) {
                console.error("[Shiprocket RTO] Auto-refund failed:", refundErr.message);
                rtoOrder.orderStatus = "cancelled";
                rtoOrder.paymentStatus = "refund_pending";
                rtoOrder.statusHistory.push({
                  status: "cancelled",
                  note: `${rtoReason} — Automatic Razorpay refund failed (${refundErr.message}); manual refund required.`,
                });
              }
            } else {
              rtoOrder.orderStatus = "cancelled";
              rtoOrder.statusHistory.push({
                status: "cancelled",
                note: `${rtoReason} — Order marked cancelled.`,
              });
            }

            await restoreStockForItems(rtoOrder.items || []);

            if (rtoOrder.couponCode) {
              const { releaseCoupon } = require("../services/checkoutService");
              if (typeof releaseCoupon === "function") {
                await releaseCoupon(rtoOrder.couponCode, rtoOrder.user);
              }
            }

            const rtoChildren = (await SubOrder.find({ parentOrder: rtoOrder._id })) || [];
            for (const child of rtoChildren) {
              child.orderStatus = rtoOrder.orderStatus;
              if (rtoOrder.paymentStatus === "refunded") {
                child.paymentStatus = "refunded";
              }
              child.cancelReason = rtoReason;
              child.trackingNumber = "";
              child.trackingUrl = "";
              child.shippingPlatform = "";
              child.shippingPlatformLabel = "";
              child.trackingAssignedAt = null;
              await handleSubOrderCancellation({ subOrder: child, reason: rtoReason });
              await child.save();
            }

            rtoOrder.cancelReason = rtoReason;
            await rtoOrder.save();

            await Notification.create({
              user: rtoOrder.user,
              title:
                rtoOrder.orderStatus === "refunded"
                  ? "Order Returned to Warehouse & Refunded"
                  : "Order Returned to Warehouse (Cancelled)",
              message:
                rtoOrder.orderStatus === "refunded"
                  ? `Your undelivered order ${rtoOrder.orderNumber} returned to our warehouse and a full refund has been initiated.`
                  : `Your undelivered order ${rtoOrder.orderNumber} returned to our warehouse and has been cancelled.`,
              type: "order",
              link: `/dashboard/orders/${rtoOrder._id}`,
            }).catch(() => {});

            emailCustomerOrderCancelled(rtoOrder, rtoReason).catch((err) =>
              console.error("[EmailService] RTO cancellation email error:", err.message)
            );
          }
        }
      }
    }
  }

  return { duplicate: false, status: mappedStatus, waybill: activeWaybill };
}

exports.syncShipmentStatus = async (req, res) => {
  try {
    const { identifier } = req.params;
    const shipment = await findShipmentByIdentifier(identifier);
    if (!shipment) {
      return res.status(404).json({ success: false, message: "Shipment not found" });
    }

    const hasAccess = await assertShipmentAccess(shipment, req.user);
    if (!hasAccess) {
      return res.status(403).json({ success: false, message: "Forbidden: you do not own this shipment" });
    }

    if (!shipment.waybillNumber) {
      return res.status(400).json({
        success: false,
        message: "Shipment does not have an assigned AWB number yet",
      });
    }

    if (!shiprocketService.isEnabled()) {
      return res.status(200).json({
        success: true,
        message: "Offline mode — returning stored shipment status",
        data: { shipment, status: shipment.status },
      });
    }

    const result = await shiprocketService.trackByAwb(shipment.waybillNumber);
    const td = result?.tracking_data || {};
    const trackInfo = td.shipment_track?.[0] || {};
    const scans = Array.isArray(td.shipment_track_activities)
      ? td.shipment_track_activities.map((a) => ({
          date: a.date || "",
          activity: a.activity || "",
          location: a.location || "",
          status: a["sr-status-label"] || a.status || "",
        }))
      : [];

    const rawStatus = trackInfo.current_status || td.shipment_status_label || "";
    const statusId = td.shipment_status ?? trackInfo.current_status_id ?? null;
    const mappedStatus = normalizeShiprocketStatus(statusId, rawStatus, shipment.status);

    const transition = await applyShipmentStatusTransition(shipment, {
      mappedStatus,
      statusId,
      rawStatus,
      courierName: trackInfo.courier_name || "",
      etd: td.etd || trackInfo.edd || "",
      scans,
      timestamp: trackInfo.updated_time_stamp || new Date().toISOString(),
    });

    return res.status(200).json({
      success: true,
      message: `Synced status from Shiprocket: ${transition.status}`,
      data: { shipment, transition, raw: result },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "sync shipment status");
  }
};

exports.runActiveShipmentsSyncJob = async () => {
  if (!shiprocketService.isEnabled()) {
    return { skipped: true, syncedCount: 0 };
  }

  const activeShipments = await Shipment.find({
    waybillNumber: { $type: "string", $gt: "" },
    status: {
      $in: [
        "AWB Assigned",
        "Pickup Scheduled",
        "Manifested",
        "Picked Up",
        "In Transit",
        "Out for Delivery",
        "NDR",
        "RTO Initiated",
      ],
    },
  }).limit(50);

  let syncedCount = 0;
  for (const shipment of activeShipments) {
    try {
      const result = await shiprocketService.trackByAwb(shipment.waybillNumber);
      const td = result?.tracking_data || {};
      const trackInfo = td.shipment_track?.[0] || {};
      const scans = Array.isArray(td.shipment_track_activities)
        ? td.shipment_track_activities.map((a) => ({
            date: a.date || "",
            activity: a.activity || "",
            location: a.location || "",
            status: a["sr-status-label"] || a.status || "",
          }))
        : [];
      const rawStatus = trackInfo.current_status || td.shipment_status_label || "";
      const statusId = td.shipment_status ?? trackInfo.current_status_id ?? null;
      const mappedStatus = normalizeShiprocketStatus(statusId, rawStatus, shipment.status);

      await applyShipmentStatusTransition(shipment, {
        mappedStatus,
        statusId,
        rawStatus,
        courierName: trackInfo.courier_name || "",
        etd: td.etd || trackInfo.edd || "",
        scans,
        timestamp: new Date().toISOString(),
      });
      syncedCount += 1;
    } catch (err) {
      console.warn(`[Shiprocket Sync] Failed for ${shipment.waybillNumber}:`, err.message);
    }
  }

  return { skipped: false, syncedCount };
};

exports.trackingWebhook = async (req, res) => {
  try {
    const webhookSecret = process.env.SHIPROCKET_WEBHOOK_SECRET;
    if (!webhookSecret && process.env.NODE_ENV === "production") {
      return res.status(503).json({
        success: false,
        message: "Webhook secret is not configured",
      });
    }

    if (webhookSecret) {
      const incomingSecret =
        req.headers["x-api-key"] ||
        req.headers["x-webhook-secret"] ||
        "";
      if (!incomingSecret) {
        return res.status(401).json({ success: false, message: "Unauthorized webhook" });
      }
      const expectedHash = crypto.createHash("sha256").update(String(webhookSecret), "utf8").digest();
      const incomingHash = crypto.createHash("sha256").update(String(incomingSecret), "utf8").digest();
      if (!crypto.timingSafeEqual(expectedHash, incomingHash)) {
        return res.status(401).json({ success: false, message: "Unauthorized webhook" });
      }
    }

    const payload = req.body || {};

    const waybill = String(
      payload.awb || payload.awb_code || payload.waybill || payload.Waybill || ""
    ).trim();
    const srOrderId = payload.sr_order_id || payload.order_id || null;
    const statusId = payload.current_status_id ?? payload.shipment_status_id ?? null;
    const rawStatus =
      payload.current_status ||
      payload.shipment_status ||
      payload.status ||
      "";
    const courierName = payload.courier_name || "";
    const etd = payload.etd || "";
    const scans = Array.isArray(payload.scans)
      ? payload.scans.map((s) => ({
          date: s.date || "",
          activity: s.activity || s["sr-status-label"] || "",
          location: s.location || "",
          status: s.status || s["sr-status-label"] || "",
        }))
      : [];

    if (!waybill && !srOrderId) {
      return res.status(200).json({ success: true, message: "No waybill or order_id in payload, ignored" });
    }

    const lookupOr = [];
    if (waybill) lookupOr.push({ waybillNumber: waybill });
    if (srOrderId && /^\d+$/.test(String(srOrderId))) {
      lookupOr.push({ shiprocketOrderId: Number(srOrderId) });
    }
    if (payload.channel_order_id || (srOrderId && !/^\d+$/.test(String(srOrderId)))) {
      lookupOr.push({ channelOrderId: String(payload.channel_order_id || srOrderId) });
    }

    const shipment = await Shipment.findOne({ $or: lookupOr }).sort("-createdAt");
    if (!shipment) {
      return res.status(200).json({
        success: true,
        message: `Shipment with AWB ${waybill || srOrderId} not found`,
      });
    }

    const mappedStatus = normalizeShiprocketStatus(statusId, rawStatus, shipment.status);
    const transition = await applyShipmentStatusTransition(shipment, {
      mappedStatus,
      statusId,
      rawStatus,
      courierName,
      etd,
      scans,
      timestamp: payload.current_timestamp || "",
    });

    if (transition.duplicate) {
      return res.status(200).json({
        success: true,
        message: `Duplicate status ignored for AWB ${transition.waybill}`,
        data: { waybill: transition.waybill, status: transition.status, duplicate: true },
      });
    }

    return res.status(200).json({
      success: true,
      message: `Webhook processed for AWB ${transition.waybill}`,
      data: { waybill: transition.waybill, status: transition.status },
    });
  } catch (error) {
    console.error("[Shiprocket] Webhook processing error:", error);
    return res.status(500).json({ success: false, message: "Webhook processing failed", error: error.message });
  }
};
