import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FileSpreadsheet,
  Download,
  RefreshCw,
  IndianRupee,
  RotateCcw,
  Truck,
  Package,
  Search,
  AlertTriangle,
  Calendar,
} from "lucide-react";
import { adminService } from "../../services/adminService";
import { formatCurrency } from "../../utils/formatters";
import Badge from "../../components/ui/Badge";

const REPORT_TABS = [
  { key: "sales", label: "Sales & GST", icon: IndianRupee },
  { key: "cancellations", label: "Cancellations, Returns & Refunds", icon: RotateCcw },
  { key: "shipping", label: "Shiprocket Logistics", icon: Truck },
  { key: "inventory", label: "Products & Inventory", icon: Package },
];

const DATE_PRESETS = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 Days" },
  { key: "30d", label: "Last 30 Days" },
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "all", label: "All Time" },
  { key: "custom", label: "Custom Range" },
];

const STATUS_TONES = {
  pending: "warning",
  processing: "gold",
  shipped: "neutral",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
  Delivered: "success",
  Returned: "success",
  "In Stock": "success",
  "Low Stock": "warning",
  "Out of Stock": "danger",
  "RTO Initiated": "danger",
  "RTO Delivered": "danger",
  NDR: "warning",
  Cancelled: "danger",
  Created: "warning",
};

const KpiCard = ({ label, value, sub, highlight = "default" }) => {
  const accentStyle =
    highlight === "danger"
      ? "border-red-200 bg-red-50/60 dark:border-red-900/50 dark:bg-red-950/25"
      : highlight === "warning"
      ? "border-amber-200 bg-amber-50/60 dark:border-amber-900/50 dark:bg-amber-950/25"
      : highlight === "success"
      ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/25"
      : "border-hairline dark:border-hairline-dark";

  return (
    <div className={`card-surface rounded-2xl border p-4 flex flex-col gap-1 ${accentStyle}`}>
      <span className="text-[11px] font-bold uppercase tracking-wider text-stone">{label}</span>
      <span className="text-xl font-extrabold tabular-nums text-[var(--ink)]">{value}</span>
      {sub && <span className="text-xs text-stone">{sub}</span>}
    </div>
  );
};

const CURRENCY_KEYS = new Set([
  "itemsPrice",
  "discountAmount",
  "taxPrice",
  "shippingPrice",
  "totalPrice",
  "refundAmount",
  "sellingPrice",
  "revenue",
]);

const AdminReportsPage = () => {
  const { pathname } = useLocation();
  const ordersBasePath = pathname.startsWith("/admin") ? "/admin/orders" : "/seller/orders";
  const [activeTab, setActiveTab] = useState("sales");
  const [preset, setPreset] = useState("30d");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("all");
  const [orderStatus, setOrderStatus] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [report, setReport] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const queryParams = useMemo(() => {
    const p = {
      type: activeTab,
      preset,
      paymentMethod,
      orderStatus,
    };
    if (preset === "custom") {
      if (fromDate) p.from = fromDate;
      if (toDate) p.to = toDate;
    }
    return p;
  }, [activeTab, preset, fromDate, toDate, paymentMethod, orderStatus]);

  const loadReport = async () => {
    try {
      setIsLoading(true);
      const res = await adminService.getReport(queryParams);
      setReport(res?.data || null);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load report");
      setReport(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (preset === "custom" && !fromDate && !toDate) return;
    loadReport();
  }, [queryParams]);

  const handleDownloadCsv = async () => {
    try {
      setIsExporting(true);
      const res = await adminService.exportReportCsv(queryParams);
      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute("download", `lyzov-${activeTab}-report-${stamp}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success("CSV report downloaded!");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to export CSV");
    } finally {
      setIsExporting(false);
    }
  };

  const filteredRows = useMemo(() => {
    const rows = report?.rows || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      Object.values(row).some((val) => String(val ?? "").toLowerCase().includes(q))
    );
  }, [report, searchQuery]);

  const summary = report?.summary || {};
  const columns = report?.columns || [];

  return (
    <div className="flex flex-col gap-6 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet size={24} className="text-[var(--accent)]" />
            <h1 className="font-display text-2xl sm:text-3xl tracking-tightest">Reports &amp; Exports</h1>
          </div>
          <p className="mt-1 text-sm text-stone">
            Sales, GST, Cancellations, RTO, Refunds, Shiprocket Logistics, and Inventory reports with 1-click CSV export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadReport}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:opacity-85 disabled:opacity-50"
          >
            <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={isExporting || isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 shadow-sm"
          >
            <Download size={14} />
            {isExporting ? "Exporting..." : "Download CSV"}
          </button>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-hairline pb-3 dark:border-hairline-dark">
        {REPORT_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setActiveTab(tab.key);
                setSearchQuery("");
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
                active
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "border border-border bg-[var(--surface)] text-stone hover:text-[var(--ink)]"
              }`}
            >
              <Icon size={14} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Filter Bar */}
      <div className="card-surface rounded-2xl border border-hairline p-4 dark:border-hairline-dark flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-stone mb-1">
            <Calendar size={11} className="inline mr-1" />
            Date Range
          </label>
          <select
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            className="rounded-lg border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] outline-none"
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        {preset === "custom" && (
          <>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-stone mb-1">From</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-lg border border-border bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-stone mb-1">To</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-lg border border-border bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] outline-none"
              />
            </div>
          </>
        )}

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-stone mb-1">
            Payment Method
          </label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="rounded-lg border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] outline-none"
          >
            <option value="all">All Payments</option>
            <option value="razorpay">Razorpay (Online)</option>
            <option value="cod">Cash on Delivery (COD)</option>
          </select>
        </div>

        {(activeTab === "sales" || activeTab === "cancellations") && (
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-stone mb-1">
              Order Status
            </label>
            <select
              value={orderStatus}
              onChange={(e) => setOrderStatus(e.target.value)}
              className="rounded-lg border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="processing">Processing</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>
        )}

        <div className="flex-1 min-w-[200px]">
          <label className="block text-[10px] font-bold uppercase tracking-wider text-stone mb-1">
            Quick Search Table
          </label>
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Order #, AWB, Customer, SKU, UTR..."
              className="w-full rounded-lg border border-border bg-[var(--bg-subtle)] pl-8 pr-3 py-2 text-xs text-[var(--ink)] outline-none"
            />
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      {isLoading ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton h-24 w-full rounded-2xl" />
          ))}
        </div>
      ) : activeTab === "sales" ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard
            label="Net Revenue"
            value={formatCurrency(summary.netRevenue || 0)}
            sub={`${summary.activeOrders || 0} active / ${summary.totalOrders || 0} total orders`}
            highlight="success"
          />
          <KpiCard
            label="Gross Sales & Discounts"
            value={formatCurrency(summary.grossSales || 0)}
            sub={`Discounts: -${formatCurrency(summary.totalDiscounts || 0)} · AOV: ${formatCurrency(summary.aov || 0)}`}
          />
          <KpiCard
            label="GST & Shipping Collected"
            value={formatCurrency(summary.totalTax || 0)}
            sub={`Shipping: ${formatCurrency(summary.totalShipping || 0)}`}
          />
          <KpiCard
            label="Payment Split"
            value={`${formatCurrency(summary.razorpayRevenue || 0)} Online`}
            sub={`Razorpay (${summary.razorpayCount || 0}) · COD: ${formatCurrency(summary.codRevenue || 0)} (${summary.codCount || 0})`}
          />
        </div>
      ) : activeTab === "cancellations" ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard
            label="Total Refunded"
            value={formatCurrency(summary.totalRefunded || 0)}
            sub={`Razorpay: ${formatCurrency(summary.razorpayRefunded || 0)} · COD UTR: ${formatCurrency(summary.codRefunded || 0)}`}
            highlight="success"
          />
          <KpiCard
            label="Pre-Ship Cancellations"
            value={summary.preShipCancelledCount || 0}
            sub={`Value: ${formatCurrency(summary.preShipCancelledValue || 0)}`}
          />
          <KpiCard
            label="RTO Orders"
            value={summary.rtoCount || 0}
            sub={`RTO Rate: ${summary.rtoRatePercent || 0}% · Value: ${formatCurrency(summary.rtoValue || 0)}`}
            highlight={(summary.rtoCount || 0) > 0 ? "warning" : "default"}
          />
          <KpiCard
            label="Pending Refunds"
            value={summary.pendingRefundsCount || 0}
            sub={`Returns: ${(summary.returnBreakdown?.Requested || 0)} req · ${(summary.returnBreakdown?.Returned || 0)} at WH`}
            highlight={(summary.pendingRefundsCount || 0) > 0 ? "danger" : "default"}
          />
        </div>
      ) : activeTab === "shipping" ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard
              label="Total Shipments"
              value={summary.totalShipments || 0}
              sub={`Forward: ${summary.forwardCount || 0} · Reverse: ${summary.reverseCount || 0}`}
            />
            <KpiCard
              label="Delivered & Success Rate"
              value={`${summary.deliveredCount || 0} (${summary.deliverySuccessRate || 0}%)`}
              sub={`In Transit / OFD: ${summary.inTransitCount || 0}`}
              highlight="success"
            />
            <KpiCard
              label="NDR & RTO"
              value={`${summary.ndrCount || 0} NDR / ${summary.rtoCount || 0} RTO`}
              sub="Requires courier follow-up or warehouse receipt"
              highlight={(summary.ndrCount || 0) + (summary.rtoCount || 0) > 0 ? "warning" : "default"}
            />
            <KpiCard
              label="Pending AWB (Partial)"
              value={summary.pendingAwbCount || 0}
              sub="Shipments awaiting AWB retry"
              highlight={(summary.pendingAwbCount || 0) > 0 ? "danger" : "default"}
            />
          </div>

          {Array.isArray(report?.courierBreakdown) && report.courierBreakdown.length > 0 && (
            <div className="card-surface rounded-2xl border border-hairline p-4 dark:border-hairline-dark">
              <h2 className="text-xs font-bold uppercase tracking-wider text-stone mb-3">
                Courier Partner Performance
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-hairline text-stone dark:border-hairline-dark">
                      <th className="py-2 pr-4">Courier</th>
                      <th className="py-2 px-3">Total</th>
                      <th className="py-2 px-3">Delivered</th>
                      <th className="py-2 px-3">In Transit</th>
                      <th className="py-2 px-3">RTO</th>
                      <th className="py-2 pl-3">Delivery Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.courierBreakdown.map((c) => (
                      <tr key={c.courierName} className="border-b border-hairline last:border-0 dark:border-hairline-dark">
                        <td className="py-2 pr-4 font-semibold">{c.courierName}</td>
                        <td className="py-2 px-3 tabular-nums">{c.total}</td>
                        <td className="py-2 px-3 tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">{c.delivered}</td>
                        <td className="py-2 px-3 tabular-nums">{c.inTransit}</td>
                        <td className="py-2 px-3 tabular-nums text-red-600 dark:text-red-400">{c.rto}</td>
                        <td className="py-2 pl-3 tabular-nums font-bold">{c.successRate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard
            label="Active Products"
            value={summary.totalActiveProducts || 0}
            sub={`${summary.totalProducts || 0} total in catalog`}
          />
          <KpiCard
            label="Units Sold (Period)"
            value={summary.totalUnitsSold || 0}
            sub={`Revenue: ${formatCurrency(summary.totalProductRevenue || 0)}`}
            highlight="success"
          />
          <KpiCard
            label="Low Stock (≤ 5 units)"
            value={summary.lowStockCount || 0}
            sub="Restock soon"
            highlight={(summary.lowStockCount || 0) > 0 ? "warning" : "default"}
          />
          <KpiCard
            label="Out of Stock"
            value={summary.outOfStockCount || 0}
            sub="0 units available"
            highlight={(summary.outOfStockCount || 0) > 0 ? "danger" : "default"}
          />
        </div>
      )}

      {/* Data Table */}
      <div className="card-surface overflow-hidden rounded-2xl border border-hairline dark:border-hairline-dark">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-hairline-dark">
          <span className="text-xs font-bold uppercase tracking-wider text-stone">
            {REPORT_TABS.find((t) => t.key === activeTab)?.label} — {filteredRows.length} Record(s)
            {report?.dateRange?.label ? ` · ${report.dateRange.label}` : ""}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead>
              <tr className="border-b border-hairline bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wide text-stone dark:border-hairline-dark">
                {columns.map((col) => (
                  <th key={col.key} className="px-4 py-3 whitespace-nowrap font-bold">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={Math.max(columns.length, 1)} className="px-5 py-10 text-center text-stone">
                    Generating report...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(columns.length, 1)} className="px-5 py-10 text-center text-stone">
                    <div className="flex flex-col items-center gap-2">
                      <AlertTriangle size={18} className="opacity-60" />
                      <span>No records matched the selected date range and filters.</span>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => (
                  <tr
                    key={row.orderId || row.shipmentId || row.productId || idx}
                    className="border-b border-hairline last:border-0 hover:bg-[var(--bg-subtle)]/60 dark:border-hairline-dark"
                  >
                    {columns.map((col) => {
                      const val = row[col.key];
                      if (col.key === "orderNumber" && row.orderId) {
                        return (
                          <td key={col.key} className="px-4 py-3 whitespace-nowrap font-mono font-bold">
                            <Link
                              to={`${ordersBasePath}/${row.orderId}`}
                              className="text-[var(--accent)] hover:underline"
                            >
                              {val}
                            </Link>
                          </td>
                        );
                      }
                      if (
                        col.key === "orderStatus" ||
                        col.key === "status" ||
                        col.key === "stockStatus"
                      ) {
                        return (
                          <td key={col.key} className="px-4 py-3 whitespace-nowrap">
                            <Badge tone={STATUS_TONES[val] || "neutral"}>{val}</Badge>
                          </td>
                        );
                      }
                      if (CURRENCY_KEYS.has(col.key)) {
                        return (
                          <td key={col.key} className="px-4 py-3 whitespace-nowrap tabular-nums font-semibold">
                            {formatCurrency(val || 0)}
                          </td>
                        );
                      }
                      if (
                        col.key === "waybillNumber" ||
                        col.key === "razorpayPaymentId" ||
                        col.key === "refundReference" ||
                        col.key === "sku"
                      ) {
                        return (
                          <td key={col.key} className="px-4 py-3 whitespace-nowrap font-mono text-[11px]">
                            {val || "—"}
                          </td>
                        );
                      }
                      return (
                        <td key={col.key} className="px-4 py-3 whitespace-nowrap max-w-[240px] truncate" title={String(val ?? "")}>
                          {val !== "" && val !== null && val !== undefined ? val : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default AdminReportsPage;
