const mongoose = require("mongoose");

const scanSchema = new mongoose.Schema(
  {
    date: { type: String, default: "" },
    activity: { type: String, default: "" },
    location: { type: String, default: "" },
    status: { type: String, default: "" },
  },
  { _id: false }
);

const shipmentSchema = new mongoose.Schema(
  {
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      index: true,
    },
    subOrder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SubOrder",
      default: null,
      index: true,
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    direction: {
      type: String,
      enum: ["forward", "reverse"],
      default: "forward",
    },
    provider: {
      type: String,
      enum: ["shiprocket", "manual"],
      default: "shiprocket",
    },
    channelOrderId: {
      type: String,
      trim: true,
      default: "",
      index: true,
    },
    shiprocketOrderId: {
      type: Number,
      default: null,
      index: true,
    },
    shiprocketShipmentId: {
      type: Number,
      default: null,
      index: true,
    },
    waybillNumber: {
      type: String,
      trim: true,
      default: null,
    },
    courierCompanyId: {
      type: Number,
      default: null,
    },
    courierName: {
      type: String,
      trim: true,
      default: "Shiprocket",
    },
    courier: {
      type: String,
      trim: true,
      default: "shiprocket",
    },
    freightCharges: {
      type: Number,
      default: 0,
    },
    etd: {
      type: String,
      default: "",
    },
    pickupWarehouseName: {
      type: String,
      required: true,
      default: "Primary",
    },
    paymentMode: {
      type: String,
      enum: ["Prepaid", "COD", "Pickup", "Reverse"],
      default: "Prepaid",
    },
    dimensions: {
      weightKg: { type: Number, default: 0.5 },
      lengthCm: { type: Number, default: 20 },
      breadthCm: { type: Number, default: 15 },
      heightCm: { type: Number, default: 10 },
    },
    pickupRequestId: {
      type: String,
      default: "",
    },
    pickupScheduledDate: {
      type: String,
      default: "",
    },
    pickupTokenNumber: {
      type: String,
      default: "",
    },
    labelUrl: {
      type: String,
      default: "",
    },
    invoiceUrl: {
      type: String,
      default: "",
    },
    manifestUrl: {
      type: String,
      default: "",
    },
    trackingUrl: {
      type: String,
      default: "",
    },
    status: {
      type: String,
      enum: [
        "Created",
        "AWB Assigned",
        "Pickup Scheduled",
        "Manifested",
        "Pending",
        "Open",
        "Scheduled",
        "Picked Up",
        "In Transit",
        "Out for Delivery",
        "NDR",
        "Delivered",
        "RTO Initiated",
        "RTO Delivered",
        "RTO",
        "Returned",
        "Cancelled",
      ],
      default: "Created",
    },
    rawStatusId: {
      type: Number,
      default: null,
    },
    rawStatusText: {
      type: String,
      default: "",
    },
    lastWebhookEventHash: {
      type: String,
      default: "",
    },
    scans: [scanSchema],
    isTest: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

// Partial unique index allows saving Created shipments before AWB assignment without duplicate null errors.
shipmentSchema.index(
  { waybillNumber: 1 },
  { unique: true, partialFilterExpression: { waybillNumber: { $type: "string", $gt: "" } } }
);

module.exports = mongoose.model("Shipment", shipmentSchema);
