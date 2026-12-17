const mongoose = require("mongoose");
const SiteSettings = require("../models/SiteSettings");
const { encrypt, decrypt } = require("../utils/encryption");

const TOKEN_TTL_MS = 234 * 60 * 60 * 1000; // 234 hours (6h buffer before Shiprocket's 240h expiry)
const REQUEST_TIMEOUT_MS = 12000;

class ShiprocketService {
  constructor() {
    this._token = null;
    this._tokenExpiresAt = 0;
    this._loginPromise = null;
    this._fetch = typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null;
  }

  get baseUrl() {
    return (process.env.SHIPROCKET_BASE_URL || "https://apiv2.shiprocket.in/v1/external").replace(/\/+$/, "");
  }

  get defaultPickupLocation() {
    return process.env.SHIPROCKET_PICKUP_LOCATION || "Primary";
  }

  get defaultWarehousePincode() {
    return process.env.SHIPROCKET_WAREHOUSE_PINCODE || "110001";
  }

  get defaultWeightKg() {
    return Number(process.env.SHIPROCKET_DEFAULT_WEIGHT_KG) || 0.5;
  }

  get defaultLengthCm() {
    return Number(process.env.SHIPROCKET_DEFAULT_LENGTH_CM) || 20;
  }

  get defaultBreadthCm() {
    return Number(process.env.SHIPROCKET_DEFAULT_BREADTH_CM) || 15;
  }

  get defaultHeightCm() {
    return Number(process.env.SHIPROCKET_DEFAULT_HEIGHT_CM) || 10;
  }

  /**
   * Returns true only when live Shiprocket API calls are enabled and API User credentials exist.
   */
  isEnabled() {
    return (
      String(process.env.SHIPROCKET_ENABLED || "").toLowerCase() === "true" &&
      Boolean(process.env.SHIPROCKET_EMAIL) &&
      Boolean(process.env.SHIPROCKET_PASSWORD)
    );
  }

  isAutoShipEnabled() {
    return String(process.env.SHIPROCKET_AUTO_SHIP ?? "true").toLowerCase() !== "false";
  }

  isAutoPickupEnabled() {
    return String(process.env.SHIPROCKET_AUTO_PICKUP ?? "true").toLowerCase() !== "false";
  }

  async clearTokenCache() {
    this._token = null;
    this._tokenExpiresAt = 0;

    if (mongoose.connection?.readyState === 1) {
      await SiteSettings.findOneAndUpdate(
        {},
        { $set: { shiprocketAuth: { encryptedToken: "", expiresAt: null } } }
      ).catch(() => {});
    }
  }

  async getToken() {
    const now = Date.now();
    if (this._token && now < this._tokenExpiresAt - 60_000) {
      return this._token;
    }

    if (mongoose.connection?.readyState === 1) {
      try {
        const settings = await SiteSettings.findOne()
          .select("+shiprocketAuth.encryptedToken +shiprocketAuth.expiresAt")
          .lean();
        const encryptedToken = settings?.shiprocketAuth?.encryptedToken;
        const expiresAtMs = settings?.shiprocketAuth?.expiresAt
          ? new Date(settings.shiprocketAuth.expiresAt).getTime()
          : 0;
        if (encryptedToken && expiresAtMs > now + 60_000) {
          const decrypted = decrypt(encryptedToken);
          if (decrypted) {
            this._token = decrypted;
            this._tokenExpiresAt = expiresAtMs;
            return decrypted;
          }
        }
      } catch (err) {
        console.warn("[Shiprocket] Could not read cached token from MongoDB:", err.message);
      }
    }

    return this.authenticate(false);
  }

  async authenticate(force = false) {
    if (!force && this._token && Date.now() < this._tokenExpiresAt - 60_000) {
      return this._token;
    }

    if (this._loginPromise && !force) {
      return this._loginPromise;
    }

    const email = process.env.SHIPROCKET_EMAIL;
    const password = process.env.SHIPROCKET_PASSWORD;
    if (!email || !password) {
      const err = new Error("Shiprocket credentials (SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD) are not configured");
      err.status = 500;
      throw err;
    }

    const loginTask = (async () => {
      const data = await this._request("POST", "/auth/login", {
        body: { email, password },
        auth: false,
        retryOn401: false,
      });

      if (!data?.token) {
        const err = new Error(data?.message || "Shiprocket authentication failed: no token returned");
        err.status = 401;
        err.response = { status: 401, data };
        throw err;
      }

      const expiresAt = Date.now() + TOKEN_TTL_MS;
      this._token = data.token;
      this._tokenExpiresAt = expiresAt;

      if (mongoose.connection?.readyState === 1) {
        await SiteSettings.findOneAndUpdate(
          {},
          {
            $set: {
              shiprocketAuth: {
                encryptedToken: encrypt(data.token),
                expiresAt: new Date(expiresAt),
              },
            },
          },
          { upsert: true }
        ).catch((dbErr) => {
          console.warn("[Shiprocket] Failed to persist token cache:", dbErr.message);
        });
      }

      return data.token;
    })();

    this._loginPromise = loginTask;
    try {
      return await loginTask;
    } finally {
      if (this._loginPromise === loginTask) {
        this._loginPromise = null;
      }
    }
  }

  async _request(method, endpointPath, { params, body, auth = true, retryOn401 = true } = {}) {
    if (typeof this._fetch !== "function") {
      throw new Error("Global fetch API is unavailable in this Node runtime");
    }

    const cleanPath = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
    let url = `${this.baseUrl}${cleanPath}`;

    if (params && typeof params === "object") {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== "") {
          qs.append(key, String(value));
        }
      }
      const queryStr = qs.toString();
      if (queryStr) {
        url += (url.includes("?") ? "&" : "?") + queryStr;
      }
    }

    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    if (auth) {
      const token = await this.getToken();
      headers.Authorization = `Bearer ${token}`;
    }

    const fetchOptions = {
      method: method.toUpperCase(),
      headers,
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        : undefined,
    };

    if (body !== undefined && !["GET", "HEAD"].includes(fetchOptions.method)) {
      fetchOptions.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await this._fetch(url, fetchOptions);
    } catch (networkErr) {
      if (networkErr.name === "TimeoutError" || networkErr.name === "AbortError") {
        networkErr.code = networkErr.code || "ETIMEDOUT";
      }
      throw networkErr;
    }

    const rawText = await response.text();
    let parsedData = null;
    if (rawText) {
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { raw: rawText };
      }
    }

    if ((response.status === 401 || response.status === 498) && auth && retryOn401) {
      await this.clearTokenCache();
      await this.authenticate(true);
      return this._request(method, endpointPath, { params, body, auth, retryOn401: false });
    }

    if (!response.ok) {
      const detailMsg =
        parsedData?.message ||
        (parsedData?.errors ? JSON.stringify(parsedData.errors) : "") ||
        `Shiprocket HTTP ${response.status}`;
      const error = new Error(detailMsg);
      error.status = response.status;
      error.response = { status: response.status, data: parsedData };
      throw error;
    }

    return parsedData;
  }

  _parseWeightKg(rawWeight) {
    if (typeof rawWeight === "number" && Number.isFinite(rawWeight) && rawWeight > 0) {
      return rawWeight > 25 ? rawWeight / 1000 : rawWeight;
    }
    const str = String(rawWeight || "").trim().toLowerCase();
    if (!str) return null;
    const numMatch = str.match(/\d+(\.\d+)?/);
    if (!numMatch) return null;
    const val = parseFloat(numMatch[0]);
    if (!Number.isFinite(val) || val <= 0) return null;
    if (str.includes("kg")) return val;
    if (str.includes("g")) return val / 1000;
    return val > 25 ? val / 1000 : val;
  }

  _parseDimensionCm(rawDim) {
    if (typeof rawDim === "number" && Number.isFinite(rawDim) && rawDim > 0) {
      return rawDim;
    }
    const str = String(rawDim || "").trim();
    if (!str) return null;
    const numMatch = str.match(/\d+(\.\d+)?/);
    if (!numMatch) return null;
    const val = parseFloat(numMatch[0]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  extractPackageMetrics(order, overrides = {}) {
    const items = Array.isArray(order?.items) ? order.items : [];
    let derivedWeightKg = 0;
    let maxL = 0;
    let maxB = 0;
    let sumH = 0;

    for (const item of items) {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const prod = item.product && typeof item.product === "object" ? item.product : null;
      const itemWeight = this._parseWeightKg(item.weight || prod?.weight);
      if (itemWeight) {
        derivedWeightKg += itemWeight * qty;
      }

      const l = this._parseDimensionCm(item.length || prod?.packagingSizeLength || prod?.productSizeLength);
      const b = this._parseDimensionCm(item.breadth || prod?.packagingSizeWidth || prod?.productSizeWidth);
      const h = this._parseDimensionCm(item.height || prod?.packagingSizeHeight || prod?.productSizeHeight);
      if (l) maxL = Math.max(maxL, l);
      if (b) maxB = Math.max(maxB, b);
      if (h) sumH += h * qty;
    }

    const explicitWeightKg =
      overrides.weightKg !== undefined && overrides.weightKg !== null && overrides.weightKg !== ""
        ? Number(overrides.weightKg)
        : overrides.weightGrams
        ? Number(overrides.weightGrams) / 1000
        : overrides.weight
        ? this._parseWeightKg(overrides.weight)
        : null;

    const weightKg = Math.max(
      0.1,
      Number((explicitWeightKg || derivedWeightKg || this.defaultWeightKg).toFixed(2))
    );
    const lengthCm = Math.max(1, Number(overrides.lengthCm || overrides.length || maxL || this.defaultLengthCm));
    const breadthCm = Math.max(1, Number(overrides.breadthCm || overrides.breadth || maxB || this.defaultBreadthCm));
    const heightCm = Math.max(1, Number(overrides.heightCm || overrides.height || sumH || this.defaultHeightCm));

    return { weightKg, lengthCm, breadthCm, heightCm };
  }

  splitCustomerName(fullName = "Customer") {
    const parts = String(fullName || "Customer").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return { firstName: "Customer", lastName: "Buyer" };
    if (parts.length === 1) return { firstName: parts[0], lastName: "." };
    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(" "),
    };
  }

  sanitizeIndianPhone(phone) {
    const digits = String(phone || "").replace(/\D/g, "");
    if (digits.length >= 10) return digits.slice(-10);
    return digits.padStart(10, "9");
  }

  formatOrderDate(dateInput) {
    const d = dateInput ? new Date(dateInput) : new Date();
    const valid = Number.isNaN(d.getTime()) ? new Date() : d;
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(valid);
      const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      const hour = map.hour === "24" ? "00" : map.hour;
      return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}`;
    } catch {
      const pad = (n) => String(n).padStart(2, "0");
      return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())} ${pad(valid.getHours())}:${pad(valid.getMinutes())}`;
    }
  }

  _buildOrderItems(order, { minSellingPrice = 0 } = {}) {
    const items = Array.isArray(order?.items) ? order.items : [];
    if (items.length === 0) {
      return [
        {
          name: "LyZov Order Item",
          sku: "LYZ-ITEM-1",
          units: 1,
          selling_price: Math.max(minSellingPrice, Number(order?.totalPrice) || 1),
          discount: 0,
          tax: "",
          hsn: "",
        },
      ];
    }

    return items.map((item, idx) => {
      const prod = item.product && typeof item.product === "object" ? item.product : null;
      const sku = item.sku || prod?.sku || prod?.lyId || `LYZ-${idx + 1}`;
      const hsn = item.hsnNumber || prod?.hsnNumber || "";
      const sellingPrice = Math.max(minSellingPrice, Number(item.price) || 0);
      return {
        name: String(item.name || item.title || prod?.title || "LyZov Product").slice(0, 150),
        sku: String(sku).slice(0, 50),
        units: Math.max(1, Number(item.quantity) || 1),
        selling_price: sellingPrice,
        discount: 0,
        tax: "",
        hsn: hsn ? String(hsn) : "",
      };
    });
  }

  /**
   * Builds a Shiprocket `/orders/create/adhoc` compliant payload from a LyZov Order or SubOrder.
   */
  buildForwardOrderPayload(order, options = {}) {
    const addr = order?.shippingAddress || {};
    const { firstName, lastName } = this.splitCustomerName(addr.fullName || order?.user?.name || "Customer");
    const metrics = this.extractPackageMetrics(order, options);
    const isAlreadyPaidOrZero =
      Boolean(order?.isPaid) || (order?.totalPrice !== undefined && Number(order.totalPrice) <= 0);
    const paymentMode =
      options.paymentMode ||
      (order?.paymentMethod === "cod" && !isAlreadyPaidOrZero ? "COD" : "Prepaid");
    const normalizedPayment = String(paymentMode).toLowerCase() === "cod" ? "COD" : "Prepaid";

    const orderItems = this._buildOrderItems(order);
    const fallbackSubTotal = orderItems.reduce(
      (sum, it) => sum + (Number(it.selling_price) || 0) * (Number(it.units) || 1),
      0
    );
    const taxAmount = Math.max(0, Number(order?.taxPrice) || 0);
    const baseSubTotal = Number(order?.itemsPrice) > 0 ? Number(order.itemsPrice) : fallbackSubTotal;
    const subTotal = Math.round((baseSubTotal + taxAmount) * 100) / 100;

    return {
      order_id: String(options.channelOrderId || order?.subOrderNumber || order?.orderNumber || order?._id),
      order_date: this.formatOrderDate(order?.createdAt),
      pickup_location: options.pickupLocation || options.pickupWarehouse || this.defaultPickupLocation,
      comment: options.comment || `LyZov Order ${order?.orderNumber || ""}`.trim(),
      billing_customer_name: firstName,
      billing_last_name: lastName,
      billing_address: String(addr.addressLine1 || "Address").trim(),
      billing_address_2: String(addr.addressLine2 || "").trim(),
      billing_city: String(addr.city || "").trim(),
      billing_pincode: String(addr.postalCode || "").trim(),
      billing_state: String(addr.state || "").trim(),
      billing_country: String(addr.country || "India").trim(),
      billing_email: String(options.customerEmail || order?.user?.email || addr.email || "orders@lyzov.com").trim(),
      billing_phone: this.sanitizeIndianPhone(addr.phone || order?.user?.phone),
      shipping_is_billing: true,
      order_items: orderItems,
      payment_method: normalizedPayment,
      shipping_charges: Number(order?.shippingPrice) || 0,
      giftwrap_charges: 0,
      transaction_charges: 0,
      total_discount: Number(order?.discountAmount) || 0,
      sub_total: Math.max(1, Number(subTotal) || 1),
      length: metrics.lengthCm,
      breadth: metrics.breadthCm,
      height: metrics.heightCm,
      weight: metrics.weightKg,
    };
  }

  /**
   * Builds a Shiprocket `/orders/create/return` payload.
   * Convention: pickup_* is the CUSTOMER address; shipping_* is the SELLER / WAREHOUSE address.
   */
  buildReturnOrderPayload(order, options = {}) {
    const customerAddr = order?.shippingAddress || {};
    const customerName = this.splitCustomerName(customerAddr.fullName || order?.user?.name || "Customer");
    const warehouseName = this.splitCustomerName(
      options.warehouseContactName || options.sellerBusinessName || "LyZov Returns Desk"
    );
    const metrics = this.extractPackageMetrics(order, options);

    const orderItems = this._buildOrderItems(order, { minSellingPrice: 1 });
    const subTotal =
      Number(order?.itemsPrice || order?.totalPrice) ||
      orderItems.reduce((sum, it) => sum + it.selling_price * it.units, 0) ||
      1;

    return {
      order_id: String(options.returnOrderId || `${order?.subOrderNumber || order?.orderNumber || order?._id}-RET`),
      order_date: this.formatOrderDate(new Date()),
      channel_id: options.channelId || "",
      pickup_customer_name: customerName.firstName,
      pickup_last_name: customerName.lastName,
      company_name: "",
      pickup_address: String(customerAddr.addressLine1 || "Customer Address").trim(),
      pickup_address_2: String(customerAddr.addressLine2 || "").trim(),
      pickup_city: String(customerAddr.city || "").trim(),
      pickup_state: String(customerAddr.state || "").trim(),
      pickup_country: String(customerAddr.country || "India").trim(),
      pickup_pincode: String(customerAddr.postalCode || "").trim(),
      pickup_email: String(options.customerEmail || order?.user?.email || customerAddr.email || "orders@lyzov.com").trim(),
      pickup_phone: this.sanitizeIndianPhone(customerAddr.phone || order?.user?.phone),
      pickup_isd_code: "91",
      shipping_customer_name: warehouseName.firstName,
      shipping_last_name: warehouseName.lastName,
      shipping_address: String(
        options.warehouseAddressLine1 || process.env.SHIPROCKET_WAREHOUSE_ADDRESS || "LyZov Fulfillment Center"
      ).trim(),
      shipping_address_2: String(options.warehouseAddressLine2 || "").trim(),
      shipping_city: String(options.warehouseCity || process.env.SHIPROCKET_WAREHOUSE_CITY || "New Delhi").trim(),
      shipping_state: String(options.warehouseState || process.env.SHIPROCKET_WAREHOUSE_STATE || "Delhi").trim(),
      shipping_country: "India",
      shipping_pincode: String(options.warehousePincode || this.defaultWarehousePincode).trim(),
      shipping_email: String(
        options.warehouseEmail || process.env.SHIPROCKET_WAREHOUSE_EMAIL || "support@lyzov.com"
      ).trim(),
      shipping_phone: this.sanitizeIndianPhone(
        options.warehousePhone || process.env.SHIPROCKET_WAREHOUSE_PHONE || "9999999999"
      ),
      order_items: orderItems,
      payment_method: "Prepaid",
      total_discount: 0,
      sub_total: Math.max(1, Number(subTotal)),
      length: metrics.lengthCm,
      breadth: metrics.breadthCm,
      height: metrics.heightCm,
      weight: metrics.weightKg,
    };
  }

  _normalizeServiceabilityResponse(raw, codChecked) {
    const companies = raw?.data?.available_courier_companies || [];
    const couriers = companies
      .map((c) => ({
        courierCompanyId: c.courier_company_id,
        courierName: c.courier_name,
        rate: Number(c.rate ?? c.freight_charge ?? 0),
        codCharges: Number(c.cod_charges ?? 0),
        codAvailable:
          c.cod !== undefined && c.cod !== null ? Number(c.cod) === 1 : Boolean(codChecked),
        estimatedDays: String(c.estimated_delivery_days || ""),
        etd: c.etd || "",
        isSurface: Number(c.is_surface) === 1,
        rating: Number(c.rating || 0),
        recommendedScore: Number(c.rank || 0),
      }))
      .sort((a, b) => a.rate - b.rate);

    const recommendedId = raw?.data?.recommended_courier_company_id;
    const recommendedCourier =
      couriers.find((c) => c.courierCompanyId === recommendedId) || couriers[0] || null;
    const cheapestCourier = couriers[0] || null;
    const fastestCourier =
      [...couriers].sort(
        (a, b) => (parseInt(a.estimatedDays, 10) || 99) - (parseInt(b.estimatedDays, 10) || 99)
      )[0] || null;

    return {
      serviceable: couriers.length > 0,
      couriers,
      recommendedCourier,
      cheapestCourier,
      fastestCourier,
      minRate: cheapestCourier ? cheapestCourier.rate : 0,
      estimatedDeliveryDate: fastestCourier?.etd || recommendedCourier?.etd || "",
      estimatedDays: fastestCourier?.estimatedDays || recommendedCourier?.estimatedDays || "",
      codAvailable: couriers.some((c) => c.codAvailable),
      raw,
    };
  }

  async checkServiceability({
    pickupPostcode,
    deliveryPostcode,
    weightKg = 0.5,
    cod = 0,
    declaredValue = 500,
    isReturn = 0,
    lengthCm,
    breadthCm,
    heightCm,
  }) {
    const params = {
      pickup_postcode: String(pickupPostcode || this.defaultWarehousePincode).trim(),
      delivery_postcode: String(deliveryPostcode || "").trim(),
      weight: Number(weightKg) || this.defaultWeightKg,
      cod: Number(cod) ? 1 : 0,
      declared_value: Number(declaredValue) || 500,
    };
    if (isReturn) params.is_return = 1;
    if (lengthCm) params.length = Number(lengthCm);
    if (breadthCm) params.breadth = Number(breadthCm);
    if (heightCm) params.height = Number(heightCm);

    const raw = await this._request("GET", "/courier/serviceability/", { params });
    return this._normalizeServiceabilityResponse(raw, Boolean(params.cod));
  }

  async checkPincodeServiceability(pincode, options = {}) {
    const codResult = await this.checkServiceability({
      pickupPostcode: options.pickupPostcode || this.defaultWarehousePincode,
      deliveryPostcode: pincode,
      weightKg: options.weightKg || this.defaultWeightKg,
      cod: 1,
      declaredValue: options.declaredValue || 500,
    });

    if (codResult.serviceable && codResult.codAvailable) {
      return { ...codResult, codAvailable: true };
    }

    // Fallback check for prepaid-only pincodes where COD is unavailable
    const prepaidResult = await this.checkServiceability({
      pickupPostcode: options.pickupPostcode || this.defaultWarehousePincode,
      deliveryPostcode: pincode,
      weightKg: options.weightKg || this.defaultWeightKg,
      cod: 0,
      declaredValue: options.declaredValue || 500,
    });

    return { ...prepaidResult, codAvailable: false };
  }

  async createAdhocOrder(orderPayload) {
    return this._request("POST", "/orders/create/adhoc", { body: orderPayload });
  }

  async assignAwb({ shipmentId, courierId, status }) {
    const body = { shipment_id: Number(shipmentId) };
    if (courierId) body.courier_id = Number(courierId);
    if (status) body.status = status;
    return this._request("POST", "/courier/assign/awb", { body });
  }

  async generatePickup(shipmentIds) {
    const ids = (Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds]).map(Number).filter(Boolean);
    return this._request("POST", "/courier/generate/pickup", {
      body: { shipment_id: ids },
    });
  }

  async generateLabel(shipmentIds) {
    const ids = (Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds]).map(Number).filter(Boolean);
    return this._request("POST", "/courier/generate/label", {
      body: { shipment_id: ids },
    });
  }

  async generateInvoice(shiprocketOrderIds) {
    const ids = (Array.isArray(shiprocketOrderIds) ? shiprocketOrderIds : [shiprocketOrderIds])
      .map(Number)
      .filter(Boolean);
    return this._request("POST", "/orders/print/invoice", {
      body: { ids },
    });
  }

  async generateManifest(shipmentIds) {
    const ids = (Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds]).map(Number).filter(Boolean);
    return this._request("POST", "/manifests/generate", {
      body: { shipment_id: ids },
    });
  }

  async printManifest(shiprocketOrderIds) {
    const ids = (Array.isArray(shiprocketOrderIds) ? shiprocketOrderIds : [shiprocketOrderIds])
      .map(Number)
      .filter(Boolean);
    return this._request("POST", "/manifests/print", {
      body: { order_ids: ids },
    });
  }

  async createReturnOrder(returnPayload) {
    return this._request("POST", "/orders/create/return", { body: returnPayload });
  }

  async cancelShipmentAwbs(awbs) {
    const list = (Array.isArray(awbs) ? awbs : [awbs]).map((a) => String(a).trim()).filter(Boolean);
    return this._request("POST", "/orders/cancel/shipment/awbs", {
      body: { awbs: list },
    });
  }

  async cancelOrders(shiprocketOrderIds) {
    const ids = (Array.isArray(shiprocketOrderIds) ? shiprocketOrderIds : [shiprocketOrderIds])
      .map(Number)
      .filter(Boolean);
    return this._request("POST", "/orders/cancel", {
      body: { ids },
    });
  }

  async trackByAwb(awb) {
    return this._request("GET", `/courier/track/awb/${encodeURIComponent(awb)}`);
  }

  async trackByShipmentId(shipmentId) {
    return this._request("GET", `/courier/track/shipment/${encodeURIComponent(shipmentId)}`);
  }

  async trackByOrderId(orderId, channelId) {
    return this._request("GET", "/courier/track", {
      params: { order_id: orderId, channel_id: channelId },
    });
  }

  async addPickupLocation(locationPayload) {
    return this._request("POST", "/settings/company/addpickup", { body: locationPayload });
  }
}

const instance = new ShiprocketService();
instance.ShiprocketService = ShiprocketService;
module.exports = instance;
