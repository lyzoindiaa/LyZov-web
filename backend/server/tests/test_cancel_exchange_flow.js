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
const User = require("../models/User");
const SubOrder = require("../models/SubOrder");
const Payout = require("../models/Payout");
const shiprocketService = require("../services/shiprocketService");
const razorpayConfig = require("../config/razorpay");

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
  let originalSubOrderFind;
  let originalSubOrderFindOne;
  let originalSubOrderCreate;
  let originalSubOrderFindByIdAndUpdate;
  let originalSubOrderUpdateMany;
  let originalPayoutFindByIdAndUpdate;
  let savedEnv = {};

  beforeEach(() => {
    savedEnv = {
      SHIPROCKET_ENABLED: process.env.SHIPROCKET_ENABLED,
      SHIPROCKET_AUTO_SHIP: process.env.SHIPROCKET_AUTO_SHIP,
      SHIPROCKET_AUTO_PICKUP: process.env.SHIPROCKET_AUTO_PICKUP,
      SHIPROCKET_WEBHOOK_SECRET: process.env.SHIPROCKET_WEBHOOK_SECRET,
      RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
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
    originalSubOrderFind = SubOrder.find;
    originalSubOrderFindOne = SubOrder.findOne;
    originalSubOrderCreate = SubOrder.create;
    originalSubOrderFindByIdAndUpdate = SubOrder.findByIdAndUpdate;
    originalSubOrderUpdateMany = SubOrder.updateMany;
    originalPayoutFindByIdAndUpdate = Payout.findByIdAndUpdate;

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

    Order.findOneAndUpdate = async (query, update) => {
      const order = await Order.findById(query._id);
      if (!order) return null;
      if (query.cancellationClaimedAt === null) {
        if (order.cancellationClaimedAt) return null;
        if (query.orderStatus?.$in && !query.orderStatus.$in.includes(order.orderStatus)) return null;
        order.cancellationClaimedAt = new Date();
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
    SubOrder.find = originalSubOrderFind;
    SubOrder.findOne = originalSubOrderFindOne;
    SubOrder.create = originalSubOrderCreate;
    SubOrder.findByIdAndUpdate = originalSubOrderFindByIdAndUpdate;
    SubOrder.updateMany = originalSubOrderUpdateMany;
    Payout.findByIdAndUpdate = originalPayoutFindByIdAndUpdate;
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
});
