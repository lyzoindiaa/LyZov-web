import { useEffect, useState } from "react";
import { useNavigate, Link, useLocation } from "react-router-dom";
import { toast } from "react-toastify";
import { Package, AlertTriangle, Truck } from "lucide-react";
import { orderService } from "../../services/cartService";
import { formatCurrency, formatDateTime } from "../../utils/formatters";
import Modal from "../../components/ui/Modal";
import Button from "../../components/ui/Button";
import Pagination from "../../components/common/Pagination";

const ALL_STATUS_OPTIONS = ["pending", "processing", "shipped", "delivered", "cancelled", "refunded"];
const FORWARD_STATUSES = ["pending", "processing", "shipped", "delivered"];

/**
 * Returns valid forward transitions for an order.
 * - delivered / cancelled / refunded are locked terminal states.
 * - shipped can only move forward to delivered (cancellations after dispatch happen via courier RTO).
 * - pending / processing can move forward or be cancelled (which auto-cancels Shiprocket & refunds Razorpay).
 */
function getAvailableStatuses(currentStatus) {
  if (["delivered", "cancelled", "refunded"].includes(currentStatus)) {
    return [currentStatus];
  }
  if (currentStatus === "shipped") {
    return ["shipped", "delivered"];
  }
  const idx = FORWARD_STATUSES.indexOf(currentStatus);
  if (idx === -1) return [currentStatus];
  return [...FORWARD_STATUSES.slice(idx), "cancelled"];
}

const AdminOrdersPage = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const ordersBasePath = pathname.startsWith("/admin") ? "/admin/orders" : "/seller/orders";
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");
  const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });

  // Delivered & Cancel confirmation modal state
  const [pendingDelivery, setPendingDelivery] = useState(null); // { orderId, order }
  const [pendingCancel, setPendingCancel] = useState(null); // { orderId, order }
  const [cancelReasonInput, setCancelReasonInput] = useState("Out of stock / Unable to fulfill");
  const [isConfirming, setIsConfirming] = useState(false);

  const loadOrders = async (page = pagination.page, limit = pagination.limit) => {
    setIsLoading(true);
    try {
      const params = { page, limit };
      if (statusFilter) params.status = statusFilter;
      const res = await orderService.getAllOrders(params);
      setOrders(res.data || []);
      const meta = res.meta || res.pagination;
      if (meta) {
        setPagination({
          page: meta.page || page,
          limit: meta.limit || limit,
          total: meta.total || 0,
          totalPages: meta.totalPages || 1,
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadOrders(1, pagination.limit);
  }, [statusFilter]);

  const handleStatusChange = async (orderId, newStatus, order) => {
    // Intercept "delivered" — show confirmation modal first
    if (newStatus === "delivered") {
      setPendingDelivery({ orderId, order });
      return;
    }
    // Intercept "cancelled" — confirm Shiprocket cancel & automatic Razorpay refund
    if (newStatus === "cancelled") {
      setCancelReasonInput("Out of stock / Unable to fulfill");
      setPendingCancel({ orderId, order });
      return;
    }
    try {
      await orderService.updateOrderStatus(orderId, { status: newStatus });
      toast.success("Order status updated");
      loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update order status");
    }
  };

  const handleConfirmCancelOrder = async () => {
    if (!pendingCancel) return;
    setIsConfirming(true);
    try {
      const res = await orderService.adminCancelOrder(
        pendingCancel.orderId,
        cancelReasonInput.trim() || "Cancelled by seller/admin"
      );
      toast.success(
        res?.data?.orderStatus === "refunded"
          ? "Order cancelled, Shiprocket pickup stopped & Razorpay refund issued! ✓"
          : "Order cancelled & Shiprocket pickup stopped! ✓"
      );
      setPendingCancel(null);
      loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not cancel order");
    } finally {
      setIsConfirming(false);
    }
  };

  const handleConfirmDelivered = async () => {
    if (!pendingDelivery) return;
    setIsConfirming(true);
    try {
      await orderService.updateOrderStatus(pendingDelivery.orderId, { status: "delivered" });
      toast.success("Order marked as delivered ✓");
      setPendingDelivery(null);
      loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update order status");
    } finally {
      setIsConfirming(false);
    }
  };

  return (
    <>
      {/* ── Delivered confirmation modal (uses app's Modal component) ── */}
      <Modal
        isOpen={!!pendingDelivery}
        onClose={() => !isConfirming && setPendingDelivery(null)}
        title="Mark as Delivered?"
        size="sm"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-sm text-amber-900 dark:text-amber-200">
              This action <strong>cannot be undone.</strong> Once delivered, the order cannot be reverted to shipped, processing, or pending.
            </p>
          </div>

          {pendingDelivery && (
            <div className="rounded-lg border border-hairline bg-[var(--bg-subtle)] px-4 py-3 dark:border-hairline-dark">
              <p className="text-sm font-semibold">Order {pendingDelivery.order.orderNumber}</p>
              <p className="text-xs text-stone mt-0.5">Customer: {pendingDelivery.order.user?.name || "—"}</p>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-1">
            <Button
              variant="secondary"
              onClick={() => setPendingDelivery(null)}
              disabled={isConfirming}
            >
              Cancel
            </Button>
            <Button
              id="admin-orders-confirm-delivered-btn"
              variant="primary"
              isLoading={isConfirming}
              onClick={handleConfirmDelivered}
            >
              Yes, Mark Delivered
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Cancel & Auto-Refund confirmation modal ── */}
      <Modal
        isOpen={!!pendingCancel}
        onClose={() => !isConfirming && setPendingCancel(null)}
        title="Cancel Order & Stop Shipment?"
        size="sm"
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 dark:border-red-900/50 dark:bg-red-950/30">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
            <p className="text-xs text-red-900 dark:text-red-200 leading-relaxed">
              This will immediately <strong>cancel the Shiprocket AWB &amp; pickup</strong>, restore product inventory, void seller payout, and{" "}
              <strong>automatically refund 100% via Razorpay</strong> if the order was paid online.
            </p>
          </div>

          {pendingCancel && (
            <div className="rounded-lg border border-hairline bg-[var(--bg-subtle)] px-4 py-2.5 dark:border-hairline-dark text-xs">
              <p className="font-semibold text-sm">Order {pendingCancel.order.orderNumber}</p>
              <p className="text-stone mt-0.5">
                Total: {formatCurrency(pendingCancel.order.totalPrice)} ·{" "}
                {pendingCancel.order.paymentMethod === "cod" ? "COD" : "Online Paid (Razorpay)"}
              </p>
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-stone">Cancellation Reason (sent to customer)</label>
            <input
              type="text"
              value={cancelReasonInput}
              onChange={(e) => setCancelReasonInput(e.target.value)}
              placeholder="e.g. Out of stock / Unable to fulfill"
              className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] outline-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-1">
            <Button
              variant="secondary"
              onClick={() => setPendingCancel(null)}
              disabled={isConfirming}
            >
              Keep Order
            </Button>
            <Button
              variant="danger"
              isLoading={isConfirming}
              onClick={handleConfirmCancelOrder}
            >
              Confirm Cancel &amp; Refund
            </Button>
          </div>
        </div>
      </Modal>

      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="eyebrow">Fulfillment</span>
            <h1 className="mt-1 font-display text-2xl tracking-tightest">Orders</h1>
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-full border border-ink/12 bg-transparent px-4 py-2.5 text-sm outline-none dark:border-cream/15"
          >
            <option value="">All Statuses</option>
            {ALL_STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-hairline text-xs uppercase tracking-wide text-stone dark:border-hairline-dark">
                  <th className="px-4 sm:px-5 py-4 whitespace-nowrap">Order</th>
                  <th className="px-4 sm:px-5 py-4 whitespace-nowrap">Customer</th>
                  <th className="px-4 sm:px-5 py-4 whitespace-nowrap">Date</th>
                  <th className="px-4 sm:px-5 py-4 whitespace-nowrap">Total</th>
                  <th className="px-4 sm:px-5 py-4 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              {!isLoading && orders.length > 0 && (
                <tbody>
                  {orders.map((order) => {
                  const isDelivered = order.orderStatus === "delivered";
                  const isLockedTerminal = ["delivered", "cancelled", "refunded"].includes(order.orderStatus);
                  return (
                    <tr key={order._id} className="border-b border-hairline last:border-0 dark:border-hairline-dark">
                      <td className="px-4 sm:px-5 py-4 font-medium whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => navigate(`${ordersBasePath}/${order._id}`)}
                          className="flex items-center gap-3 text-left hover:text-[var(--accent)] hover:underline whitespace-nowrap"
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--accent-bg)] text-[var(--accent)]">
                            {order.items?.find((item) => item.image)?.image ? (
                              <img
                                src={order.items.find((item) => item.image).image}
                                alt={order.items.find((item) => item.image).name || "Ordered product"}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Package size={18} />
                            )}
                          </span>
                          <span>{order.orderNumber}</span>
                        </button>
                      </td>
                      <td className="px-4 sm:px-5 py-4 text-stone whitespace-nowrap">{order.user?.name}</td>
                      <td className="px-4 sm:px-5 py-4 text-stone whitespace-nowrap">{formatDateTime(order.createdAt)}</td>
                      <td className="px-4 sm:px-5 py-4 tabular-nums font-semibold whitespace-nowrap">{formatCurrency(order.totalPrice)}</td>
                      <td className="px-4 sm:px-5 py-4 whitespace-nowrap">
                        <div className="flex flex-col gap-2">
                          <select
                            value={order.orderStatus}
                            disabled={isLockedTerminal}
                            onChange={(e) => handleStatusChange(order._id, e.target.value, order)}
                            className="rounded-full border border-ink/12 bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)] outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:border-cream/15 dark:bg-[var(--bg-raised)] dark:text-[var(--ink)]"
                          >
                            {getAvailableStatuses(order.orderStatus).map((s) => (
                              <option
                                key={s}
                                value={s}
                                className="bg-[var(--surface)] text-[var(--ink)] dark:bg-[var(--bg-raised)] dark:text-[var(--ink)]"
                              >
                                {s}
                              </option>
                            ))}
                          </select>

                          {/* Terminal lock indicator */}
                          {isDelivered && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                              ✓ Delivered &amp; Locked
                            </span>
                          )}
                          {order.orderStatus === "cancelled" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-600 dark:text-red-400">
                              ✕ Cancelled &amp; Locked
                            </span>
                          )}
                          {order.orderStatus === "refunded" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                              ↩ Refunded &amp; Locked
                            </span>
                          )}

                          {/* Tracking number */}
                          {order.trackingNumber && !["cancelled", "refunded"].includes(order.orderStatus) && (
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
                              <span>{order.shippingPlatformLabel || "AWB"}:</span>
                              <span className="font-mono">{order.trackingNumber}</span>
                            </div>
                          )}

                          {!order.trackingNumber && !isLockedTerminal && (
                            <Link
                              to={`${ordersBasePath}/${order._id}`}
                              className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-bg,rgba(197,160,89,0.12))] text-[var(--accent)] px-2.5 py-0.5 text-[11px] font-semibold hover:opacity-80 transition-opacity"
                            >
                              <Truck size={11} /> + Ship Order
                            </Link>
                          )}

                          {order.returnStatus && order.returnStatus !== "Not Requested" && (
                            <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                              Return: {order.returnStatus}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            )}
          </table>
          </div>

          {isLoading ? (
            <div className="px-5 py-8 text-center text-stone">
              Loading orders...
            </div>
          ) : orders.length === 0 ? (
            <div className="px-5 py-8 text-center text-stone">
              No orders found
            </div>
          ) : null}
        </div>

        <div className="p-4 border-t border-[var(--border)]">
          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            limit={pagination.limit}
            itemLabel="orders"
            showLimitSelector={true}
            limitOptions={[10, 15, 30, 50]}
            onPageChange={(newPage) => loadOrders(newPage, pagination.limit)}
            onLimitChange={(newLimit) => loadOrders(1, newLimit)}
          />
        </div>
      </div>
    </>
  );
};

export default AdminOrdersPage;
