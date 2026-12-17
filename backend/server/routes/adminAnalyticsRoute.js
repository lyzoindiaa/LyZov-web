const express = require("express");
const router = express.Router();

const {
  getDashboardStats,
  getRevenueByDay,
  getOrdersByStatus,
  getRecentOrders,
} = require("../controllers/adminAnalytics.controller");
const { getReport, exportReportCsv } = require("../controllers/reportsController");

const { protect, authorize } = require("../middleware/authMiddleware");

// ✅ Accessible by seller & admin
router.get("/stats", protect, authorize("seller"), getDashboardStats);
router.get("/revenue", protect, authorize("seller"), getRevenueByDay);
router.get("/orders-status", protect, authorize("seller"), getOrdersByStatus);
router.get("/recent-orders", protect, authorize("seller"), getRecentOrders);
router.get("/reports", protect, authorize("seller"), getReport);
router.get("/reports/export", protect, authorize("seller"), exportReportCsv);

module.exports = router;
