const mongoose = require("mongoose");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const Shipment = require("../models/Shipment");
const Product = require("../models/Product");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/apiResponse");

const VALID_REPORT_TYPES = ["sales", "cancellations", "shipping", "inventory"];
const LOW_STOCK_THRESHOLD = 5;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Formats a Date into readable IST (Asia/Kolkata) timestamp for tables and CSV exports.
 */
function formatIstDateTime(dateInput) {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

/**
 * Resolves preset / custom date range into UTC Date bounds anchored to IST (+05:30).
 */
function resolveDateRange({ preset = "30d", from = "", to = "" } = {}) {
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const nowIst = new Date(now.getTime() + istOffsetMs);

  const startOfIstDay = (y, m, d) => new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - istOffsetMs);
  const endOfIstDay = (y, m, d) => new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - istOffsetMs);

  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth();
  const d = nowIst.getUTCDate();

  if (preset === "all") {
    return { startDate: null, endDate: null, label: "All Time" };
  }

  if (preset === "custom" && (from || to)) {
    let startDate = null;
    let endDate = null;
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      const [fy, fm, fd] = from.split("-").map(Number);
      startDate = startOfIstDay(fy, fm - 1, fd);
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      const [ty, tm, td] = to.split("-").map(Number);
      endDate = endOfIstDay(ty, tm - 1, td);
    }
    return { startDate, endDate, label: `${from || "Start"} to ${to || "Today"}` };
  }

  if (preset === "today") {
    return { startDate: startOfIstDay(y, m, d), endDate: endOfIstDay(y, m, d), label: "Today" };
  }
  if (preset === "7d") {
    return { startDate: startOfIstDay(y, m, d - 6), endDate: endOfIstDay(y, m, d), label: "Last 7 Days" };
  }
  if (preset === "this_month") {
    return { startDate: startOfIstDay(y, m, 1), endDate: endOfIstDay(y, m, d), label: "This Month" };
  }
  if (preset === "last_month") {
    const firstOfLastMonth = new Date(Date.UTC(y, m - 1, 1));
    const lastDayOfLastMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      startDate: startOfIstDay(firstOfLastMonth.getUTCFullYear(), firstOfLastMonth.getUTCMonth(), 1),
      endDate: endOfIstDay(firstOfLastMonth.getUTCFullYear(), firstOfLastMonth.getUTCMonth(), lastDayOfLastMonth),
      label: "Last Month",
    };
  }

  // Default: Last 30 Days
  return { startDate: startOfIstDay(y, m, d - 29), endDate: endOfIstDay(y, m, d), label: "Last 30 Days" };
}

/**
 * Escapes a single CSV cell per RFC-4180 and neutralizes Excel formula injection.
 */
function escapeCsvCell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function buildCsv(columns, rows) {
  const headerLine = columns.map((c) => escapeCsvCell(c.label)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((c) => escapeCsvCell(row[c.key])).join(",")
  );
  return "\uFEFF" + [headerLine, ...dataLines].join("\r\n");
}

function buildCreatedAtFilter(startDate, endDate) {
  if (!startDate && !endDate) return null;
  const f = {};
  if (startDate) f.$gte = startDate;
  if (endDate) f.$lte = endDate;
  return f;
}

/**
 * Loads orders (or seller-scoped SubOrders hydrated with parent payment/return metadata).
 */
async function loadScopedOrders({ reqUser, startDate, endDate, paymentMethod, orderStatus }) {
  const isSeller = reqUser.role === "seller";
  const createdAt = buildCreatedAtFilter(startDate, endDate);

  const filter = {};
  if (createdAt) filter.createdAt = createdAt;
  if (paymentMethod && paymentMethod !== "all") filter.paymentMethod = paymentMethod;
  if (orderStatus && orderStatus !== "all") filter.orderStatus = orderStatus;

  if (isSeller) {
    filter.seller = reqUser._id;
    const subOrders = await SubOrder.find(filter)
      .populate("customer", "name email phone")
      .sort({ createdAt: -1 })
      .lean();

    const parentIds = subOrders.map((s) => s.parentOrder).filter(Boolean);
    let parentMap = new Map();
    if (parentIds.length > 0 && mongoose.connection?.readyState === 1) {
      const parents = await Order.find({ _id: { $in: parentIds } })
        .select(
          "orderNumber couponCode payment paymentStatus paymentMethod returnStatus returnReason returnRejectionReason returnPayoutDetails isExchange cancelReason"
        )
        .lean();
      parentMap = new Map(parents.map((p) => [String(p._id), p]));
    }

    return subOrders.map((so) => {
      const parent = parentMap.get(String(so.parentOrder)) || {};
      return {
        _id: so._id,
        parentOrder: so.parentOrder,
        orderNumber: so.subOrderNumber || parent.orderNumber || String(so._id),
        createdAt: so.createdAt,
        user: so.customer || {},
        shippingAddress: so.shippingAddress || {},
        items: so.items || [],
        paymentMethod: so.paymentMethod || parent.paymentMethod || "cod",
        paymentStatus: parent.paymentStatus || so.paymentStatus || "cod_pending",
        payment: parent.payment || {},
        couponCode: parent.couponCode || "",
        itemsPrice: Number(so.itemsPrice) || 0,
        discountAmount: Number(so.discountAmount) || 0,
        taxPrice: Number(so.taxPrice) || 0,
        shippingPrice: Number(so.shippingPrice) || 0,
        totalPrice: Number(so.totalPrice) || 0,
        orderStatus: so.orderStatus || "pending",
        cancelReason: parent.cancelReason || so.cancelReason || "",
        returnStatus: parent.returnStatus || so.returnStatus || "Not Requested",
        returnReason: parent.returnReason || so.returnReason || "",
        returnPayoutDetails: parent.returnPayoutDetails || null,
        isExchange: Boolean(parent.isExchange || so.isExchange),
      };
    });
  }

  const orders = await Order.find(filter)
    .populate("user", "name email phone")
    .sort({ createdAt: -1 })
    .lean();

  return orders.map((o) => ({
    ...o,
    user: o.user || {},
    shippingAddress: o.shippingAddress || {},
    items: o.items || [],
    payment: o.payment || {},
  }));
}

// ── Tab 1: Sales & GST Report ───────────────────────────────────────────
const SALES_COLUMNS = [
  { key: "orderNumber", label: "Order Number" },
  { key: "orderDate", label: "Order Date (IST)" },
  { key: "customerName", label: "Customer Name" },
  { key: "customerContact", label: "Customer Email / Phone" },
  { key: "location", label: "City & State" },
  { key: "itemsCount", label: "Items Count" },
  { key: "paymentMethod", label: "Payment Method" },
  { key: "paymentStatus", label: "Payment Status" },
  { key: "razorpayPaymentId", label: "Razorpay Payment ID" },
  { key: "couponCode", label: "Coupon Code" },
  { key: "itemsPrice", label: "Items Subtotal (INR)" },
  { key: "discountAmount", label: "Discount (INR)" },
  { key: "taxPrice", label: "GST / Tax (INR)" },
  { key: "shippingPrice", label: "Shipping (INR)" },
  { key: "totalPrice", label: "Net Total (INR)" },
  { key: "orderStatus", label: "Order Status" },
];

async function buildSalesReport(params) {
  const orders = await loadScopedOrders(params);

  let grossSales = 0;
  let totalDiscounts = 0;
  let totalTax = 0;
  let totalShipping = 0;
  let netRevenue = 0;
  let activeOrders = 0;
  let razorpayRevenue = 0;
  let razorpayCount = 0;
  let codRevenue = 0;
  let codCount = 0;

  const rows = orders.map((o) => {
    const isTerminalExcluded = ["cancelled", "refunded"].includes(o.orderStatus);
    const itemsPrice = round2(o.itemsPrice);
    const discountAmount = round2(o.discountAmount);
    const taxPrice = round2(o.taxPrice);
    const shippingPrice = round2(o.shippingPrice);
    const totalPrice = round2(o.totalPrice);

    if (!isTerminalExcluded) {
      grossSales += itemsPrice;
      totalDiscounts += discountAmount;
      totalTax += taxPrice;
      totalShipping += shippingPrice;
      netRevenue += totalPrice;
      activeOrders += 1;

      if (o.paymentMethod === "razorpay") {
        razorpayRevenue += totalPrice;
        razorpayCount += 1;
      } else {
        codRevenue += totalPrice;
        codCount += 1;
      }
    }

    const itemsCount = (o.items || []).reduce((sum, it) => sum + (Number(it.quantity) || 1), 0);
    const customerName = o.shippingAddress?.fullName || o.user?.name || "Customer";
    const contactParts = [o.user?.email, o.shippingAddress?.phone || o.user?.phone].filter(Boolean);
    const locationParts = [o.shippingAddress?.city, o.shippingAddress?.state].filter(Boolean);

    return {
      orderId: String(o._id),
      orderNumber: o.orderNumber,
      orderDate: formatIstDateTime(o.createdAt),
      customerName,
      customerContact: contactParts.join(" / "),
      location: locationParts.join(", "),
      itemsCount,
      paymentMethod: o.paymentMethod === "razorpay" ? "Razorpay" : o.paymentMethod === "cod" ? "COD" : o.paymentMethod,
      paymentStatus: o.paymentStatus || "pending",
      razorpayPaymentId: o.payment?.razorpayPaymentId || "",
      couponCode: o.couponCode || "",
      itemsPrice,
      discountAmount,
      taxPrice,
      shippingPrice,
      totalPrice,
      orderStatus: o.orderStatus,
    };
  });

  return {
    columns: SALES_COLUMNS,
    summary: {
      grossSales: round2(grossSales),
      totalDiscounts: round2(totalDiscounts),
      totalTax: round2(totalTax),
      totalShipping: round2(totalShipping),
      netRevenue: round2(netRevenue),
      totalOrders: orders.length,
      activeOrders,
      aov: activeOrders > 0 ? round2(netRevenue / activeOrders) : 0,
      razorpayRevenue: round2(razorpayRevenue),
      razorpayCount,
      codRevenue: round2(codRevenue),
      codCount,
    },
    rows,
  };
}

// ── Tab 2: Cancellations, Returns, RTO & Refunds Report ─────────────────
const CANCELLATION_COLUMNS = [
  { key: "orderNumber", label: "Order Number" },
  { key: "orderDate", label: "Order Date (IST)" },
  { key: "customerName", label: "Customer Name" },
  { key: "paymentMethod", label: "Payment Method" },
  { key: "eventType", label: "Event Type" },
  { key: "orderStatus", label: "Order Status" },
  { key: "returnStatus", label: "Return Status" },
  { key: "reason", label: "Cancel / Return Reason" },
  { key: "refundMethod", label: "Refund Method" },
  { key: "refundReference", label: "Refund Reference (ID / UTR)" },
  { key: "refundAmount", label: "Refund Amount (INR)" },
  { key: "codRefundDestination", label: "COD Refund Destination (UPI / Bank)" },
];

async function buildCancellationsReport(params) {
  const allOrders = await loadScopedOrders(params);
  // Compute RTO rate against all orders in the period (ignoring orderStatus filter so
  // filtering by e.g. "cancelled" doesn't artificially inflate rtoRatePercent).
  const totalOrdersInPeriod =
    params.orderStatus && params.orderStatus !== "all"
      ? (await loadScopedOrders({ ...params, orderStatus: "" })).length
      : allOrders.length;

  let preShipCancelledCount = 0;
  let preShipCancelledValue = 0;
  let rtoCount = 0;
  let rtoValue = 0;
  let totalRefunded = 0;
  let razorpayRefunded = 0;
  let codRefunded = 0;
  let pendingRefundsCount = 0;
  const returnBreakdown = {
    Requested: 0,
    Approved: 0,
    "Picked Up": 0,
    Returned: 0,
    Rejected: 0,
    Refunded: 0,
    Exchanged: 0,
  };

  const relevant = allOrders.filter(
    (o) =>
      ["cancelled", "refunded"].includes(o.orderStatus) ||
      (o.returnStatus && o.returnStatus !== "Not Requested") ||
      ["refunded", "partially_refunded", "refund_pending"].includes(o.paymentStatus)
  );

  const rows = relevant.map((o) => {
    const isRto = /rto/i.test(o.cancelReason || "");
    const hasReturn = o.returnStatus && o.returnStatus !== "Not Requested";
    if (hasReturn && returnBreakdown[o.returnStatus] !== undefined) {
      returnBreakdown[o.returnStatus] += 1;
    }

    let eventType = "Pre-Ship Cancel";
    if (o.isExchange && hasReturn) eventType = "Exchange";
    else if (hasReturn) eventType = "Return Refund";
    else if (isRto) eventType = "RTO";

    if (eventType === "Pre-Ship Cancel") {
      preShipCancelledCount += 1;
      preShipCancelledValue += Number(o.totalPrice) || 0;
    } else if (eventType === "RTO") {
      rtoCount += 1;
      rtoValue += Number(o.totalPrice) || 0;
    }

    if (o.paymentStatus === "refund_pending") {
      pendingRefundsCount += 1;
    }

    const refunds = Array.isArray(o.payment?.refunds) ? o.payment.refunds : [];
    const latestRefund = refunds.length > 0 ? refunds[refunds.length - 1] : null;
    const refundAmount =
      latestRefund?.amount
        ? round2(latestRefund.amount / 100)
        : o.paymentStatus === "refunded" || o.orderStatus === "refunded"
        ? round2(o.totalPrice)
        : 0;

    let refundMethod = "N/A";
    if (latestRefund?.method === "manual_cod" || (refundAmount > 0 && o.paymentMethod === "cod")) {
      refundMethod = "COD UTR";
      codRefunded += refundAmount;
      totalRefunded += refundAmount;
    } else if (refundAmount > 0) {
      refundMethod = "Razorpay";
      razorpayRefunded += refundAmount;
      totalRefunded += refundAmount;
    }

    const pd = o.returnPayoutDetails || {};
    let codRefundDestination = "";
    if (pd.upiId) {
      codRefundDestination = `UPI: ${pd.upiId}`;
    } else if (pd.accountNumber) {
      codRefundDestination = `${pd.accountHolderName || ""} A/C ${pd.accountNumber} (${pd.ifscCode || ""})`.trim();
    }

    return {
      orderId: String(o._id),
      orderNumber: o.orderNumber,
      orderDate: formatIstDateTime(o.createdAt),
      customerName: o.shippingAddress?.fullName || o.user?.name || "Customer",
      paymentMethod: o.paymentMethod === "razorpay" ? "Razorpay" : "COD",
      eventType,
      orderStatus: o.orderStatus,
      returnStatus: o.returnStatus || "Not Requested",
      reason: o.returnReason || o.cancelReason || "",
      refundMethod,
      refundReference: latestRefund?.refundId || latestRefund?.reference || "",
      refundAmount,
      codRefundDestination,
    };
  });

  return {
    columns: CANCELLATION_COLUMNS,
    summary: {
      totalEvents: rows.length,
      preShipCancelledCount,
      preShipCancelledValue: round2(preShipCancelledValue),
      rtoCount,
      rtoValue: round2(rtoValue),
      rtoRatePercent: totalOrdersInPeriod > 0 ? round2((rtoCount / totalOrdersInPeriod) * 100) : 0,
      returnBreakdown,
      totalRefunded: round2(totalRefunded),
      razorpayRefunded: round2(razorpayRefunded),
      codRefunded: round2(codRefunded),
      pendingRefundsCount,
    },
    rows,
  };
}

// ── Tab 3: Shiprocket Logistics & Courier Report ────────────────────────
const SHIPPING_COLUMNS = [
  { key: "orderNumber", label: "Order Number" },
  { key: "direction", label: "Direction" },
  { key: "courierName", label: "Courier Name" },
  { key: "waybillNumber", label: "AWB / Waybill" },
  { key: "shiprocketOrderId", label: "Shiprocket Order ID" },
  { key: "paymentMode", label: "Payment Mode" },
  { key: "weightKg", label: "Weight (kg)" },
  { key: "pickupWarehouseName", label: "Pickup Warehouse" },
  { key: "status", label: "Shipment Status" },
  { key: "pickupScheduledDate", label: "Pickup Date" },
  { key: "etd", label: "ETD" },
  { key: "createdAt", label: "Created Date (IST)" },
];

async function buildShippingReport({ reqUser, startDate, endDate, paymentMethod }) {
  const filter = {};
  const createdAt = buildCreatedAtFilter(startDate, endDate);
  if (createdAt) filter.createdAt = createdAt;
  if (reqUser.role === "seller") filter.vendor = reqUser._id;
  if (paymentMethod === "cod") filter.paymentMode = "COD";
  else if (paymentMethod === "razorpay") filter.paymentMode = "Prepaid";

  const shipments = await Shipment.find(filter)
    .populate("order", "orderNumber")
    .sort({ createdAt: -1 })
    .lean();

  let forwardCount = 0;
  let reverseCount = 0;
  let deliveredCount = 0;
  let inTransitCount = 0;
  let ndrCount = 0;
  let rtoCount = 0;
  let pendingAwbCount = 0;

  const courierStatsMap = new Map();

  const rows = shipments.map((sh) => {
    const isReverse = sh.direction === "reverse";
    if (isReverse) reverseCount += 1;
    else forwardCount += 1;

    const st = sh.status || "Created";
    if (!sh.waybillNumber && st === "Created") pendingAwbCount += 1;
    if (st === "Delivered" || st === "Returned") deliveredCount += 1;
    else if (["Picked Up", "In Transit", "Out for Delivery"].includes(st)) inTransitCount += 1;
    else if (st === "NDR") ndrCount += 1;
    else if (["RTO", "RTO Initiated", "RTO Delivered"].includes(st)) rtoCount += 1;

    const cName = sh.courierName || sh.courier || "Unassigned";
    if (!courierStatsMap.has(cName)) {
      courierStatsMap.set(cName, { courierName: cName, total: 0, delivered: 0, inTransit: 0, rto: 0 });
    }
    const cEntry = courierStatsMap.get(cName);
    cEntry.total += 1;
    if (st === "Delivered" || st === "Returned") cEntry.delivered += 1;
    else if (["Picked Up", "In Transit", "Out for Delivery"].includes(st)) cEntry.inTransit += 1;
    else if (["RTO", "RTO Initiated", "RTO Delivered"].includes(st)) cEntry.rto += 1;

    return {
      shipmentId: String(sh._id),
      orderId: sh.order?._id ? String(sh.order._id) : "",
      orderNumber: sh.order?.orderNumber || sh.channelOrderId || "",
      direction: isReverse ? "Reverse" : "Forward",
      courierName: cName,
      waybillNumber: sh.waybillNumber || "Pending",
      shiprocketOrderId: sh.shiprocketOrderId || "",
      paymentMode: sh.paymentMode || "Prepaid",
      weightKg: sh.dimensions?.weightKg ?? 0.5,
      pickupWarehouseName: sh.pickupWarehouseName || "Primary",
      status: st,
      pickupScheduledDate: sh.pickupScheduledDate || "",
      etd: sh.etd || "",
      createdAt: formatIstDateTime(sh.createdAt),
    };
  });

  const courierBreakdown = Array.from(courierStatsMap.values())
    .map((c) => ({
      ...c,
      successRate: c.total > 0 ? round2((c.delivered / c.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const nonCancelledTotal = shipments.filter((s) => s.status !== "Cancelled").length;

  return {
    columns: SHIPPING_COLUMNS,
    summary: {
      totalShipments: shipments.length,
      forwardCount,
      reverseCount,
      deliveredCount,
      deliverySuccessRate: nonCancelledTotal > 0 ? round2((deliveredCount / nonCancelledTotal) * 100) : 0,
      inTransitCount,
      ndrCount,
      rtoCount,
      pendingAwbCount,
    },
    courierBreakdown,
    rows,
  };
}

// ── Tab 4: Products & Inventory Report ──────────────────────────────────
const INVENTORY_COLUMNS = [
  { key: "title", label: "Product Title" },
  { key: "sku", label: "SKU / LY-ID" },
  { key: "hsnNumber", label: "HSN Code" },
  { key: "category", label: "Category" },
  { key: "sellingPrice", label: "Selling Price (INR)" },
  { key: "unitsSold", label: "Units Sold (Period)" },
  { key: "revenue", label: "Revenue Generated (INR)" },
  { key: "currentStock", label: "Current Stock" },
  { key: "stockStatus", label: "Stock Status" },
];

async function buildInventoryReport({ reqUser, startDate, endDate, paymentMethod }) {
  const isSeller = reqUser.role === "seller";
  const prodFilter = isSeller ? { seller: reqUser._id } : {};

  const products = await Product.find(prodFilter)
    .select("title sku lyId hsnNumber category price discountPrice stock variants isActive")
    .populate("category", "name")
    .sort({ createdAt: -1 })
    .lean();

  // Compute units sold & revenue in the selected period from non-cancelled/non-refunded orders
  const orders = await loadScopedOrders({ reqUser, startDate, endDate, paymentMethod });
  const salesByProduct = new Map();

  for (const o of orders) {
    if (["cancelled", "refunded"].includes(o.orderStatus)) continue;
    for (const item of o.items || []) {
      const pid = String(item.product?._id || item.product || "");
      if (!pid) continue;
      const qty = Number(item.quantity) || 1;
      const rev = (Number(item.price) || 0) * qty;
      const prev = salesByProduct.get(pid) || { unitsSold: 0, revenue: 0 };
      prev.unitsSold += qty;
      prev.revenue += rev;
      salesByProduct.set(pid, prev);
    }
  }

  let totalActiveProducts = 0;
  let totalUnitsSold = 0;
  let totalProductRevenue = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  const rows = products.map((p) => {
    if (p.isActive !== false) totalActiveProducts += 1;

    const currentStock =
      Array.isArray(p.variants) && p.variants.length > 0
        ? p.variants.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0)
        : Math.max(0, Number(p.stock) || 0);

    let stockStatus = "In Stock";
    if (currentStock <= 0) {
      stockStatus = "Out of Stock";
      outOfStockCount += 1;
    } else if (currentStock <= LOW_STOCK_THRESHOLD) {
      stockStatus = "Low Stock";
      lowStockCount += 1;
    }

    const sales = salesByProduct.get(String(p._id)) || { unitsSold: 0, revenue: 0 };
    totalUnitsSold += sales.unitsSold;
    totalProductRevenue += sales.revenue;

    const sellingPrice =
      Number(p.discountPrice) > 0 ? round2(p.discountPrice) : round2(p.price);

    return {
      productId: String(p._id),
      title: p.title,
      sku: p.sku || p.lyId || "",
      hsnNumber: p.hsnNumber || "",
      category: p.category?.name || "Uncategorized",
      sellingPrice,
      unitsSold: sales.unitsSold,
      revenue: round2(sales.revenue),
      currentStock,
      stockStatus,
    };
  });

  // Sort by period revenue desc, then low stock visibility
  rows.sort((a, b) => b.revenue - a.revenue || a.currentStock - b.currentStock);

  return {
    columns: INVENTORY_COLUMNS,
    summary: {
      totalProducts: products.length,
      totalActiveProducts,
      totalUnitsSold,
      totalProductRevenue: round2(totalProductRevenue),
      lowStockCount,
      outOfStockCount,
    },
    rows,
  };
}

async function generateReportByType(type, params) {
  switch (type) {
    case "sales":
      return buildSalesReport(params);
    case "cancellations":
      return buildCancellationsReport(params);
    case "shipping":
      return buildShippingReport(params);
    case "inventory":
      return buildInventoryReport(params);
    default:
      throw ApiError.badRequest(`Invalid report type "${type}". Must be one of: ${VALID_REPORT_TYPES.join(", ")}`);
  }
}

// @desc    Get structured report JSON (Sales, Cancellations/Refunds, Shiprocket Shipping, Inventory)
// @route   GET /api/seller/reports
// @access  Private/Seller/Admin
const getReport = asyncHandler(async (req, res) => {
  const type = String(req.query.type || "sales").toLowerCase();
  if (!VALID_REPORT_TYPES.includes(type)) {
    throw ApiError.badRequest(`Invalid report type "${type}".`);
  }

  const { startDate, endDate, label } = resolveDateRange({
    preset: req.query.preset || "30d",
    from: req.query.from,
    to: req.query.to,
  });

  const report = await generateReportByType(type, {
    reqUser: req.user,
    startDate,
    endDate,
    paymentMethod: req.query.paymentMethod || "all",
    orderStatus: req.query.orderStatus || "all",
  });

  return sendSuccess(res, 200, "Report generated successfully", {
    type,
    dateRange: {
      preset: req.query.preset || "30d",
      label,
      startDate,
      endDate,
    },
    ...report,
  });
});

// @desc    Export filtered report as Excel-ready UTF-8 CSV
// @route   GET /api/seller/reports/export
// @access  Private/Seller/Admin
const exportReportCsv = asyncHandler(async (req, res) => {
  const type = String(req.query.type || "sales").toLowerCase();
  if (!VALID_REPORT_TYPES.includes(type)) {
    throw ApiError.badRequest(`Invalid report type "${type}".`);
  }

  const { startDate, endDate } = resolveDateRange({
    preset: req.query.preset || "30d",
    from: req.query.from,
    to: req.query.to,
  });

  const report = await generateReportByType(type, {
    reqUser: req.user,
    startDate,
    endDate,
    paymentMethod: req.query.paymentMethod || "all",
    orderStatus: req.query.orderStatus || "all",
  });

  const csvContent = buildCsv(report.columns, report.rows);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `lyzov-${type}-report-${dateStamp}.csv`;

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.status(200).send(csvContent);
});

module.exports = {
  getReport,
  exportReportCsv,
  resolveDateRange,
  escapeCsvCell,
  buildCsv,
};
