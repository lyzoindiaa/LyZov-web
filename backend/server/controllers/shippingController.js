const crypto = require("crypto");
const mongoose = require("mongoose");
const shiprocketService = require("../services/shiprocketService");
const Shipment = require("../models/Shipment");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const User = require("../models/User");
const Notification = require("../models/Notification");
const { emailCustomerOrderStatusUpdate } = require("../utils/orderCustomerNotifications");
const { handleSubOrderDelivery } = require("../services/settlementService");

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
  const numericId = rawStatusId !== undefined && rawStatusId !== null && rawStatusId !== ""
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

const findShipmentByIdentifier = async (identifier) => {
  const clean = String(identifier || "").trim();
  if (!clean) return null;

  const orConditions = [{ waybillNumber: clean }, { channelOrderId: clean }];
  if (/^\d+$/.test(clean)) {
    const num = Number(clean);
    orConditions.push({ shiprocketShipmentId: num }, { shiprocketOrderId: num });
  }
  if (mongoose.isValidObjectId(clean)) {
    orConditions.push({ _id: clean }, { order: clean });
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

const syncOrderTrackingFromShipment = async (order, shipment, { markAsShipped = false, note } = {}) => {
  if (!order) return;

  if (shipment.waybillNumber) {
    order.trackingNumber = shipment.waybillNumber;
    order.trackingUrl =
      shipment.trackingUrl ||
      `https://shiprocket.co/tracking/${encodeURIComponent(shipment.waybillNumber)}`;
    order.trackingAssignedAt = order.trackingAssignedAt || new Date();
  }
  order.shippingPlatform = "shiprocket";
  order.shippingPlatformLabel = shipment.courierName || "Shiprocket";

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
        ? `Manifested via Shiprocket (${order.shippingPlatformLabel}). AWB: ${shipment.waybillNumber}`
        : `Order created in Shiprocket (Order ID: ${shipment.shiprocketOrderId}). Pending AWB assignment.`),
  });

  await order.save();

  if (order.hasSubOrders && Array.isArray(order.subOrders) && order.subOrders.length === 1) {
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

    if (shiprocketService.isEnabled()) {
      const result = await shiprocketService.checkPincodeServiceability(pincode, {
        weightKg: req.query.weight ? Number(req.query.weight) : undefined,
        pickupPostcode: req.query.pickupPostcode,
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
    let pickupPostcode = body.pickupPostcode || shiprocketService.defaultWarehousePincode;
    let weightKg = body.weightKg || body.weight || shiprocketService.defaultWeightKg;
    let lengthCm = body.lengthCm || body.length;
    let breadthCm = body.breadthCm || body.breadth;
    let heightCm = body.heightCm || body.height;
    let cod = body.cod !== undefined ? Number(Boolean(body.cod)) : body.paymentMethod === "cod" ? 1 : 0;
    let declaredValue = body.declaredValue || 500;

    if (body.orderId && mongoose.isValidObjectId(body.orderId)) {
      const order = await Order.findById(body.orderId).populate("items.product", "weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight");
      if (order) {
        deliveryPostcode = deliveryPostcode || order.shippingAddress?.postalCode;
        cod = body.cod !== undefined ? Number(Boolean(body.cod)) : order.paymentMethod === "cod" ? 1 : 0;
        declaredValue = Number(order.totalPrice) || declaredValue;
        const metrics = shiprocketService.extractPackageMetrics(order, body);
        weightKg = metrics.weightKg;
        lengthCm = metrics.lengthCm;
        breadthCm = metrics.breadthCm;
        heightCm = metrics.heightCm;
      }
    }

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
    const order = await Order.findById(orderId)
      .populate("user", "name email phone")
      .populate(
        "items.product",
        "title sku lyId hsnNumber weight packagingSizeLength packagingSizeWidth packagingSizeHeight productSizeLength productSizeWidth productSizeHeight"
      );

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (["cancelled", "refunded"].includes(order.orderStatus)) {
      return res.status(400).json({ success: false, message: "Cannot ship a cancelled or refunded order" });
    }

    const existingShipment = await Shipment.findOne({
      order: orderId,
      direction: { $ne: "reverse" },
      status: { $nin: ["Cancelled", "Returned", "RTO", "RTO Initiated", "RTO Delivered"] },
    });

    if (existingShipment?.waybillNumber) {
      return res.status(400).json({
        success: false,
        message: `Order is already manifested with AWB: ${existingShipment.waybillNumber}`,
        data: existingShipment,
      });
    }

    let sellerPickupLocation = "";
    if (req.user?._id && mongoose.connection?.readyState === 1) {
      const sellerDoc = await User.findById(req.user._id).select("sellerProfile.shiprocketPickupLocation").lean();
      sellerPickupLocation = sellerDoc?.sellerProfile?.shiprocketPickupLocation || "";
    }

    const pickupWarehouse =
      req.body?.pickupWarehouseName ||
      req.body?.pickup_location ||
      sellerPickupLocation ||
      shiprocketService.defaultPickupLocation;

    const paymentMode = order.paymentMethod === "cod" ? "COD" : "Prepaid";
    const metrics = shiprocketService.extractPackageMetrics(order, req.body || {});
    const requestedCourierId = req.body?.courierId ? Number(req.body.courierId) : null;
    const schedulePickup = req.body?.schedulePickup === true || shiprocketService.isAutoPickupEnabled();
    const markAsShipped = Boolean(req.body?.markAsShipped);

    if (shiprocketService.isEnabled()) {
      let shipment = existingShipment;
      let createRes = null;

      // Step 1: Create Adhoc Order in Shiprocket (unless resuming a Created shipment without AWB)
      if (!shipment || !shipment.shiprocketShipmentId) {
        const payload = shiprocketService.buildForwardOrderPayload(order, {
          ...(req.body || {}),
          pickupLocation: pickupWarehouse,
          paymentMode,
        });

        createRes = await shiprocketService.createAdhocOrder(payload);
        const srOrderId = createRes?.order_id ? Number(createRes.order_id) : null;
        const srShipmentId = createRes?.shipment_id ? Number(createRes.shipment_id) : null;

        if (!srOrderId && !srShipmentId) {
          return res.status(502).json({
            success: false,
            message: createRes?.message || "Shiprocket rejected order creation",
            detail: createRes,
          });
        }

        const initialAwb = createRes?.awb_code ? String(createRes.awb_code).trim() : null;
        shipment = new Shipment({
          order: order._id,
          vendor: req.user?._id || order.user?._id || order.user,
          direction: "forward",
          provider: "shiprocket",
          channelOrderId: payload.order_id,
          shiprocketOrderId: srOrderId,
          shiprocketShipmentId: srShipmentId,
          waybillNumber: initialAwb,
          courierCompanyId: createRes?.courier_company_id ? Number(createRes.courier_company_id) : requestedCourierId,
          courierName: createRes?.courier_name || "Shiprocket",
          courier: createRes?.courier_name || "shiprocket",
          pickupWarehouseName: pickupWarehouse,
          paymentMode,
          dimensions: metrics,
          status: initialAwb ? "AWB Assigned" : "Created",
          isTest: false,
        });
        await shipment.save();
      }

      // Step 2: Assign AWB if not already returned at creation
      let awbError = null;
      let awbRes = null;
      if (!shipment.waybillNumber && shipment.shiprocketShipmentId && req.body?.assignAwb !== false) {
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

      // Step 3: Optional pickup scheduling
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

      await syncOrderTrackingFromShipment(order, shipment, { markAsShipped });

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

      if (!shipment.waybillNumber) {
        return res.status(202).json({
          success: true,
          partialManifest: true,
          message: `Order created in Shiprocket (ID: ${shipment.shiprocketOrderId}), but AWB assignment is pending: ${awbError || "retry AWB assignment"}`,
          data: {
            order,
            shipment,
            awbError,
            shiprocket: { create: createRes, awb: awbRes },
          },
        });
      }

      return res.status(201).json({
        success: true,
        message: `Order manifested successfully with Shiprocket (${shipment.courierName})`,
        data: {
          order,
          shipment,
          shiprocket: { create: createRes, awb: awbRes, pickup: pickupRes },
        },
      });
    }

    // Offline / Simulated Mode (SHIPROCKET_ENABLED=false)
    const simOrderId = Math.floor(1000000 + Math.random() * 8999999);
    const simShipmentId = simOrderId + 1;
    const waybill = req.body?.waybill || `SR-AWB-${Date.now()}`;
    const courierName = req.body?.courierName || "Shiprocket Standard (Test)";
    const trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(waybill)}`;

    const newShipment = new Shipment({
      order: order._id,
      vendor: req.user?._id || order.user?._id || order.user,
      direction: "forward",
      provider: "shiprocket",
      channelOrderId: String(order.orderNumber || order._id),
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
      isTest: true,
    });
    await newShipment.save();

    await syncOrderTrackingFromShipment(order, newShipment, { markAsShipped });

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

    return res.status(201).json({
      success: true,
      message: "Order manifested successfully with Shiprocket (simulated mode)",
      data: {
        order,
        shipment: newShipment,
        shiprocket: null,
      },
    });
  } catch (error) {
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
      if (order) {
        await syncOrderTrackingFromShipment(order, shipment);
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
    if (order) {
      await syncOrderTrackingFromShipment(order, shipment);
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

    if (shipmentIds.length === 0 && (body.shipmentId || body.orderId || body.waybill)) {
      matchedShipment = await findShipmentByIdentifier(body.shipmentId || body.waybill || body.orderId);
      if (matchedShipment?.shiprocketShipmentId) {
        shipmentIds = [matchedShipment.shiprocketShipmentId];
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
      if (srShipmentIds.length === 0 && shipment?.shiprocketShipmentId) {
        srShipmentIds = [shipment.shiprocketShipmentId];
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
    const order = await Order.findById(orderId)
      .populate("user", "name email phone")
      .populate(
        "items.product",
        "title sku lyId hsnNumber weight packagingSizeLength packagingSizeWidth packagingSizeHeight"
      );

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const pickupWarehouse =
      req.body?.pickupWarehouseName ||
      shiprocketService.defaultPickupLocation;
    const warehousePincode =
      req.body?.warehousePincode ||
      shiprocketService.defaultWarehousePincode;

    const reversePayload = shiprocketService.buildReturnOrderPayload(order, {
      ...(req.body || {}),
      warehousePincode,
    });

    let srOrderId = null;
    let srShipmentId = null;
    let returnWaybill = null;
    let courierName = "Shiprocket";
    let shiprocketResult = null;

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

      if (!returnWaybill && srShipmentId && req.body?.assignAwb) {
        const awbRes = await shiprocketService.assignAwb({
          shipmentId: srShipmentId,
          courierId: req.body?.courierId,
        }).catch(() => null);
        const awbInfo = extractAwbData(awbRes);
        if (awbInfo.awbCode) {
          returnWaybill = awbInfo.awbCode;
          courierName = awbInfo.courierName || courierName;
        }
      }
    } else {
      srOrderId = Math.floor(2000000 + Math.random() * 7999999);
      srShipmentId = srOrderId + 1;
      returnWaybill = `REV-SR-${Date.now()}`;
    }

    const returnShipment = new Shipment({
      order: order._id,
      vendor: req.user?._id || order.user?._id || order.user,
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
      trackingUrl: returnWaybill ? `https://shiprocket.co/tracking/${encodeURIComponent(returnWaybill)}` : "",
      status: returnWaybill ? "AWB Assigned" : "Created",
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

    let awbCancelResult = null;
    let orderCancelResult = null;

    if (shiprocketService.isEnabled()) {
      const awb = shipment?.waybillNumber || (!shipment ? identifier : null);
      if (awb) {
        awbCancelResult = await shiprocketService.cancelShipmentAwbs([awb]).catch((err) => ({
          warning: err.message,
        }));
      }
      const srOrderId = shipment?.shiprocketOrderId || (/^\d+$/.test(identifier) && !shipment ? Number(identifier) : null);
      if (srOrderId) {
        orderCancelResult = await shiprocketService.cancelOrders([srOrderId]);
      }
    }

    if (shipment) {
      shipment.status = "Cancelled";
      await shipment.save();
    } else {
      await Shipment.findOneAndUpdate({ waybillNumber: identifier }, { status: "Cancelled" });
    }

    return res.status(200).json({
      success: true,
      message: `Shipment ${shipment?.waybillNumber || identifier} cancelled successfully`,
      data: {
        waybill: shipment?.waybillNumber || identifier,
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

    return res.status(201).json({
      success: true,
      message: "Pickup location registered (simulated mode)",
      data: { pickup_location: req.body?.pickup_location || shiprocketService.defaultPickupLocation },
    });
  } catch (error) {
    return handleShiprocketError(res, error, "register pickup location");
  }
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
        req.query?.secret ||
        "";
      const expectedBuf = Buffer.from(String(webhookSecret), "utf8");
      const incomingBuf = Buffer.from(String(incomingSecret), "utf8");
      if (
        !incomingSecret ||
        expectedBuf.length !== incomingBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, incomingBuf)
      ) {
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

    const previousStatus = shipment.status;
    const mappedStatus = normalizeShiprocketStatus(statusId, rawStatus, previousStatus);

    if (previousStatus === mappedStatus) {
      return res.status(200).json({
        success: true,
        message: `Duplicate status ignored for AWB ${waybill || shipment.waybillNumber}`,
        data: { waybill: waybill || shipment.waybillNumber, status: mappedStatus, duplicate: true },
      });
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
    shipment.lastWebhookEventHash = `${mappedStatus}:${payload.current_timestamp || ""}`;
    await shipment.save();

    const activeWaybill = waybill || shipment.waybillNumber || String(srOrderId);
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
          // Forward logistics lifecycle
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
            ["RTO Initiated", "RTO Delivered", "RTO"].includes(mappedStatus) &&
            !["cancelled", "refunded", "delivered"].includes(order.orderStatus)
          ) {
            order.statusHistory.push({
              status: order.orderStatus,
              note: `Shipment marked ${mappedStatus} by ${activeCourier} (AWB: ${activeWaybill})`,
            });
            await order.save();
          }
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: `Webhook processed for AWB ${activeWaybill}`,
      data: { waybill: activeWaybill, status: mappedStatus },
    });
  } catch (error) {
    console.error("[Shiprocket] Webhook processing error:", error);
    return res.status(500).json({ success: false, message: "Webhook processing failed", error: error.message });
  }
};
