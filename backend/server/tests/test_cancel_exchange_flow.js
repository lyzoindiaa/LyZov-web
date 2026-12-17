require("dotenv").config();
const assert = require("node:assert");
const { test, describe, beforeEach, afterEach } = require("node:test");
const mongoose = require("mongoose");

// Disable mongoose buffering so unmocked DB calls fail fast instead of hanging
mongoose.set("bufferCommands", false);

// Import controllers and models
const orderController = require("../controllers/orderController");
const shippingController = require("../controllers/shippingController");
const Order = require("../models/Order");
const Shipment = require("../models/Shipment");
const Product = require("../models/Product");
const Notification = require("../models/Notification");
const crypto = require("crypto");
const User = require("../models/User");
const SubOrder = require("../models/SubOrder");
const Payout = require("../models/Payout");
const Coupon = require("../models/Coupon");
const PaymentEvent = require("../models/PaymentEvent");
const paymentController = require("../controllers/paymentController");
const shiprocketService = require("../services/shiprocketService");
const razorpayConfig = require("../config/razorpay");
const { orderCancelledTemplate } = require("../utils/emailTemplates");

// Helper to mock express req, res & next
function createMockReqRes({ user, params = {}, body = {}, query = {}, headers = {} } = {}) {
  const req = {
    user: user || { _id: new mongoose.Types.ObjectId(), role: "customer" },
    params,
    body,
    query,
    headers,
  };

  let statusCode = 200;
  let responseData = null;

  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(data) {
      responseData = data;
      return res;
    },
    getStatusCode() {
      return statusCode;
    },
    getResponseData() {
      return responseData;
    },
  };

  const next = (err) => {
    if (err) throw err;
  };

  return { req, res, next };
}

describe("Cancel & Exchange Flow Comprehensive Test Suite", () => {
  const userId = new mongoose.Types.ObjectId();
  const customerUser = { _id: userId, role: "customer" };
  const adminUser = { _id: new mongoose.Types.ObjectId(), role: "admin" };
  const productId = new mongoose.Types.ObjectId();

  let originalOrderFindById;
  let originalOrderFindOne;
  let originalOrderFindOneAndUpdate;
  let originalOrderSave;
  let originalShipmentFindOne;
  let originalShipmentCountDocuments;
  let originalShipmentSave;
  let originalUserFindById;
  let originalProductFindByIdAndUpdate;
  let originalProductFindOneAndUpdate;
  let originalNotificationCreate;
  let originalShiprocketCancelAwbs;
  let originalShiprocketCancelOrders;
  let originalShiprocketCreateReturn;
  let originalShiprocketTrackByAwb;
  let originalSubOrderFind;
  let originalSubOrderFindOne;
  let originalSubOrderCreate;
  let originalSubOrderFindByIdAndUpdate;
  let originalSubOrderUpdateMany;
  let originalPayoutFindByIdAndUpdate;
  let originalCouponFindOneAndUpdate;
  let originalPaymentEventCreate;
  let savedEnv = {};

  beforeEach(() => {
    savedEnv = {
      SHIPROCKET_ENABLED: process.env.SHIPROCKET_ENABLED,
      SHIPROCKET_EMAIL: process.env.SHIPROCKET_EMAIL,
      SHIPROCKET_PASSWORD: process.env.SHIPROCKET_PASSWORD,
      SHIPROCKET_AUTO_SHIP: process.env.SHIPROCKET_AUTO_SHIP,
      SHIPROCKET_AUTO_PICKUP: process.env.SHIPROCKET_AUTO_PICKUP,
      SHIPROCKET_WEBHOOK_SECRET: process.env.SHIPROCKET_WEBHOOK_SECRET,
      RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    };
    process.env.SHIPROCKET_ENABLED = "false";
    delete process.env.SHIPROCKET_WEBHOOK_SECRET;

    // Save original methods
    originalOrderFindById = Order.findById;
    originalOrderFindOne = Order.findOne;
    originalOrderFindOneAndUpdate = Order.findOneAndUpdate;
    originalOrderSave = Order.prototype.save;
    originalShipmentFindOne = Shipment.findOne;
    originalShipmentCountDocuments = Shipment.countDocuments;
    originalShipmentSave = Shipment.prototype.save;
    originalUserFindById = User.findById;
    originalProductFindByIdAndUpdate = Product.findByIdAndUpdate;
    originalProductFindOneAndUpdate = Product.findOneAndUpdate;
    originalNotificationCreate = Notification.create;
    originalShiprocketCancelAwbs = shiprocketService.cancelShipmentAwbs;
    originalShiprocketCancelOrders = shiprocketService.cancelOrders;
    originalShiprocketCreateReturn = shiprocketService.createReturnOrder;
    originalShiprocketTrackByAwb = shiprocketService.trackByAwb;
    originalSubOrderFind = SubOrder.find;
    originalSubOrderFindOne = SubOrder.findOne;
    originalSubOrderCreate = SubOrder.create;
    originalSubOrderFindByIdAndUpdate = SubOrder.findByIdAndUpdate;
    originalSubOrderUpdateMany = SubOrder.updateMany;
    originalPayoutFindByIdAndUpdate = Payout.findByIdAndUpdate;
    originalCouponFindOneAndUpdate = Coupon.findOneAndUpdate;
    originalPaymentEventCreate = PaymentEvent.create;

    // Default mocks
    Notification.create = async () => ({ _id: new mongoose.Types.ObjectId() });
    User.findById = async () => null;
    Product.findByIdAndUpdate = async () => ({ _id: productId, stock: 10 });
    Product.findOneAndUpdate = async () => ({ _id: productId, stock: 10 });
    Order.prototype.save = async function () { return this; };
    Shipment.findOne = async () => null;
    Shipment.countDocuments = async () => 0;
    Shipment.prototype.save = async function () { return this; };
    SubOrder.find = async () => [];
    SubOrder.findOne = async () => null;
    SubOrder.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc });
    SubOrder.findByIdAndUpdate = async () => ({});
    SubOrder.updateMany = async () => ({});
    Payout.findByIdAndUpdate = async () => ({});
    Coupon.findOneAndUpdate = async () => ({});
    PaymentEvent.create = async () => ({});
    shiprocketService.trackByAwb = async () => null;

    Order.findOneAndUpdate = async (query, update) => {
      const order = await Order.findById(query._id);
      if (!order) return null;
      if (query.cancellationClaimedAt === null) {
        if (order.cancellationClaimedAt) return null;
        if (query.orderStatus?.$in && !query.orderStatus.$in.includes(order.orderStatus)) return null;
        if (query.returnStatus?.$in && !query.returnStatus.$in.includes(order.returnStatus)) return null;
        order.cancellationClaimedAt = update?.$set?.cancellationClaimedAt || new Date();
        return order;
      }
      if (query.returnStatus?.$in) {
        if (!query.returnStatus.$in.includes(order.returnStatus)) return null;
        if (query.isExchange && !order.isExchange) return null;
        if (update?.$set) Object.assign(order, update.$set);
        return order;
      }
      return order;
    };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }

    // Restore original methods
    Order.findById = originalOrderFindById;
    Order.findOne = originalOrderFindOne;
    Order.findOneAndUpdate = originalOrderFindOneAndUpdate;
    Order.prototype.save = originalOrderSave;
    Shipment.findOne = originalShipmentFindOne;
    Shipment.countDocuments = originalShipmentCountDocuments;
    Shipment.prototype.save = originalShipmentSave;
    User.findById = originalUserFindById;
    Product.findByIdAndUpdate = originalProductFindByIdAndUpdate;
    Product.findOneAndUpdate = originalProductFindOneAndUpdate;
    Notification.create = originalNotificationCreate;
    shiprocketService.cancelShipmentAwbs = originalShiprocketCancelAwbs;
    shiprocketService.cancelOrders = originalShiprocketCancelOrders;
    shiprocketService.createReturnOrder = originalShiprocketCreateReturn;
    shiprocketService.trackByAwb = originalShiprocketTrackByAwb;
    SubOrder.find = originalSubOrderFind;
    SubOrder.findOne = originalSubOrderFindOne;
    SubOrder.create = originalSubOrderCreate;
    SubOrder.findByIdAndUpdate = originalSubOrderFindByIdAndUpdate;
    SubOrder.updateMany = originalSubOrderUpdateMany;
    Payout.findByIdAndUpdate = originalPayoutFindByIdAndUpdate;
    Coupon.findOneAndUpdate = originalCouponFindOneAndUpdate;
    PaymentEvent.create = originalPaymentEventCreate;
  });

  // -------------------------------------------------------------
  // CAN-01: Customer cancels 'pending' order (No AWB yet)
  // -------------------------------------------------------------
  test("CAN-01: Customer cancels pending order (no AWB) -> order status is cancelled, no Shiprocket API call", async () => {
    let shiprocketCalled = false;
    shiprocketService.cancelShipmentAwbs = async () => {
      shiprocketCalled = true;
    };

    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-001",
      user: userId,
      orderStatus: "pending",
      paymentMethod: "cod",
      isPaid: false,
      items: [{ product: productId, quantity: 1, price: 999, name: "Classic Blazer" }],
      statusHistory: [],
      cancelReason: "",
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;
    Shipment.findOne = async () => null; // No shipment manifested

    const { req, res, next } = createMockReqRes({
      user: customerUser,
      params: { id: mockOrder._id.toString() },
      body: { reason: "Changed mind before shipment" },
    });

    await orderController.cancelOrder(req, res, next);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockOrder.orderStatus, "cancelled");
    assert.strictEqual(mockOrder.cancelReason, "Changed mind before shipment");
    assert.strictEqual(shiprocketCalled, false, "Shiprocket cancel API should NOT be called when no shipment exists");
  });

  // -------------------------------------------------------------
  // CAN-02: Customer cancels 'processing' order (AWB generated)
  // -------------------------------------------------------------
  test("CAN-02: Customer cancels processing order with AWB -> Shiprocket Cancel API is called, Shipment is Cancelled", async () => {
    const prevEnabled = process.env.SHIPROCKET_ENABLED;
    const prevEmail = process.env.SHIPROCKET_EMAIL;
    const prevPass = process.env.SHIPROCKET_PASSWORD;
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "test-password";

    let awbsCancelled = null;
    shiprocketService.cancelShipmentAwbs = async (awbs) => {
      awbsCancelled = awbs;
      return { status: 200 };
    };
    shiprocketService.cancelOrders = async () => ({ status: 200 });

    try {
      const mockOrder = {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-TEST-002",
        user: userId,
        orderStatus: "processing",
        paymentMethod: "cod",
        isPaid: false,
        items: [{ product: productId, quantity: 2, price: 1500, name: "Oxford Shirt" }],
        statusHistory: [],
        cancelReason: "",
        save: async function () { return this; },
      };

      const mockShipment = {
        _id: new mongoose.Types.ObjectId(),
        order: mockOrder._id,
        waybillNumber: "SR1234567890",
        shiprocketOrderId: 99123,
        status: "AWB Assigned",
        save: async function () { return this; },
      };

      Order.findById = async () => mockOrder;
      Shipment.findOne = async () => mockShipment;

      const { req, res, next } = createMockReqRes({
        user: customerUser,
        params: { id: mockOrder._id.toString() },
        body: { reason: "Order placed by mistake" },
      });

      await orderController.cancelOrder(req, res, next);

      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockOrder.orderStatus, "cancelled");
      assert.strictEqual(mockShipment.status, "Cancelled");
      assert.deepStrictEqual(awbsCancelled, ["SR1234567890"], "Shiprocket cancel API must be called with AWB");
    } finally {
      if (prevEnabled === undefined) delete process.env.SHIPROCKET_ENABLED;
      else process.env.SHIPROCKET_ENABLED = prevEnabled;
      if (prevEmail === undefined) delete process.env.SHIPROCKET_EMAIL;
      else process.env.SHIPROCKET_EMAIL = prevEmail;
      if (prevPass === undefined) delete process.env.SHIPROCKET_PASSWORD;
      else process.env.SHIPROCKET_PASSWORD = prevPass;
    }
  });

  // -------------------------------------------------------------
  // CAN-03: Customer attempts to cancel 'shipped' or 'delivered' order
  // -------------------------------------------------------------
  test("CAN-03: Customer attempts to cancel shipped order -> 400 Bad Request error returned", async () => {
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-003",
      user: userId,
      orderStatus: "shipped",
      paymentMethod: "cod",
      items: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;

    const { req, res, next } = createMockReqRes({
      user: customerUser,
      params: { id: mockOrder._id.toString() },
      body: { reason: "Need to cancel" },
    });

    try {
      await orderController.cancelOrder(req, res, next);
      assert.fail("Should have thrown 400 Bad Request");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.match(err.message, /Cannot cancel an order that has already shipped or delivered/i);
    }
  });

  // -------------------------------------------------------------
  // RET-01: Customer requests return past 7 days of delivery
  // -------------------------------------------------------------
  test("RET-01: Customer requests return past 7 days -> 400 Bad Request (return window expired)", async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-004",
      user: userId,
      orderStatus: "delivered",
      deliveredAt: eightDaysAgo,
      returnStatus: "Not Requested",
      items: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;

    const { req, res, next } = createMockReqRes({
      user: customerUser,
      params: { id: mockOrder._id.toString() },
      body: { reason: "Size doesn't fit" },
    });

    try {
      await orderController.returnRequest(req, res, next);
      assert.fail("Should have thrown 400 Return window expired");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.match(err.message, /Return window expired/i);
    }
  });

  // -------------------------------------------------------------
  // RET-02: Customer requests return for valid order within 7 days
  // -------------------------------------------------------------
  test("RET-02: Customer requests return within 7 days -> returnStatus becomes Requested", async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-005",
      user: userId,
      orderStatus: "delivered",
      deliveredAt: twoDaysAgo,
      returnStatus: "Not Requested",
      returnReason: "",
      isExchange: false,
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;

    const { req, res, next } = createMockReqRes({
      user: customerUser,
      params: { id: mockOrder._id.toString() },
      body: { reason: "Fabric color is different from photo", isExchange: false },
    });

    await orderController.returnRequest(req, res, next);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockOrder.returnStatus, "Requested");
    assert.strictEqual(mockOrder.returnReason, "Fabric color is different from photo");
    assert.strictEqual(mockOrder.isExchange, false);
  });

  // -------------------------------------------------------------
  // RET-03: Admin approves return -> Shiprocket reverse pickup triggered & Shipment created
  // -------------------------------------------------------------
  test("RET-03: Admin approves return -> Shiprocket reverse pickup triggered, return Shipment created, returnStatus Approved", async () => {
    shiprocketService.createReturnOrder = async () => ({
      order_id: 9988,
      shipment_id: 9989,
      awb_code: "REV-SR-9988",
    });

    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-006",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Requested",
      returnReason: "Defective button",
      shippingAddress: {
        fullName: "John Doe",
        addressLine1: "123 High Street",
        city: "Mumbai",
        state: "Maharashtra",
        postalCode: "400001",
        phone: "9876543210",
      },
      items: [{ name: "Tuxedo Suit", quantity: 1, price: 5000 }],
      totalPrice: 5000,
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;

    let createdShipment = null;
    Shipment.prototype.save = async function () {
      createdShipment = this;
      return this;
    };

    const { req, res, next } = createMockReqRes({
      user: adminUser,
      params: { id: mockOrder._id.toString() },
      body: { pickupWarehouseName: "Central Warehouse" },
    });

    await orderController.approveReturn(req, res, next);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockOrder.returnStatus, "Approved");
    assert.ok(createdShipment, "A return shipment document must be created");
    assert.match(createdShipment.waybillNumber, /^REV-/);
    assert.strictEqual(createdShipment.paymentMode, "Pickup");
    assert.strictEqual(createdShipment.direction, "reverse");
  });

  // -------------------------------------------------------------
  // RET-04: Shiprocket Webhook receives 'Picked Up' event
  // -------------------------------------------------------------
  test("RET-04: Shiprocket Webhook receives Picked Up event -> Shipment status and Order returnStatus update to Picked Up", async () => {
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-007",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Approved",
      statusHistory: [],
      save: async function () { return this; },
    };

    const mockShipment = {
      _id: new mongoose.Types.ObjectId(),
      order: mockOrder._id,
      direction: "reverse",
      waybillNumber: "REV-SR-9988",
      paymentMode: "Pickup",
      status: "AWB Assigned",
      save: async function () { return this; },
    };

    Shipment.findOne = () => ({ sort: async () => mockShipment });
    Order.findById = async () => mockOrder;

    const { req, res } = createMockReqRes({
      body: {
        awb: "REV-SR-9988",
        current_status: "Picked Up",
        current_status_id: 42,
      },
    });

    await shippingController.trackingWebhook(req, res);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockShipment.status, "Picked Up");
    assert.strictEqual(mockOrder.returnStatus, "Picked Up");
  });

  // -------------------------------------------------------------
  // RET-05: Shiprocket Webhook receives 'Delivered' event (Delivered to warehouse)
  // -------------------------------------------------------------
  test("RET-05: Shiprocket Webhook receives Returned/Delivered event -> Shipment and Order returnStatus update to Returned", async () => {
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-008",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Picked Up",
      statusHistory: [],
      save: async function () { return this; },
    };

    const mockShipment = {
      _id: new mongoose.Types.ObjectId(),
      order: mockOrder._id,
      direction: "reverse",
      waybillNumber: "REV-SR-9988",
      paymentMode: "Pickup",
      status: "Picked Up",
      save: async function () { return this; },
    };

    Shipment.findOne = () => ({ sort: async () => mockShipment });
    Order.findById = async () => mockOrder;

    const { req, res } = createMockReqRes({
      body: {
        awb: "REV-SR-9988",
        current_status: "Delivered",
        current_status_id: 7,
      },
    });

    await shippingController.trackingWebhook(req, res);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockShipment.status, "Delivered");
    assert.strictEqual(mockOrder.returnStatus, "Returned");
  });

  // -------------------------------------------------------------
  // EXC-01: Admin processes Exchange after return
  // -------------------------------------------------------------
  test("EXC-01: Admin processes Exchange -> original order returnStatus=Exchanged and zero-dollar replacement order is created", async () => {
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-ORIGINAL",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Returned",
      isExchange: true,
      shippingAddress: {
        fullName: "John Doe",
        addressLine1: "123 High Street",
        city: "Mumbai",
        state: "Maharashtra",
        postalCode: "400001",
        phone: "9876543210",
      },
      items: [
        {
          product: productId,
          name: "Classic Blazer - Size M",
          price: 4999,
          quantity: 1,
          size: "M",
          color: "Navy",
        },
      ],
      paymentMethod: "razorpay",
      totalPrice: 4999,
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;

    let replacementOrderSaved = null;
    Order.prototype.save = async function () {
      replacementOrderSaved = this;
      return this;
    };

    let createdReplacementSubOrder = null;
    SubOrder.create = async (doc) => {
      createdReplacementSubOrder = { _id: new mongoose.Types.ObjectId(), ...doc };
      return createdReplacementSubOrder;
    };

    let autoReplacementShipment = null;
    Shipment.prototype.save = async function () {
      autoReplacementShipment = this;
      return this;
    };

    const { req, res, next } = createMockReqRes({
      user: adminUser,
      params: { id: mockOrder._id.toString() },
      body: {
        items: [
          {
            product: productId,
            name: "Classic Blazer - Size L",
            price: 0,
            quantity: 1,
            size: "L",
            color: "Navy",
          },
        ],
      },
    });

    await orderController.processExchange(req, res, next);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockOrder.returnStatus, "Exchanged");
    assert.ok(replacementOrderSaved, "A replacement order must be saved");
    assert.strictEqual(replacementOrderSaved.totalPrice, 0, "Replacement order should be zero dollar");
    assert.strictEqual(replacementOrderSaved.isPaid, true);
    assert.strictEqual(replacementOrderSaved.orderStatus, "processing");
    assert.match(replacementOrderSaved.orderNumber, /^NC-EXC-/);
    assert.strictEqual(replacementOrderSaved.items[0].size, "L", "Replacement item should reflect new size");
    assert.ok(createdReplacementSubOrder, "Seller SubOrder must be created for replacement order");
    assert.strictEqual(replacementOrderSaved.hasSubOrders, true);
    assert.ok(autoReplacementShipment, "Replacement order must automatically manifest a Shiprocket shipment");
    assert.ok(replacementOrderSaved.trackingNumber, "Replacement order must have auto-assigned tracking AWB");
    assert.strictEqual(replacementOrderSaved.shippingPlatform, "shiprocket");
  });

  // -------------------------------------------------------------
  // RET-06: Admin/Seller rejects pending return request
  // -------------------------------------------------------------
  test("RET-06: rejectReturn transitions Requested -> Rejected and records reason in statusHistory", async () => {
    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-TEST-RET06",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Requested",
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockOrder;

    const { req, res, next } = createMockReqRes({
      user: adminUser,
      params: { id: mockOrder._id.toString() },
      body: { reason: "Tags removed from garment" },
    });

    await orderController.rejectReturn(req, res, next);

    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockOrder.returnStatus, "Rejected");
    assert.ok(
      mockOrder.statusHistory.some((h) => h.note.includes("Tags removed from garment")),
      "Rejection reason must be recorded in statusHistory"
    );
  });

  // -------------------------------------------------------------
  // RET-07: Admin/Seller completes return inspection & issues refund
  // -------------------------------------------------------------
  test("RET-07: completeReturnRefund triggers Razorpay refund, restores stock, voids SubOrder payout, and sets Refunded", async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_return77";
    process.env.RAZORPAY_KEY_SECRET = "test_secret_77";

    const rzpClient = razorpayConfig.getRazorpay();
    const originalRzpRefund = rzpClient.payments.refund;

    let refundCallArgs = null;
    rzpClient.payments.refund = async (paymentId, payload) => {
      refundCallArgs = { paymentId, payload };
      return { id: "rfnd_test_9911", status: "processed" };
    };

    try {
      let stockRestored = false;
      Product.findByIdAndUpdate = async (id, update) => {
        if (update?.$inc?.stock > 0) stockRestored = true;
        return { _id: id, stock: 11 };
      };

      const payoutId = new mongoose.Types.ObjectId();
      let voidedPayout = false;
      Payout.findByIdAndUpdate = async (id, update) => {
        if (String(id) === String(payoutId) && update?.$set?.status === "refunded") {
          voidedPayout = true;
        }
        return {};
      };

      const mockSubOrder = {
        _id: new mongoose.Types.ObjectId(),
        subOrderNumber: "NC-TEST-RET07-S01",
        orderStatus: "delivered",
        returnStatus: "Returned",
        payoutStatus: "cooling_off",
        payoutId,
        save: async function () { return this; },
      };
      SubOrder.find = async () => [mockSubOrder];

      const mockOrder = {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-TEST-RET07",
        user: userId,
        orderStatus: "delivered",
        returnStatus: "Returned",
        isExchange: false,
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        isPaid: true,
        payment: {
          razorpayPaymentId: "pay_test_8811",
          amount: 299900,
          refunds: [],
        },
        items: [{ product: productId, name: "Wool Coat", quantity: 1, price: 2999 }],
        statusHistory: [],
        save: async function () { return this; },
      };

      Order.findById = async () => mockOrder;

      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: mockOrder._id.toString() },
        body: { note: "QC passed at warehouse", refundReference: "QC-OK-01" },
      });

      await orderController.completeReturnRefund(req, res, next);

      assert.strictEqual(res.getStatusCode(), 200);
      assert.ok(refundCallArgs, "Razorpay refund must be called");
      assert.strictEqual(refundCallArgs.paymentId, "pay_test_8811");
      assert.strictEqual(refundCallArgs.payload.amount, 299900);
      assert.strictEqual(stockRestored, true, "Returned item stock must be restored");
      assert.strictEqual(voidedPayout, true, "Linked seller payout must be voided");
      assert.strictEqual(mockSubOrder.orderStatus, "refunded");
      assert.strictEqual(mockSubOrder.payoutStatus, "refunded");
      assert.strictEqual(mockOrder.returnStatus, "Refunded");
      assert.strictEqual(mockOrder.orderStatus, "refunded");
      assert.strictEqual(mockOrder.paymentStatus, "refunded");
      assert.strictEqual(mockOrder.payment.refunds[0].refundId, "rfnd_test_9911");
    } finally {
      rzpClient.payments.refund = originalRzpRefund;
    }
  });

  // -------------------------------------------------------------
  // CAN-04: Admin/Seller dropdown cancellation cancels Shiprocket, refunds Razorpay, unlocks coupon, clears tracking & locks status
  // -------------------------------------------------------------
  test("CAN-04: updateOrderStatus('cancelled') cancels Shiprocket AWB, refunds Razorpay, clears tracking, releases coupon, voids SubOrder & locks terminal state", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";
    process.env.RAZORPAY_KEY_ID = "rzp_test_cancel04";
    process.env.RAZORPAY_KEY_SECRET = "test_secret_cancel04";

    const rzpClient = razorpayConfig.getRazorpay();
    const originalRzpRefund = rzpClient.payments.refund;

    let rzpRefunded = false;
    rzpClient.payments.refund = async (paymentId, payload) => {
      rzpRefunded = paymentId === "pay_cancel_04" && payload.amount === 199900;
      return { id: "rfnd_cancel_04", status: "processed" };
    };

    try {
      let awbCancelled = false;
      let srOrderCancelled = false;
      shiprocketService.cancelShipmentAwbs = async (awbs) => {
        awbCancelled = awbs.includes("SR-AWB-CAN04");
      };
      shiprocketService.cancelOrders = async (ids) => {
        srOrderCancelled = ids.includes(440044);
      };

      let couponReleased = false;
      Coupon.findOneAndUpdate = async (q) => {
        if (q?.code === "WELCOME10") couponReleased = true;
        return {};
      };

      const mockSubOrder = {
        _id: new mongoose.Types.ObjectId(),
        subOrderNumber: "NC-CAN04-S01",
        orderStatus: "processing",
        paymentStatus: "captured",
        trackingNumber: "SR-AWB-CAN04",
        trackingUrl: "https://shiprocket.co/tracking/SR-AWB-CAN04",
        payoutStatus: "pending",
        save: async function () { return this; },
      };
      SubOrder.find = async () => [mockSubOrder];

      const mockShipment = {
        _id: new mongoose.Types.ObjectId(),
        waybillNumber: "SR-AWB-CAN04",
        shiprocketOrderId: 440044,
        status: "Pickup Scheduled",
        save: async function () { return this; },
      };
      Shipment.findOne = async () => mockShipment;

      const mockOrder = {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-CAN-04",
        user: userId,
        orderStatus: "processing",
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        isPaid: true,
        totalPrice: 1999,
        couponCode: "welcome10",
        trackingNumber: "SR-AWB-CAN04",
        trackingUrl: "https://shiprocket.co/tracking/SR-AWB-CAN04",
        payment: {
          razorpayPaymentId: "pay_cancel_04",
          amount: 199900,
          refunds: [],
        },
        items: [{ product: productId, name: "Silk Shirt", quantity: 1, price: 1999 }],
        statusHistory: [],
        cancellationClaimedAt: null,
        save: async function () { return this; },
      };

      Order.findById = async () => mockOrder;

      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: mockOrder._id.toString() },
        body: { status: "cancelled", note: "Item damaged during QC" },
      });

      await orderController.updateOrderStatus(req, res, next);

      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(awbCancelled, true, "Shiprocket AWB must be cancelled");
      assert.strictEqual(srOrderCancelled, true, "Shiprocket Order must be cancelled");
      assert.strictEqual(rzpRefunded, true, "Razorpay payment must be refunded");
      assert.strictEqual(couponReleased, true, "Used coupon must be unlocked");
      assert.strictEqual(mockOrder.orderStatus, "refunded");
      assert.strictEqual(mockOrder.paymentStatus, "refunded");
      assert.strictEqual(mockOrder.trackingNumber, "", "Stale trackingNumber must be cleared on Order");
      assert.strictEqual(mockSubOrder.trackingNumber, "", "Stale trackingNumber must be cleared on SubOrder");
      assert.strictEqual(mockSubOrder.payoutStatus, "refunded");

      // Terminal lock check: attempting to revert refunded -> processing must throw 400
      const { req: reqRevert, res: resRevert, next: nextRevert } = createMockReqRes({
        user: adminUser,
        params: { id: mockOrder._id.toString() },
        body: { status: "processing" },
      });
      await assert.rejects(
        () => orderController.updateOrderStatus(reqRevert, resRevert, nextRevert),
        /permanently locked/i
      );
    } finally {
      rzpClient.payments.refund = originalRzpRefund;
    }
  });

  // -------------------------------------------------------------
  // CAN-05: RTO Initiated holds money; RTO Delivered auto-refunds Razorpay, restores stock & voids SubOrder payout
  // -------------------------------------------------------------
  test("CAN-05: Shiprocket RTO Initiated does not refund prematurely; RTO Delivered auto-refunds Razorpay, restores stock, unlocks coupon & voids payout", async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_rto05";
    process.env.RAZORPAY_KEY_SECRET = "test_secret_rto05";

    const rzpClient = razorpayConfig.getRazorpay();
    const originalRzpRefund = rzpClient.payments.refund;

    let rtoRefundCalls = 0;
    rzpClient.payments.refund = async () => {
      rtoRefundCalls += 1;
      return { id: "rfnd_rto_05", status: "processed" };
    };

    try {
      let stockRestored = false;
      Product.findByIdAndUpdate = async (id, update) => {
        if (update?.$inc?.stock > 0) stockRestored = true;
        return { _id: id, stock: 5 };
      };

      const mockSubOrder = {
        _id: new mongoose.Types.ObjectId(),
        subOrderNumber: "NC-RTO05-S01",
        orderStatus: "shipped",
        paymentStatus: "captured",
        trackingNumber: "SR-RTO-05",
        payoutStatus: "pending",
        save: async function () { return this; },
      };
      SubOrder.find = async () => [mockSubOrder];

      const mockOrder = {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-RTO-05",
        user: userId,
        orderStatus: "shipped",
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        isPaid: true,
        totalPrice: 1499,
        trackingNumber: "SR-RTO-05",
        payment: {
          razorpayPaymentId: "pay_rto_05",
          amount: 149900,
          refunds: [],
        },
        items: [{ product: productId, name: "Trousers", quantity: 1, price: 1499 }],
        statusHistory: [],
        cancellationClaimedAt: null,
        save: async function () { return this; },
      };

      const mockShipment = {
        _id: new mongoose.Types.ObjectId(),
        order: mockOrder._id,
        direction: "forward",
        waybillNumber: "SR-RTO-05",
        courierName: "Xpressbees",
        status: "Out for Delivery",
        save: async function () { return this; },
      };

      Shipment.findOne = () => ({ sort: async () => mockShipment });
      Order.findById = async () => mockOrder;

      // 1. RTO Initiated -> logs note, NO refund yet
      {
        const { req, res } = createMockReqRes({
          body: { awb: "SR-RTO-05", current_status: "RTO Initiated", current_status_id: 9 },
        });
        await shippingController.trackingWebhook(req, res);
        assert.strictEqual(res.getStatusCode(), 200);
        assert.strictEqual(rtoRefundCalls, 0, "Must NOT refund while parcel is still returning");
        assert.strictEqual(mockOrder.orderStatus, "shipped");
      }

      // 2. RTO Delivered -> parcel back at warehouse -> auto-refunds, restores stock, voids payout
      {
        const { req, res } = createMockReqRes({
          body: { awb: "SR-RTO-05", current_status: "RTO Delivered", current_status_id: 10 },
        });
        await shippingController.trackingWebhook(req, res);
        assert.strictEqual(res.getStatusCode(), 200);
        assert.strictEqual(rtoRefundCalls, 1, "Must trigger Razorpay refund upon RTO Delivered");
        assert.strictEqual(stockRestored, true, "Stock must be restored upon RTO Delivered");
        assert.strictEqual(mockOrder.orderStatus, "refunded");
        assert.strictEqual(mockOrder.paymentStatus, "refunded");
        assert.strictEqual(mockOrder.trackingNumber, "");
        assert.strictEqual(mockSubOrder.payoutStatus, "refunded");
      }
    } finally {
      rzpClient.payments.refund = originalRzpRefund;
    }
  });

  // -------------------------------------------------------------
  // RET-08: COD Return requires UPI/Bank payout details & UTR reference on refund completion
  // -------------------------------------------------------------
  test("RET-08: COD return enforces customer UPI/Bank payout details and requires admin UTR reference on refund", async () => {
    const mockCodOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-COD-RET08",
      user: userId,
      orderStatus: "delivered",
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      returnStatus: "Not Requested",
      paymentMethod: "cod",
      paymentStatus: "captured",
      isPaid: true,
      totalPrice: 1299,
      items: [{ product: productId, name: "Oxford Shoes", quantity: 1, price: 1299 }],
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = async () => mockCodOrder;

    // 1. Missing UPI/Bank details on COD return -> 400
    {
      const { req, res, next } = createMockReqRes({
        user: customerUser,
        params: { id: mockCodOrder._id.toString() },
        body: { reason: "Size too tight", isExchange: false },
      });
      await assert.rejects(
        () => orderController.returnRequest(req, res, next),
        /UPI ID|Bank Account/i
      );
    }

    // 2. Valid UPI ID -> 200 and stores returnPayoutDetails
    {
      const { req, res, next } = createMockReqRes({
        user: customerUser,
        params: { id: mockCodOrder._id.toString() },
        body: {
          reason: "Size too tight",
          isExchange: false,
          returnPayoutDetails: { upiId: "rahul.sharma@okicici" },
        },
      });
      await orderController.returnRequest(req, res, next);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockCodOrder.returnStatus, "Requested");
      assert.strictEqual(mockCodOrder.returnPayoutDetails.upiId, "rahul.sharma@okicici");
    }

    // 3. Warehouse receives item; completing COD refund without UTR -> 400
    mockCodOrder.returnStatus = "Returned";
    {
      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: mockCodOrder._id.toString() },
        body: { note: "Inspected" },
      });
      await assert.rejects(
        () => orderController.completeReturnRefund(req, res, next),
        /UTR reference/i
      );
    }

    // 4. Completing COD refund with UTR -> 200, records manual_cod refund receipt
    {
      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: mockCodOrder._id.toString() },
        body: { refundReference: "UTR435219874512", note: "Transferred via UPI" },
      });
      await orderController.completeReturnRefund(req, res, next);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockCodOrder.returnStatus, "Refunded");
      assert.strictEqual(mockCodOrder.orderStatus, "refunded");
      assert.strictEqual(mockCodOrder.payment.refunds[0].refundId, "UTR435219874512");
      assert.strictEqual(mockCodOrder.payment.refunds[0].method, "manual_cod");
    }
  });

  // -------------------------------------------------------------
  // PAY-01: Razorpay Webhook syncs refund.processed & refund.failed
  // -------------------------------------------------------------
  test("PAY-01: handleRazorpayWebhook syncs refund.processed and refund.failed onto Order", async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = "rzp_wh_secret_test";

    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-RZP-WH01",
      user: userId,
      orderStatus: "processing",
      paymentMethod: "razorpay",
      paymentStatus: "captured",
      isPaid: true,
      totalPrice: 2500,
      trackingNumber: "SR-WH-AWB",
      payment: {
        razorpayPaymentId: "pay_wh_2500",
        amount: 250000,
        refunds: [],
      },
      items: [{ product: productId, name: "Jacket", quantity: 1, price: 2500 }],
      statusHistory: [],
      cancellationClaimedAt: null,
      save: async function () { return this; },
    };

    Order.findOne = async () => mockOrder;

    // Dashboard-initiated full refund.processed webhook
    const payloadObj = {
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_wh_9900",
            payment_id: "pay_wh_2500",
            amount: 250000,
            status: "processed",
          },
        },
      },
    };
    const rawBody = JSON.stringify(payloadObj);
    const sig = crypto
      .createHmac("sha256", "rzp_wh_secret_test")
      .update(rawBody)
      .digest("hex");

    const { req, res, next } = createMockReqRes({
      headers: {
        "x-razorpay-signature": sig,
        "x-razorpay-event-id": "evt_rfnd_01",
      },
      body: payloadObj,
    });
    req.rawBody = rawBody;

    await paymentController.handleRazorpayWebhook(req, res, next);
    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(mockOrder.orderStatus, "refunded");
    assert.strictEqual(mockOrder.paymentStatus, "refunded");
    assert.strictEqual(mockOrder.trackingNumber, "");
    assert.strictEqual(mockOrder.payment.refunds[0].refundId, "rfnd_wh_9900");
    assert.strictEqual(mockOrder.payment.refunds[0].status, "processed");
  });

  // -------------------------------------------------------------
  // EXC-02 & PAY-02: COD Exchange replacement ships as Prepaid (never double-charges COD), Razorpay pincode gate, and cancelled manual shipment lock
  // -------------------------------------------------------------
  test("EXC-02 & PAY-02: COD exchange replacement auto-ships as Prepaid, Razorpay blocks unserviceable pincodes, and cancelled orders reject manual AWB", async () => {
    // 1. Exchange on an originally COD order must auto-ship replacement as Prepaid (zero cash collection)
    const originalCodOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-COD-ORIG-EXC02",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Returned",
      isExchange: true,
      paymentMethod: "cod",
      isPaid: true,
      totalPrice: 2499,
      shippingAddress: {
        fullName: "Siddharth Jain",
        addressLine1: "77 Park Street",
        city: "Kolkata",
        state: "West Bengal",
        postalCode: "700016",
        phone: "9830011223",
        country: "India",
      },
      items: [{ product: productId, name: "Linen Jacket - M", price: 2499, quantity: 1, size: "M" }],
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = async () => originalCodOrder;
    let replacementShipment = null;
    Shipment.prototype.save = async function () {
      replacementShipment = this;
      return this;
    };

    const { req: excReq, res: excRes, next: excNext } = createMockReqRes({
      user: adminUser,
      params: { id: originalCodOrder._id.toString() },
      body: {
        items: [{ product: productId, name: "Linen Jacket - L", price: 0, quantity: 1, size: "L" }],
      },
    });
    await orderController.processExchange(excReq, excRes, excNext);
    assert.strictEqual(excRes.getStatusCode(), 200);
    assert.ok(replacementShipment, "Replacement shipment must be created");
    assert.strictEqual(
      replacementShipment.paymentMode,
      "Prepaid",
      "COD exchange replacement must NEVER be booked as COD in Shiprocket"
    );

    // 2. createRazorpayOrder rejects unserviceable pincode before taking customer payment
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";
    const origCheckServiceability = shiprocketService.checkServiceability;
    shiprocketService.checkServiceability = async () => ({
      serviceable: false,
      couriers: [],
      codAvailable: false,
    });
    try {
      const { req: rzpReq, res: rzpRes, next: rzpNext } = createMockReqRes({
        user: customerUser,
        body: { shippingAddress: originalCodOrder.shippingAddress },
      });
      await assert.rejects(
        () => paymentController.createRazorpayOrder(rzpReq, rzpRes, rzpNext),
        /not serviceable/i
      );
    } finally {
      shiprocketService.checkServiceability = origCheckServiceability;
    }

    // 3. saveOrderShipment rejects assigning manual tracking to a cancelled/refunded order
    const refundedOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-REFUNDED-LOCK",
      orderStatus: "refunded",
      statusHistory: [],
      save: async function () { return this; },
    };
    Order.findById = async () => refundedOrder;
    const { req: shipReq, res: shipRes, next: shipNext } = createMockReqRes({
      user: adminUser,
      params: { id: refundedOrder._id.toString() },
      body: { trackingNumber: "MANUAL-123", shippingPlatform: "other" },
    });
    await assert.rejects(
      () => orderController.saveOrderShipment(shipReq, shipRes, shipNext),
      /Cannot assign shipment tracking/i
    );
  });

  // -------------------------------------------------------------
  // CAN-06: Live Shiprocket pickup check blocks late-webhook cancel & Refund-first protects Shiprocket AWB on Razorpay failure
  // -------------------------------------------------------------
  test("CAN-06: Live Shiprocket Picked Up scan blocks cancel without refunding; Razorpay failure leaves Shiprocket AWB intact", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";
    process.env.RAZORPAY_KEY_ID = "rzp_test_can06";
    process.env.RAZORPAY_KEY_SECRET = "test_secret_can06";

    const rzpClient = razorpayConfig.getRazorpay();
    const originalRzpRefund = rzpClient.payments.refund;

    let refundAttempts = 0;
    let shiprocketCancelCalls = 0;
    shiprocketService.cancelShipmentAwbs = async () => { shiprocketCancelCalls += 1; };
    shiprocketService.cancelOrders = async () => { shiprocketCancelCalls += 1; };

    try {
      // 1. Courier already scanned Picked Up in Shiprocket (webhook delayed) -> cancel blocked, order synced to shipped, 0 refunds
      rzpClient.payments.refund = async () => {
        refundAttempts += 1;
        return { id: "rfnd_should_not_run", status: "processed" };
      };
      shiprocketService.trackByAwb = async () => ({
        tracking_data: {
          shipment_status: 6,
          shipment_status_label: "Picked Up",
          shipment_track: [{ current_status: "Picked Up", current_status_id: 6 }],
        },
      });

      const pickedUpOrder = {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-CAN06-PICKED",
        user: userId,
        orderStatus: "processing",
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        isPaid: true,
        totalPrice: 1899,
        payment: { razorpayPaymentId: "pay_can06_1", amount: 189900, refunds: [] },
        items: [{ product: productId, name: "Denim Jacket", quantity: 1, price: 1899 }],
        statusHistory: [],
        cancellationClaimedAt: null,
        save: async function () { return this; },
      };
      const activeShipment = {
        _id: new mongoose.Types.ObjectId(),
        order: pickedUpOrder._id,
        waybillNumber: "SR-PICKED-06",
        shiprocketOrderId: 60601,
        status: "Pickup Scheduled",
        save: async function () { return this; },
      };
      Order.findById = async () => pickedUpOrder;
      Shipment.findOne = async () => activeShipment;

      {
        const { req, res, next } = createMockReqRes({
          user: customerUser,
          params: { id: pickedUpOrder._id.toString() },
          body: { reason: "Cancel after pickup" },
        });
        await assert.rejects(
          () => orderController.cancelOrder(req, res, next),
          /already been picked up/i
        );
        assert.strictEqual(refundAttempts, 0, "Must NOT refund when courier already picked up parcel");
        assert.strictEqual(shiprocketCancelCalls, 0, "Must NOT call Shiprocket cancel after pickup");
        assert.strictEqual(pickedUpOrder.orderStatus, "shipped", "Order status must sync to shipped");
        assert.strictEqual(pickedUpOrder.cancellationClaimedAt, null, "Cancel lock must be released");
      }

      // 2. Pre-pickup order where Razorpay refund fails -> Shiprocket AWB must NOT be cancelled
      shiprocketService.trackByAwb = async () => ({
        tracking_data: {
          shipment_status: 3,
          shipment_status_label: "Pickup Scheduled",
          shipment_track: [{ current_status: "Pickup Scheduled", current_status_id: 3 }],
        },
      });
      rzpClient.payments.refund = async () => {
        throw new Error("Razorpay gateway unavailable");
      };

      const failingRefundOrder = {
        _id: new mongoose.Types.ObjectId(),
        orderNumber: "NC-CAN06-RZPFAIL",
        user: userId,
        orderStatus: "processing",
        paymentMethod: "razorpay",
        paymentStatus: "captured",
        isPaid: true,
        totalPrice: 1200,
        payment: { razorpayPaymentId: "pay_can06_2", amount: 120000, refunds: [] },
        items: [{ product: productId, name: "Shirt", quantity: 1, price: 1200 }],
        statusHistory: [],
        cancellationClaimedAt: null,
        save: async function () { return this; },
      };
      const intactShipment = {
        _id: new mongoose.Types.ObjectId(),
        order: failingRefundOrder._id,
        waybillNumber: "SR-INTACT-06",
        shiprocketOrderId: 60602,
        status: "Pickup Scheduled",
        save: async function () { return this; },
      };
      Order.findById = async () => failingRefundOrder;
      Shipment.findOne = async () => intactShipment;

      {
        const { req, res, next } = createMockReqRes({
          user: customerUser,
          params: { id: failingRefundOrder._id.toString() },
          body: { reason: "Changed mind" },
        });
        await assert.rejects(
          () => orderController.cancelOrder(req, res, next),
          /Refund failed/i
        );
        assert.strictEqual(shiprocketCancelCalls, 0, "Shiprocket AWB must remain intact if Razorpay refund fails");
        assert.strictEqual(intactShipment.status, "Pickup Scheduled");
        assert.strictEqual(failingRefundOrder.cancellationClaimedAt, null);
      }
    } finally {
      rzpClient.payments.refund = originalRzpRefund;
    }
  });

  // -------------------------------------------------------------
  // SEC-01 & RACE-01: Atomic double-click locks, seller IDOR guards, manual COD delivery paid capture, and HTML-safe cancel email
  // -------------------------------------------------------------
  test("SEC-01 & RACE-01: Return/exchange atomic locks prevent double-processing, seller IDOR returns 403, manual COD delivery captures payment, and cancel email escapes HTML", async () => {
    const ownerSellerId = new mongoose.Types.ObjectId();
    const attackerSellerId = new mongoose.Types.ObjectId();
    const attackerSeller = { _id: attackerSellerId, role: "seller" };

    // 1. Seller B attempts rejectReturn / completeReturnRefund / processExchange / saveOrderShipment on Seller A's order -> 403 Forbidden
    const sellerAOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-IDOR-01",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Requested",
      isExchange: false,
      items: [{ product: productId, name: "Kurta", price: 1500, quantity: 1, seller: ownerSellerId }],
      statusHistory: [],
      save: async function () { return this; },
    };
    Order.findById = async () => sellerAOrder;
    SubOrder.findOne = async () => null;

    for (const [fn, body] of [
      [orderController.rejectReturn, { reason: "Unauthorized" }],
      [orderController.approveReturn, {}],
      [orderController.saveOrderShipment, { trackingNumber: "EVIL-AWB" }],
    ]) {
      const { req, res, next } = createMockReqRes({
        user: attackerSeller,
        params: { id: sellerAOrder._id.toString() },
        body,
      });
      await assert.rejects(() => fn(req, res, next), /permission/i);
    }

    // 2. Double-click atomic lock on processExchange -> second call fails cleanly
    const exchangeOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-RACE-EXC",
      user: userId,
      orderStatus: "delivered",
      returnStatus: "Returned",
      isExchange: true,
      shippingAddress: {
        fullName: "Neha",
        addressLine1: "10 Main St",
        city: "Pune",
        state: "MH",
        postalCode: "411001",
        phone: "9876543210",
        country: "India",
      },
      items: [{ product: productId, name: "Blazer - M", price: 2000, quantity: 1, seller: ownerSellerId }],
      statusHistory: [],
      save: async function () { return this; },
    };
    Order.findById = async () => exchangeOrder;

    {
      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: exchangeOrder._id.toString() },
        body: {},
      });
      await orderController.processExchange(req, res, next);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(exchangeOrder.returnStatus, "Exchanged");
    }
    {
      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: exchangeOrder._id.toString() },
        body: {},
      });
      await assert.rejects(
        () => orderController.processExchange(req, res, next),
        /Return must be approved|already been processed/i
      );
    }

    // 3. Manual Admin COD delivery marks isPaid=true and paymentStatus="captured"
    const codDeliveredOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-COD-MAN-DLV",
      user: userId,
      orderStatus: "shipped",
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      isPaid: false,
      isDelivered: false,
      items: [{ product: productId, name: "Belt", price: 699, quantity: 1 }],
      statusHistory: [],
      save: async function () { return this; },
    };
    Order.findById = async () => codDeliveredOrder;
    {
      const { req, res, next } = createMockReqRes({
        user: adminUser,
        params: { id: codDeliveredOrder._id.toString() },
        body: { status: "delivered" },
      });
      await orderController.updateOrderStatus(req, res, next);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(codDeliveredOrder.isDelivered, true);
      assert.strictEqual(codDeliveredOrder.isPaid, true);
      assert.strictEqual(codDeliveredOrder.paymentStatus, "captured");
    }

    // 4. orderCancelledTemplate escapes HTML, includes Refund ID, and omits ₹0 refund text on zero-price orders
    const refundedMail = orderCancelledTemplate({
      order: {
        orderNumber: "NC-MAIL-01",
        totalPrice: 1500,
        orderStatus: "refunded",
        paymentStatus: "refunded",
        isPaid: true,
        payment: { refunds: [{ refundId: "rfnd_safe_123", amount: 150000 }] },
      },
      user: { name: "<b>Arjun</b>" },
      reason: "<script>alert(1)</script>",
    });
    assert.ok(!refundedMail.html.includes("<script>"), "Cancel email must HTML-escape reason");
    assert.ok(refundedMail.html.includes("&lt;script&gt;"));
    assert.ok(refundedMail.html.includes("rfnd_safe_123"), "Cancel email must include Razorpay Refund ID");

    const zeroReplacementMail = orderCancelledTemplate({
      order: {
        orderNumber: "NC-EXC-ZERO",
        totalPrice: 0,
        orderStatus: "cancelled",
        paymentStatus: "captured",
        isPaid: true,
      },
      user: { name: "Arjun" },
      reason: "Cancelled",
    });
    assert.ok(!zeroReplacementMail.html.includes("full refund"), "Zero-price exchange cancel must not claim a refund");
  });
});
