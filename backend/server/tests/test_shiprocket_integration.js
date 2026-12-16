require("dotenv").config();
const { describe, test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

mongoose.set("bufferCommands", false);

const shiprocketService = require("../services/shiprocketService");
const shippingController = require("../controllers/shippingController");
const orderController = require("../controllers/orderController");
const Shipment = require("../models/Shipment");
const Order = require("../models/Order");
const SubOrder = require("../models/SubOrder");
const User = require("../models/User");
const Notification = require("../models/Notification");

function createMockReqRes({ params = {}, body = {}, headers = {}, query = {}, user = null } = {}) {
  const req = { params, body, headers, query, user };
  let statusCode = 200;
  let jsonBody = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      jsonBody = data;
      return this;
    },
    getStatusCode: () => statusCode,
    getJson: () => jsonBody,
  };
  const next = (err) => {
    if (err) throw err;
  };
  return { req, res, next };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  };
}

describe("Shiprocket Integration & Logistics Test Suite", () => {
  const savedEnv = {};
  const originals = {};

  beforeEach(async () => {
    savedEnv.SHIPROCKET_ENABLED = process.env.SHIPROCKET_ENABLED;
    savedEnv.SHIPROCKET_EMAIL = process.env.SHIPROCKET_EMAIL;
    savedEnv.SHIPROCKET_PASSWORD = process.env.SHIPROCKET_PASSWORD;
    savedEnv.SHIPROCKET_WEBHOOK_SECRET = process.env.SHIPROCKET_WEBHOOK_SECRET;
    savedEnv.SHIPROCKET_PICKUP_LOCATION = process.env.SHIPROCKET_PICKUP_LOCATION;
    savedEnv.SHIPROCKET_WAREHOUSE_PINCODE = process.env.SHIPROCKET_WAREHOUSE_PINCODE;
    savedEnv.NODE_ENV = process.env.NODE_ENV;

    originals._fetch = shiprocketService._fetch;
    originals.OrderFindById = Order.findById;
    originals.ShipmentFindOne = Shipment.findOne;
    originals.ShipmentFindById = Shipment.findById;
    originals.ShipmentFindOneAndUpdate = Shipment.findOneAndUpdate;
    originals.ShipmentSave = Shipment.prototype.save;
    originals.SubOrderFind = SubOrder.find;
    originals.SubOrderFindByIdAndUpdate = SubOrder.findByIdAndUpdate;
    originals.UserFindById = User.findById;
    originals.NotificationCreate = Notification.create;

    await shiprocketService.clearTokenCache();
    Notification.create = async () => ({});
    SubOrder.find = async () => [];
    SubOrder.findByIdAndUpdate = async () => ({});
    User.findById = async () => null;
    Order.prototype.save = async function () { return this; };
    Shipment.prototype.save = async function () { return this; };
  });

  afterEach(async () => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }

    shiprocketService._fetch = originals._fetch;
    Order.findById = originals.OrderFindById;
    Shipment.findOne = originals.ShipmentFindOne;
    Shipment.findById = originals.ShipmentFindById;
    Shipment.findOneAndUpdate = originals.ShipmentFindOneAndUpdate;
    Shipment.prototype.save = originals.ShipmentSave;
    SubOrder.find = originals.SubOrderFind;
    SubOrder.findByIdAndUpdate = originals.SubOrderFindByIdAndUpdate;
    User.findById = originals.UserFindById;
    Notification.create = originals.NotificationCreate;
    await shiprocketService.clearTokenCache();
  });

  test("SR-01: JWT authentication caches token, deduplicates concurrent logins, and auto-retries on 401", async () => {
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";

    let loginCalls = 0;
    let serviceabilityCalls = 0;
    let return401Once = false;

    shiprocketService._fetch = async (url) => {
      if (url.endsWith("/auth/login")) {
        loginCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return jsonResponse(200, { token: `jwt-token-${loginCalls}` });
      }
      if (url.includes("/courier/serviceability/")) {
        serviceabilityCalls += 1;
        if (return401Once) {
          return401Once = false;
          return jsonResponse(401, { message: "Token expired" });
        }
        return jsonResponse(200, {
          data: {
            available_courier_companies: [
              { courier_company_id: 10, courier_name: "Blue Dart", rate: 75, estimated_delivery_days: "3", etd: "2026-12-20", cod: 1 },
            ],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    // Concurrent calls should trigger only 1 login via single-flight _loginPromise
    const [t1, t2] = await Promise.all([
      shiprocketService.getToken(),
      shiprocketService.getToken(),
    ]);
    assert.strictEqual(t1, "jwt-token-1");
    assert.strictEqual(t2, "jwt-token-1");
    assert.strictEqual(loginCalls, 1);

    // Subsequent API call reuses cached token
    await shiprocketService.checkServiceability({ deliveryPostcode: "560001" });
    assert.strictEqual(loginCalls, 1);
    assert.strictEqual(serviceabilityCalls, 1);

    // Simulate 401 -> clears cache, re-authenticates once, retries request seamlessly
    return401Once = true;
    const res = await shiprocketService.checkServiceability({ deliveryPostcode: "560001" });
    assert.strictEqual(res.serviceable, true);
    assert.strictEqual(loginCalls, 2);
    assert.strictEqual(serviceabilityCalls, 3);
  });

  test("SR-02: buildForwardOrderPayload maps COD/Prepaid, names, phone, and product kg/cm metrics", () => {
    const order = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-1001",
      createdAt: new Date("2026-12-16T10:30:00Z"),
      paymentMethod: "cod",
      itemsPrice: 1998,
      shippingPrice: 49,
      discountAmount: 100,
      totalPrice: 1947,
      user: { name: "Aarav Sharma", email: "aarav@example.com" },
      shippingAddress: {
        fullName: "Aarav Kumar Sharma",
        phone: "+91 9876543210",
        addressLine1: "42 MG Road",
        addressLine2: "Near Metro",
        city: "Bengaluru",
        state: "Karnataka",
        postalCode: "560001",
        country: "India",
      },
      items: [
        {
          name: "Brass Ganesha Idol",
          price: 999,
          quantity: 2,
          product: {
            sku: "LYZ-GAN-01",
            hsnNumber: "8306",
            weight: "450g",
            packagingSizeLength: "18",
            packagingSizeWidth: "14",
            packagingSizeHeight: "12",
          },
        },
      ],
    };

    const payload = shiprocketService.buildForwardOrderPayload(order, { pickupLocation: "Delhi Hub" });
    assert.strictEqual(payload.order_id, "NC-1001");
    assert.strictEqual(payload.pickup_location, "Delhi Hub");
    assert.strictEqual(payload.billing_customer_name, "Aarav");
    assert.strictEqual(payload.billing_last_name, "Kumar Sharma");
    assert.strictEqual(payload.billing_phone, "9876543210");
    assert.strictEqual(payload.billing_pincode, "560001");
    assert.strictEqual(payload.shipping_is_billing, true);
    assert.strictEqual(payload.payment_method, "COD");
    assert.strictEqual(payload.weight, 0.9); // 2 * 450g = 0.9kg
    assert.strictEqual(payload.length, 18);
    assert.strictEqual(payload.breadth, 14);
    assert.strictEqual(payload.height, 24); // 2 * 12cm
    assert.strictEqual(payload.order_items[0].sku, "LYZ-GAN-01");
    assert.strictEqual(payload.order_items[0].hsn, "8306");
  });

  test("SR-03: buildReturnOrderPayload inverts pickup (customer) and shipping (warehouse) addresses", () => {
    process.env.SHIPROCKET_WAREHOUSE_PINCODE = "110020";
    const order = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-2002",
      itemsPrice: 1499,
      totalPrice: 1499,
      user: { email: "priya@example.com" },
      shippingAddress: {
        fullName: "Priya Nair",
        phone: "9988776655",
        addressLine1: "10 Park St",
        city: "Kolkata",
        state: "West Bengal",
        postalCode: "700016",
      },
      items: [{ name: "Smart Kettle", price: 1499, quantity: 1 }],
    };

    const ret = shiprocketService.buildReturnOrderPayload(order);
    assert.strictEqual(ret.order_id, "NC-2002-RET");
    assert.strictEqual(ret.pickup_customer_name, "Priya");
    assert.strictEqual(ret.pickup_pincode, "700016");
    assert.strictEqual(ret.pickup_city, "Kolkata");
    assert.strictEqual(ret.shipping_pincode, "110020");
    assert.strictEqual(ret.payment_method, "Prepaid");
  });

  test("SR-04: checkPincode returns sorted Shiprocket rates when enabled and offline fallback when disabled", async () => {
    // Offline mode
    process.env.SHIPROCKET_ENABLED = "false";
    {
      const { req, res } = createMockReqRes({ params: { pincode: "560001" } });
      await shippingController.checkPincode(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(res.getJson().data.serviceable, true);
      assert.strictEqual(res.getJson().data.mode, "offline");
    }

    // Live Shiprocket mode
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";
    shiprocketService._fetch = async (url) => {
      if (url.endsWith("/auth/login")) return jsonResponse(200, { token: "tok" });
      if (url.includes("/courier/serviceability/")) {
        return jsonResponse(200, {
          data: {
            recommended_courier_company_id: 22,
            available_courier_companies: [
              { courier_company_id: 11, courier_name: "Blue Dart Air", rate: 95, estimated_delivery_days: "2", etd: "Dec 18", cod: 1 },
              { courier_company_id: 22, courier_name: "Xpressbees Surface", rate: 52, estimated_delivery_days: "4", etd: "Dec 20", cod: 1 },
            ],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const { req, res } = createMockReqRes({ params: { pincode: "560001" } });
    await shippingController.checkPincode(req, res);
    assert.strictEqual(res.getStatusCode(), 200);
    const data = res.getJson().data;
    assert.strictEqual(data.serviceable, true);
    assert.strictEqual(data.minRate, 52);
    assert.strictEqual(data.codAvailable, true);
    assert.strictEqual(data.couriers[0].courierName, "Xpressbees Surface");
    assert.strictEqual(data.estimatedDeliveryDate, "Dec 18");
  });

  test("SR-05: createOrder manifests Adhoc order, assigns AWB, and syncs Order tracking fields", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";

    shiprocketService._fetch = async (url) => {
      if (url.endsWith("/auth/login")) return jsonResponse(200, { token: "tok" });
      if (url.endsWith("/orders/create/adhoc")) {
        return jsonResponse(200, { order_id: 88001, shipment_id: 99001, status: "NEW" });
      }
      if (url.endsWith("/courier/assign/awb")) {
        return jsonResponse(200, {
          awb_assign_status: 1,
          response: {
            data: { awb_code: "SR77889900", courier_company_id: 22, courier_name: "Xpressbees" },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-3003",
      user: { _id: new mongoose.Types.ObjectId(), name: "Rohan", email: "rohan@example.com" },
      orderStatus: "pending",
      paymentMethod: "razorpay",
      itemsPrice: 1200,
      totalPrice: 1200,
      shippingAddress: {
        fullName: "Rohan Verma",
        addressLine1: "21 Civil Lines",
        city: "Prayagraj",
        state: "UP",
        postalCode: "211001",
        phone: "9123456789",
      },
      items: [{ name: "Gym Gloves", quantity: 1, price: 1200 }],
      statusHistory: [],
      save: async function () { return this; },
    };

    const populateChain = {
      populate() { return this; },
      then(resolve) { return resolve(mockOrder); },
    };
    Order.findById = () => populateChain;
    Shipment.findOne = async () => null;

    const { req, res } = createMockReqRes({
      params: { orderId: mockOrder._id.toString() },
      body: { pickupWarehouseName: "Primary" },
      user: { _id: new mongoose.Types.ObjectId(), role: "admin" },
    });

    await shippingController.createOrder(req, res);
    assert.strictEqual(res.getStatusCode(), 201);
    const json = res.getJson();
    assert.strictEqual(json.data.shipment.shiprocketOrderId, 88001);
    assert.strictEqual(json.data.shipment.shiprocketShipmentId, 99001);
    assert.strictEqual(json.data.shipment.waybillNumber, "SR77889900");
    assert.strictEqual(json.data.shipment.status, "AWB Assigned");
    assert.strictEqual(mockOrder.trackingNumber, "SR77889900");
    assert.strictEqual(mockOrder.shippingPlatform, "shiprocket");
    assert.strictEqual(mockOrder.shippingPlatformLabel, "Xpressbees");
    assert.strictEqual(mockOrder.orderStatus, "processing");
  });

  test("SR-06: Partial-manifest recovery saves Created shipment on AWB failure and succeeds on assignAwb retry", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";

    let adhocCalls = 0;
    shiprocketService._fetch = async (url) => {
      if (url.endsWith("/auth/login")) return jsonResponse(200, { token: "tok" });
      if (url.endsWith("/orders/create/adhoc")) {
        adhocCalls += 1;
        return jsonResponse(200, { order_id: 77001, shipment_id: 66001 });
      }
      if (url.endsWith("/courier/assign/awb")) {
        if (adhocCalls === 1 && !shiprocketService._retryMode) {
          return jsonResponse(400, { message: "Insufficient Shiprocket wallet balance" });
        }
        return jsonResponse(200, {
          awb_assign_status: 1,
          response: { data: { awb_code: "SR-RETRY-555", courier_company_id: 10, courier_name: "Blue Dart" } },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-4004",
      user: new mongoose.Types.ObjectId(),
      orderStatus: "pending",
      paymentMethod: "cod",
      totalPrice: 999,
      shippingAddress: {
        fullName: "Neha Singh",
        addressLine1: "5 Linking Rd",
        city: "Mumbai",
        state: "MH",
        postalCode: "400050",
        phone: "9876501234",
      },
      items: [{ name: "Yoga Mat", quantity: 1, price: 999 }],
      statusHistory: [],
      save: async function () { return this; },
    };

    let savedShipment = null;
    Shipment.prototype.save = async function () {
      savedShipment = this;
      return this;
    };
    Order.findById = (id) => {
      if (String(id) === String(mockOrder._id)) {
        return {
          populate() { return this; },
          then(resolve) { return resolve(mockOrder); },
        };
      }
      return mockOrder;
    };
    Shipment.findOne = async () => null;

    const { req, res } = createMockReqRes({
      params: { orderId: mockOrder._id.toString() },
      body: {},
      user: { _id: new mongoose.Types.ObjectId(), role: "admin" },
    });

    await shippingController.createOrder(req, res);
    assert.strictEqual(res.getStatusCode(), 202);
    assert.strictEqual(res.getJson().partialManifest, true);
    assert.strictEqual(savedShipment.status, "Created");
    assert.strictEqual(savedShipment.waybillNumber, null);
    assert.strictEqual(savedShipment.shiprocketOrderId, 77001);

    // Retry AWB assignment directly without creating a duplicate Adhoc order
    shiprocketService._retryMode = true;
    Shipment.findOne = () => ({ sort: async () => savedShipment });
    Order.findById = async () => mockOrder;

    const retryReqRes = createMockReqRes({
      params: { shipmentId: String(savedShipment.shiprocketShipmentId) },
      body: { courierId: 10 },
    });
    await shippingController.assignAwb(retryReqRes.req, retryReqRes.res);
    delete shiprocketService._retryMode;

    assert.strictEqual(retryReqRes.res.getStatusCode(), 200);
    assert.strictEqual(adhocCalls, 1);
    assert.strictEqual(savedShipment.waybillNumber, "SR-RETRY-555");
    assert.strictEqual(savedShipment.status, "AWB Assigned");
    assert.strictEqual(mockOrder.trackingNumber, "SR-RETRY-555");
  });

  test("SR-07: Label, Invoice, Manifest, and Pickup schedule persist URLs & state onto Shipment", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";

    shiprocketService._fetch = async (url) => {
      if (url.endsWith("/auth/login")) return jsonResponse(200, { token: "tok" });
      if (url.endsWith("/courier/generate/label")) return jsonResponse(200, { label_url: "https://sr.in/label.pdf" });
      if (url.endsWith("/orders/print/invoice")) return jsonResponse(200, { invoice_url: "https://sr.in/invoice.pdf" });
      if (url.endsWith("/manifests/generate")) return jsonResponse(200, { manifest_url: "https://sr.in/manifest.pdf" });
      if (url.endsWith("/courier/generate/pickup")) {
        return jsonResponse(200, { response: { pickup_scheduled_date: "2026-12-17", pickup_token_number: "PK-99" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const mockShipment = {
      _id: new mongoose.Types.ObjectId(),
      waybillNumber: "SR-DOC-1",
      shiprocketOrderId: 5001,
      shiprocketShipmentId: 6001,
      status: "AWB Assigned",
      save: async function () { return this; },
    };
    Shipment.findOne = () => ({ sort: async () => mockShipment });

    {
      const { req, res } = createMockReqRes({ params: { waybill: "SR-DOC-1" } });
      await shippingController.getPackingSlip(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockShipment.labelUrl, "https://sr.in/label.pdf");
    }
    {
      const { req, res } = createMockReqRes({ params: { identifier: "SR-DOC-1" } });
      await shippingController.generateInvoice(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockShipment.invoiceUrl, "https://sr.in/invoice.pdf");
    }
    {
      const { req, res } = createMockReqRes({ body: { shipmentId: "SR-DOC-1" } });
      await shippingController.generateManifest(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockShipment.manifestUrl, "https://sr.in/manifest.pdf");
    }
    {
      const { req, res } = createMockReqRes({ body: { shipmentId: "SR-DOC-1" } });
      await shippingController.createPickupRequest(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockShipment.status, "Pickup Scheduled");
      assert.strictEqual(mockShipment.pickupScheduledDate, "2026-12-17");
    }
  });

  test("SR-08 & SR-09: Reverse return creation & AWB+Order cancellation lifecycle", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";

    const calledEndpoints = [];
    shiprocketService._fetch = async (url) => {
      calledEndpoints.push(url);
      if (url.endsWith("/auth/login")) return jsonResponse(200, { token: "tok" });
      if (url.endsWith("/orders/create/return")) {
        return jsonResponse(200, { order_id: 9100, shipment_id: 9200, awb_code: "REV-SR-9100", courier_name: "Blue Dart" });
      }
      if (url.endsWith("/orders/cancel/shipment/awbs")) return jsonResponse(200, { message: "AWB cancelled" });
      if (url.endsWith("/orders/cancel")) return jsonResponse(200, { message: "Order cancelled" });
      throw new Error(`Unexpected URL: ${url}`);
    };

    const mockOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-5005",
      user: new mongoose.Types.ObjectId(),
      orderStatus: "delivered",
      returnStatus: "Requested",
      totalPrice: 1500,
      shippingAddress: {
        fullName: "Kabir Mehta",
        addressLine1: "99 MG Rd",
        city: "Pune",
        state: "MH",
        postalCode: "411001",
        phone: "9811122233",
      },
      items: [{ name: "Desk Lamp", quantity: 1, price: 1500 }],
      statusHistory: [],
      save: async function () { return this; },
    };

    Order.findById = () => ({
      populate() { return this; },
      then(resolve) { return resolve(mockOrder); },
    });

    let savedReturn = null;
    Shipment.prototype.save = async function () {
      savedReturn = this;
      return this;
    };

    const retCtx = createMockReqRes({
      params: { orderId: mockOrder._id.toString() },
      body: {},
      user: { _id: new mongoose.Types.ObjectId(), role: "admin" },
    });
    await shippingController.createReturn(retCtx.req, retCtx.res);
    assert.strictEqual(retCtx.res.getStatusCode(), 201);
    assert.strictEqual(savedReturn.direction, "reverse");
    assert.strictEqual(savedReturn.waybillNumber, "REV-SR-9100");
    assert.strictEqual(mockOrder.returnStatus, "Approved");

    // Cancel shipment via AWB + Shiprocket Order ID
    const cancelShipment = {
      waybillNumber: "SR-CAN-1",
      shiprocketOrderId: 88123,
      status: "AWB Assigned",
      save: async function () { return this; },
    };
    Shipment.findOne = () => ({ sort: async () => cancelShipment });
    const canCtx = createMockReqRes({ params: { waybill: "SR-CAN-1" } });
    await shippingController.cancelOrder(canCtx.req, canCtx.res);
    assert.strictEqual(canCtx.res.getStatusCode(), 200);
    assert.strictEqual(cancelShipment.status, "Cancelled");
    assert.ok(calledEndpoints.some((u) => u.endsWith("/orders/cancel/shipment/awbs")));
    assert.ok(calledEndpoints.some((u) => u.endsWith("/orders/cancel")));
  });

  test("SR-10: trackOrder fetches live scans and caches them onto Shipment", async () => {
    process.env.SHIPROCKET_ENABLED = "true";
    process.env.SHIPROCKET_EMAIL = "api@lyzov.com";
    process.env.SHIPROCKET_PASSWORD = "secret";

    shiprocketService._fetch = async (url) => {
      if (url.endsWith("/auth/login")) return jsonResponse(200, { token: "tok" });
      if (url.includes("/courier/track/awb/SR-TRK-1")) {
        return jsonResponse(200, {
          tracking_data: {
            etd: "2026-12-19",
            track_url: "https://shiprocket.co/tracking/SR-TRK-1",
            shipment_track: [{ current_status: "In Transit", courier_name: "DTDC" }],
            shipment_track_activities: [
              { date: "2026-12-16 12:00", activity: "In Transit at Mumbai Hub", location: "Mumbai", "sr-status-label": "In Transit" },
            ],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const mockShipment = {
      waybillNumber: "SR-TRK-1",
      status: "Picked Up",
      scans: [],
      save: async function () { return this; },
    };
    Shipment.findOne = () => ({ sort: async () => mockShipment });

    const { req, res } = createMockReqRes({ params: { waybill: "SR-TRK-1" } });
    await shippingController.trackOrder(req, res);
    assert.strictEqual(res.getStatusCode(), 200);
    assert.strictEqual(res.getJson().data.currentStatus, "In Transit");
    assert.strictEqual(res.getJson().data.scans.length, 1);
    assert.strictEqual(mockShipment.scans.length, 1);
  });

  test("SR-11 & SR-12: trackingWebhook enforces x-api-key, maps RTO vs Delivered accurately, captures COD payment, and is idempotent", async () => {
    // 1. Production without secret -> 503
    process.env.NODE_ENV = "production";
    delete process.env.SHIPROCKET_WEBHOOK_SECRET;
    {
      const { req, res } = createMockReqRes({ body: { awb: "W1", current_status: "Delivered", current_status_id: 7 } });
      await shippingController.trackingWebhook(req, res);
      assert.strictEqual(res.getStatusCode(), 503);
    }

    // 2. Wrong x-api-key -> 401
    process.env.SHIPROCKET_WEBHOOK_SECRET = "sr-webhook-secret-123";
    {
      const { req, res } = createMockReqRes({
        headers: { "x-api-key": "wrong-secret" },
        body: { awb: "W1", current_status: "Delivered", current_status_id: 7 },
      });
      await shippingController.trackingWebhook(req, res);
      assert.strictEqual(res.getStatusCode(), 401);
    }

    // 3. Status normalization checks (including RTO Delivered vs Delivered)
    assert.strictEqual(shippingController.normalizeShiprocketStatus(1, "AWB Assigned"), "AWB Assigned");
    assert.strictEqual(shippingController.normalizeShiprocketStatus(17, "Out For Delivery"), "Out for Delivery");
    assert.strictEqual(shippingController.normalizeShiprocketStatus(10, "RTO Delivered"), "RTO Delivered");
    assert.strictEqual(shippingController.normalizeShiprocketStatus(null, "RTO Delivered"), "RTO Delivered");
    assert.strictEqual(shippingController.normalizeShiprocketStatus(7, "Delivered"), "Delivered");

    // 4. Forward COD Delivered captures payment + triggers SubOrder delivery + idempotent on duplicate
    let orderSaves = 0;
    const mockCodOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderNumber: "NC-COD-77",
      user: new mongoose.Types.ObjectId(),
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      isPaid: false,
      orderStatus: "processing",
      isDelivered: false,
      statusHistory: [],
      save: async function () {
        orderSaves += 1;
        return this;
      },
    };
    const mockShipment = {
      _id: new mongoose.Types.ObjectId(),
      order: mockCodOrder._id,
      direction: "forward",
      waybillNumber: "SR-COD-77",
      courierName: "Blue Dart",
      status: "In Transit",
      save: async function () { return this; },
    };

    Shipment.findOne = () => ({ sort: async () => mockShipment });
    Order.findById = async () => mockCodOrder;

    {
      const { req, res } = createMockReqRes({
        headers: { "x-api-key": "sr-webhook-secret-123" },
        body: {
          awb: "SR-COD-77",
          current_status: "Delivered",
          current_status_id: 7,
          current_timestamp: "2026-12-16 15:00:00",
        },
      });
      await shippingController.trackingWebhook(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(mockCodOrder.orderStatus, "delivered");
      assert.strictEqual(mockCodOrder.isDelivered, true);
      assert.strictEqual(mockCodOrder.isPaid, true);
      assert.strictEqual(mockCodOrder.paymentStatus, "captured");
      assert.strictEqual(orderSaves, 1);
    }

    // Duplicate Delivered webhook -> no-op
    {
      const { req, res } = createMockReqRes({
        headers: { "x-api-key": "sr-webhook-secret-123" },
        body: { awb: "SR-COD-77", current_status: "Delivered", current_status_id: 7 },
      });
      await shippingController.trackingWebhook(req, res);
      assert.strictEqual(res.getStatusCode(), 200);
      assert.strictEqual(res.getJson().data.duplicate, true);
      assert.strictEqual(orderSaves, 1);
    }
  });
});
