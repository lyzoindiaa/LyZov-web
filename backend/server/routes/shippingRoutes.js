const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const shippingController = require("../controllers/shippingController");
const { protect, authorize } = require("../middleware/authMiddleware");

// NOTE: Live Shiprocket dispatch is controlled by SHIPROCKET_ENABLED=true + SHIPROCKET_EMAIL + SHIPROCKET_PASSWORD.
// When disabled, endpoints provide resilient offline/simulated responses so order management runs uninterrupted.

const publicShippingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test" || process.env.NODE_ENV === "development",
});

// Public pincode serviceability & courier rate estimation
router.get("/pincode/:pincode", publicShippingLimiter, shippingController.checkPincode);
router.post("/serviceability", publicShippingLimiter, shippingController.checkServiceability);
router.post("/estimate", publicShippingLimiter, shippingController.estimateRates);

// Order manifestation, AWB assignment & pickup scheduling (Seller/Admin)
router.post("/order/:orderId", protect, authorize("seller", "admin"), shippingController.createOrder);
router.post("/awb/:shipmentId", protect, authorize("seller", "admin"), shippingController.assignAwb);
router.post("/pickup-request", protect, authorize("seller", "admin"), shippingController.createPickupRequest);

// Printable PDFs: Shipping Label, Tax Invoice, Handover Manifest (Seller/Admin)
router.get("/label/:waybill", protect, authorize("seller", "admin"), shippingController.getPackingSlip);
router.get("/invoice/:identifier", protect, authorize("seller", "admin"), shippingController.generateInvoice);
router.post("/manifest", protect, authorize("seller", "admin"), shippingController.generateManifest);

// Reverse returns, cancellations & pickup location onboarding (Seller/Admin)
router.post("/return/:orderId", protect, authorize("seller", "admin"), shippingController.createReturn);
router.post("/cancel/:waybill", protect, authorize("seller", "admin"), shippingController.cancelOrder);
router.post("/pickup-location", protect, authorize("seller", "admin"), shippingController.registerPickupLocation);

// Live tracking & status reconciliation
router.get("/track/:waybill", publicShippingLimiter, shippingController.trackOrder);
router.post("/sync/:identifier", protect, authorize("seller", "admin"), shippingController.syncShipmentStatus);

// Shiprocket tracking webhook (Authenticated via x-api-key)
router.post("/webhook", shippingController.trackingWebhook);

module.exports = router;
