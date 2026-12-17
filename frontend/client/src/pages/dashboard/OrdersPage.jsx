import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Package, ArrowRight, ChevronRight, Clock, Truck } from "lucide-react";
import { orderService } from "../../services/cartService";
import { formatCurrency, formatDateTime } from "../../utils/formatters";
import Badge from "../../components/ui/Badge";
import Pagination from "../../components/common/Pagination";

const statusTones = {
  pending: "warning",
  processing: "gold",
  shipped: "neutral",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
};

const OrdersPage = () => {
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });

  const fetchMyOrders = async (page = pagination.page, limit = pagination.limit) => {
    setIsLoading(true);
    try {
      const res = await orderService.getMyOrders({ page, limit });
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
    fetchMyOrders(1, pagination.limit);
  }, []);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-24 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="empty-state py-12">
        <div
          style={{
            width: "3.5rem",
            height: "3.5rem",
            borderRadius: "9999px",
            backgroundColor: "var(--bg-raised)",
            color: "var(--ink-muted)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Package size={26} />
        </div>
        <h3 className="empty-state-title">No orders placed yet</h3>
        <p className="empty-state-desc">Your past orders and delivery progress will appear here.</p>
        <Link to="/shop" className="btn-accent mt-2">
          Start Shopping <ArrowRight size={14} />
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between mb-2">
        <h2 style={{ fontSize: "1.125rem", fontWeight: 800, color: "var(--ink)" }}>
          Order History ({orders.length})
        </h2>
      </div>

      {orders.map((order) => (
        <Link
          key={order._id}
          to={`/dashboard/orders/${order._id}`}
          className="card-surface flex flex-col gap-3 p-5 transition-all hover:shadow-md hover:border-[var(--border-hover)] sm:flex-row sm:items-center sm:justify-between text-inherit no-underline"
          style={{ textDecoration: "none" }}
        >
          <div className="flex items-center gap-3.5">
            <div
              style={{
                width: "2.5rem",
                height: "2.5rem",
                borderRadius: "0.75rem",
                backgroundColor: "var(--accent-bg)",
                color: "var(--accent)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                overflow: "hidden",
              }}
            >
              {order.items?.find((item) => item.image)?.image ? (
                <img
                  src={order.items.find((item) => item.image).image}
                  alt={order.items.find((item) => item.image).name || "Ordered product"}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              ) : (
                <Package size={18} />
              )}
            </div>
            <div>
              <p style={{ fontSize: "0.875rem", fontWeight: 700, color: "var(--ink)" }}>
                {order.orderNumber || `Order #${order._id.slice(-6).toUpperCase()}`}
              </p>
              <p style={{ fontSize: "0.75rem", color: "var(--ink-muted)", marginTop: "0.15rem" }}>
                Placed on {formatDateTime(order.createdAt)} · {order.items?.length || 1} item(s)
              </p>
              {order.trackingNumber && !["cancelled", "refunded"].includes(order.orderStatus) && (
                <div style={{ marginTop: "0.35rem", display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.6875rem", fontWeight: 700, fontFamily: "var(--font-mono, monospace)", color: "var(--accent)", backgroundColor: "var(--accent-bg)", padding: "0.15rem 0.5rem", borderRadius: "0.375rem" }}>
                  <Truck size={11} /> AWB: {order.trackingNumber}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--border)]">
            <Badge tone={statusTones[order.orderStatus] || "neutral"}>{order.orderStatus}</Badge>
            <span style={{ fontSize: "0.9375rem", fontWeight: 800, color: "var(--ink)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", flexShrink: 0 }}>
              {formatCurrency(order.totalPrice || order.total || 0)}
            </span>
            <ChevronRight size={16} style={{ color: "var(--ink-subtle)" }} className="hidden sm:inline shrink-0" />
          </div>
        </Link>
      ))}

      <Pagination
        page={pagination.page}
        totalPages={pagination.totalPages}
        total={pagination.total}
        limit={pagination.limit}
        itemLabel="orders"
        showLimitSelector={false}
        onPageChange={(newPage) => fetchMyOrders(newPage, pagination.limit)}
      />
    </div>
  );
};

export default OrdersPage;
