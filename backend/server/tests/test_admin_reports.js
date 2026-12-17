require("dotenv").config();
const { describe, test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

mongoose.set("bufferCommands", false);

const reportsController = require("../controllers/reportsController");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const Shipment = require("../models/Shipment");
const Product = require("../models/Product");

function createMockReqRes({ user, query = {} } = {}) {
  const req = {
    user: user || { _id: new mongoose.Types.ObjectId(), role: "admin" },
    query,
  };
  let statusCode = 200;
  let jsonBody = null;
  let sentBody = null;
  const headers = {};
  const res = {
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      jsonBody = data;
      return this;
    },
    send(data) {
      sentBody = data;
      return this;
    },
    getStatusCode: () => statusCode,
    getJson: () => jsonBody,
    getSent: () => sentBody,
    getHeaders: () => headers,
  };
  const next = (err) => {
    if (err) throw err;
  };
  return { req, res, next };
}

function makeChain(result) {
  return {
    select() { return this; },
    populate() { return this; },
    sort() { return this; },
    lean: async () => result,
    then(resolve) { return resolve(result); },
  };
}

describe("Admin & Seller Reports + CSV Export Test Suite", () => {
  const originals = {};

  beforeEach(() => {
    originals.OrderFind = Order.find;
    originals.SubOrderFind = SubOrder.find;
    originals.ShipmentFind = Shipment.find;
    originals.ProductFind = Product.find;
  });

  afterEach(() => {
    Order.find = originals.OrderFind;
    SubOrder.find = originals.SubOrderFind;
    Shipment.find = originals.ShipmentFind;
    Product.find = originals.ProductFind;
  });

  test("RPT-01: Sales & GST Report computes gross, discounts, tax, shipping, net revenue, payment split & CSV export", async () => {
    const sampleOrders = [
      {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-RPT-1",
        createdAt: new Date("2026-12-16T10:00:00Z"),
        user: { name: "Aarav", email: "aarav@example.com", phone: "9876543210" },
        shippingAddress: { fullName: "Aarav", city: "Mumbai", state: "MH", phone: "9876543210" },
        items: [{ quantity: 2, price: 1000 }],
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        payment: { razorpayPaymentId: "pay_123" },
        couponCode: "SAVE100",
        itemsPrice: 2000,
        discountAmount: 100,
        taxPrice: 108,
        shippingPrice: 0,
        totalPrice: 2008,
        orderStatus: "delivered",
      },
      {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-RPT-2",
        createdAt: new Date("2026-12-16T11:00:00Z"),
        user: { name: "Priya", email: "priya@example.com" },
        shippingAddress: { fullName: "Priya", city: "Delhi", state: "DL", phone: "9111222333" },
        items: [{ quantity: 1, price: 500 }],
        paymentMethod: "cod",
        paymentStatus: "cod_pending",
        itemsPrice: 500,
        discountAmount: 0,
        taxPrice: 0,
        shippingPrice: 99,
        totalPrice: 599,
        orderStatus: "processing",
      },
      {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-RPT-3-CANCELLED",
        createdAt: new Date("2026-12-16T12:00:00Z"),
        user: { name: "Canceled User" },
        shippingAddress: { fullName: "Canceled User", city: "Pune", state: "MH" },
        items: [{ quantity: 1, price: 999 }],
        paymentMethod: "razorpay",
        paymentStatus: "refunded",
        itemsPrice: 999,
        discountAmount: 0,
        taxPrice: 0,
        shippingPrice: 0,
        totalPrice: 999,
        orderStatus: "refunded",
      },
    ];

    Order.find = () => makeChain(sampleOrders);

    const { req, res, next } = createMockReqRes({ query: { type: "sales", preset: "30d" } });
    await reportsController.getReport(req, res, next);
    assert.strictEqual(res.getStatusCode(), 200);
    const data = res.getJson().data;
    assert.strictEqual(data.summary.totalOrders, 3);
    assert.strictEqual(data.summary.activeOrders, 2);
    assert.strictEqual(data.summary.grossSales, 2500);
    assert.strictEqual(data.summary.totalDiscounts, 100);
    assert.strictEqual(data.summary.totalTax, 108);
    assert.strictEqual(data.summary.totalShipping, 99);
    assert.strictEqual(data.summary.netRevenue, 2607);
    assert.strictEqual(data.summary.razorpayRevenue, 2008);
    assert.strictEqual(data.summary.codRevenue, 599);
    assert.strictEqual(data.rows.length, 3);

    // CSV export
    const { req: csvReq, res: csvRes, next: csvNext } = createMockReqRes({
      query: { type: "sales", preset: "30d" },
    });
    await reportsController.exportReportCsv(csvReq, csvRes, csvNext);
    assert.strictEqual(csvRes.getStatusCode(), 200);
    assert.match(csvRes.getHeaders()["content-type"], /text\/csv/i);
    assert.ok(csvRes.getSent().startsWith("\uFEFF"), "CSV must include UTF-8 BOM for Excel");
    assert.ok(csvRes.getSent().includes("NC-RPT-1"));
    assert.ok(csvRes.getSent().includes("pay_123"));
  });

  test("RPT-02: Cancellations, Returns, RTO & Refunds report splits Razorpay vs COD UTR refunds and flags pending refunds", async () => {
    const sampleOrders = [
      {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-RTO-1",
        createdAt: new Date(),
        shippingAddress: { fullName: "Buyer 1" },
        paymentMethod: "razorpay",
        paymentStatus: "refunded",
        orderStatus: "refunded",
        cancelReason: "Courier RTO Delivered back to warehouse",
        totalPrice: 1200,
        payment: { refunds: [{ refundId: "rfnd_rto_1", amount: 120000, method: "razorpay" }] },
      },
      {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-COD-RET-1",
        createdAt: new Date(),
        shippingAddress: { fullName: "Buyer 2" },
        paymentMethod: "cod",
        paymentStatus: "refunded",
        orderStatus: "refunded",
        returnStatus: "Refunded",
        returnReason: "Size too small",
        returnPayoutDetails: { upiId: "buyer2@okicici" },
        totalPrice: 899,
        payment: { refunds: [{ refundId: "UTR99887766", amount: 89900, method: "manual_cod" }] },
      },
    ];
    Order.find = () => makeChain(sampleOrders);

    const { req, res, next } = createMockReqRes({ query: { type: "cancellations", preset: "30d" } });
    await reportsController.getReport(req, res, next);
    assert.strictEqual(res.getStatusCode(), 200);
    const data = res.getJson().data;
    assert.strictEqual(data.summary.rtoCount, 1);
    assert.strictEqual(data.summary.razorpayRefunded, 1200);
    assert.strictEqual(data.summary.codRefunded, 899);
    assert.strictEqual(data.summary.totalRefunded, 2099);
    assert.strictEqual(data.rows[1].codRefundDestination, "UPI: buyer2@okicici");
    assert.strictEqual(data.rows[1].refundReference, "UTR99887766");
  });

  test("RPT-03: Shiprocket Logistics report computes courier delivery rates and flags pending AWBs", async () => {
    Shipment.find = () =>
      makeChain([
        {
          _id: new mongoose.Types.ObjectId(),
          order: { _id: new mongoose.Types.ObjectId(), orderNumber: "NC-SH-1" },
          direction: "forward",
          courierName: "Blue Dart",
          waybillNumber: "BD-1",
          shiprocketOrderId: 101,
          paymentMode: "Prepaid",
          dimensions: { weightKg: 0.6 },
          status: "Delivered",
          createdAt: new Date(),
        },
        {
          _id: new mongoose.Types.ObjectId(),
          order: { _id: new mongoose.Types.ObjectId(), orderNumber: "NC-SH-2" },
          direction: "forward",
          courierName: "Shiprocket",
          waybillNumber: null,
          shiprocketOrderId: 102,
          paymentMode: "COD",
          dimensions: { weightKg: 0.5 },
          status: "Created",
          createdAt: new Date(),
        },
      ]);

    const { req, res, next } = createMockReqRes({ query: { type: "shipping", preset: "30d" } });
    await reportsController.getReport(req, res, next);
    assert.strictEqual(res.getStatusCode(), 200);
    const data = res.getJson().data;
    assert.strictEqual(data.summary.totalShipments, 2);
    assert.strictEqual(data.summary.deliveredCount, 1);
    assert.strictEqual(data.summary.pendingAwbCount, 1);
    assert.strictEqual(data.courierBreakdown[0].courierName, "Blue Dart");
    assert.strictEqual(data.courierBreakdown[0].successRate, 100);
  });

  test("RPT-04: Inventory report computes period units sold, low-stock & out-of-stock alerts, and CSV formula sanitization", async () => {
    const p1 = new mongoose.Types.ObjectId();
    const p2 = new mongoose.Types.ObjectId();
    Product.find = () =>
      makeChain([
        {
          _id: p1,
          title: "Linen Blazer",
          sku: "LYZ-BLZ-1",
          hsnNumber: "6203",
          category: { name: "Blazers" },
          price: 3999,
          discountPrice: 2999,
          stock: 3,
          variants: [],
          isActive: true,
        },
        {
          _id: p2,
          title: "Silk Tie",
          sku: "LYZ-TIE-1",
          hsnNumber: "6215",
          category: { name: "Accessories" },
          price: 999,
          discountPrice: 0,
          stock: 0,
          variants: [],
          isActive: true,
        },
      ]);
    Order.find = () =>
      makeChain([
        {
          _id: new mongoose.Types.ObjectId(),
          orderStatus: "delivered",
          items: [{ product: p1, quantity: 2, price: 2999 }],
        },
      ]);

    const { req, res, next } = createMockReqRes({ query: { type: "inventory", preset: "30d" } });
    await reportsController.getReport(req, res, next);
    assert.strictEqual(res.getStatusCode(), 200);
    const data = res.getJson().data;
    assert.strictEqual(data.summary.totalActiveProducts, 2);
    assert.strictEqual(data.summary.lowStockCount, 1);
    assert.strictEqual(data.summary.outOfStockCount, 1);
    assert.strictEqual(data.summary.totalUnitsSold, 2);
    assert.strictEqual(data.summary.totalProductRevenue, 5998);

    // CSV formula injection protection
    assert.strictEqual(reportsController.escapeCsvCell("=cmd|'/C calc'!A0"), `"'=cmd|'/C calc'!A0"`);
    assert.strictEqual(reportsController.escapeCsvCell("-150"), `"-150"`);
  });
});
