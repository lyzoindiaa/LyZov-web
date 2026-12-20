import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { toast } from "react-toastify";
import { orderService } from "../../services/cartService";
import { shippingService } from "../../services/shippingService";
import { formatCurrency, formatDateTime } from "../../utils/formatters";
import Badge from "../../components/ui/Badge";
import Button from "../../components/ui/Button";
import {
  Mail,
  Truck,
  RefreshCw,
  XCircle,
  ExternalLink,
  AlertCircle,
  CheckCircle,
  Package,
  MessageCircle,
  Star,
} from "lucide-react";
import { buildWhatsAppSupportLink } from "../../utils/constants";

const statusTones = {
  pending: "warning",
  processing: "gold",
  shipped: "neutral",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
};

const returnReasons = [
  "Size is too small",
  "Size is too large",
  "Item is defective or damaged",
  "Color or style differs from website photo",
  "Quality not as expected",
  "Incorrect item received",
  "Other",
];

const cancelReasons = [
  "Changed my mind",
  "Ordered by mistake",
  "Found a better price elsewhere",
  "Delivery date is too late",
  "Other",
];

const OrderDetailsPage = () => {
  const { orderId } = useParams();
  const [order, setOrder] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  // Cancel Modal State
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState(cancelReasons[0]);
  const [isCancelling, setIsCancelling] = useState(false);

  // Return / Exchange Modal State
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [isExchange, setIsExchange] = useState(false);
  const [returnReason, setReturnReason] = useState(returnReasons[0]);
  const [exchangeDetails, setExchangeDetails] = useState("");
  const [codPayoutMode, setCodPayoutMode] = useState("upi"); // "upi" | "bank"
  const [codUpiId, setCodUpiId] = useState("");
  const [codAccountHolder, setCodAccountHolder] = useState("");
  const [codAccountNumber, setCodAccountNumber] = useState("");
  const [codIfscCode, setCodIfscCode] = useState("");
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false);

  // Live Shiprocket tracking scans
  const [liveTracking, setLiveTracking] = useState(null);
  const [isLoadingTracking, setIsLoadingTracking] = useState(false);
  const [showScans, setShowScans] = useState(false);

  const handleFetchLiveScans = async () => {
    if (!order?.trackingNumber) return;
    if (showScans && liveTracking) {
      setShowScans(false);
      return;
    }
    try {
      setIsLoadingTracking(true);
      setShowScans(true);
      const res = await shippingService.trackOrder(order.trackingNumber);
      setLiveTracking(res?.data || null);
    } catch {
      toast.error("Could not fetch live courier scan history right now.");
    } finally {
      setIsLoadingTracking(false);
    }
  };

  const loadOrder = () => {
    orderService
      .getOrderById(orderId)
      .then((res) => setOrder(res.data))
      .finally(() => setIsLoading(false));
  };

  useEffect(() => {
    loadOrder();
  }, [orderId]);

  const handleCancel = async () => {
    try {
      setIsCancelling(true);
      const res = await orderService.cancelOrder(orderId, cancelReason);
      toast.success(
        res?.data?.orderStatus === "refunded"
          ? "Order cancelled & refund initiated to your original payment method!"
          : "Order cancelled successfully"
      );
      setIsCancelModalOpen(false);
      loadOrder();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not cancel order");
    } finally {
      setIsCancelling(false);
    }
  };

  const handleReturnSubmit = async (e) => {
    e.preventDefault();
    const needsCodPayout = !isExchange && order?.paymentMethod === "cod";
    let returnPayoutDetails = undefined;

    if (needsCodPayout) {
      if (codPayoutMode === "upi") {
        if (!/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(codUpiId.trim())) {
          toast.error("Please enter a valid UPI ID (for example: yourname@upi)");
          return;
        }
        returnPayoutDetails = { upiId: codUpiId.trim() };
      } else {
        if (
          codAccountHolder.trim().length < 2 ||
          !/^\d{6,20}$/.test(codAccountNumber.trim()) ||
          !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(codIfscCode.trim())
        ) {
          toast.error("Please enter valid Account Holder Name, Account Number, and 11-character IFSC Code.");
          return;
        }
        returnPayoutDetails = {
          accountHolderName: codAccountHolder.trim(),
          accountNumber: codAccountNumber.trim(),
          ifscCode: codIfscCode.trim().toUpperCase(),
        };
      }
    }

    try {
      setIsSubmittingReturn(true);
      await orderService.returnRequest(orderId, {
        reason: returnReason,
        isExchange,
        exchangeDetails: isExchange ? exchangeDetails : null,
        returnPayoutDetails,
      });
      toast.success(
        `${isExchange ? "Exchange" : "Return"} request submitted successfully! Awaiting review.`
      );
      setIsReturnModalOpen(false);
      loadOrder();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not submit return request");
    } finally {
      setIsSubmittingReturn(false);
    }
  };

  if (isLoading) return <div className="skeleton h-64 w-full rounded-xl" />;
  if (!order) return <p className="text-sm text-stone">Order not found.</p>;

  const isDelivered = order.orderStatus === "delivered";
  const isCancelledOrRefunded = ["cancelled", "refunded"].includes(order.orderStatus);
  const latestRefund =
    Array.isArray(order.payment?.refunds) && order.payment.refunds.length > 0
      ? order.payment.refunds[order.payment.refunds.length - 1]
      : null;
  const deliveredDate = order.deliveredAt || order.updatedAt;
  const isWithin7Days = deliveredDate
    ? Date.now() - new Date(deliveredDate).getTime() <= 7 * 24 * 60 * 60 * 1000
    : false;
  const canRequestReturn =
    isDelivered &&
    isWithin7Days &&
    (!order.returnStatus || order.returnStatus === "Not Requested");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <p className="font-display text-xl">{order.orderNumber}</p>
            {order.returnStatus && order.returnStatus !== "Not Requested" && (
              <span className="rounded-full bg-amber-100 px-3 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {order.isExchange ? "Exchange" : "Return"}: {order.returnStatus}
              </span>
            )}
          </div>
          <p className="text-xs text-stone">Placed on {formatDateTime(order.createdAt)}</p>
        </div>
        <Badge tone={statusTones[order.orderStatus]}>{order.orderStatus}</Badge>
      </div>

      {/* Return/Exchange Status Banner */}
      {order.returnStatus && order.returnStatus !== "Not Requested" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="mt-0.5 text-amber-600 shrink-0" />
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-sm">
                {order.isExchange ? "Product Exchange Status" : "Return & Refund Status"}:{" "}
                {order.returnStatus}
              </span>
              <p>
                Reason: <strong>{order.returnReason}</strong>
              </p>
              {order.returnStatus === "Requested" && (
                <p className="text-stone-600 dark:text-stone-300">
                  Your request has been received and is currently under review by our fulfillment team.
                </p>
              )}
              {order.returnStatus === "Approved" && (
                <p className="text-stone-600 dark:text-stone-300">
                  Your return request was approved! Our team will coordinate a pickup at your address shortly.
                </p>
              )}
              {order.returnStatus === "Picked Up" && (
                <p className="text-stone-600 dark:text-stone-300">
                  Your item was picked up by the courier and is on its way back to our warehouse for inspection.
                </p>
              )}
              {order.returnStatus === "Returned" && (
                <p className="text-stone-600 dark:text-stone-300">
                  Package delivered to warehouse. Inspection in progress before issuing{" "}
                  {order.isExchange ? "your replacement order" : "your refund"}.
                </p>
              )}
              {order.returnStatus === "Rejected" && (
                <p className="text-red-700 dark:text-red-300 font-medium">
                  Return request declined:{" "}
                  <strong>
                    {order.returnRejectionReason || "Item did not meet return eligibility criteria."}
                  </strong>
                </p>
              )}
              {order.returnStatus === "Refunded" && (
                <p className="text-emerald-700 dark:text-emerald-300 font-medium">
                  Return verified &amp; refund issued!
                  {latestRefund?.refundId ? ` Reference: ${latestRefund.refundId}.` : ""}
                </p>
              )}
              {order.returnStatus === "Exchanged" && (
                <p className="text-emerald-700 font-medium">
                  Exchange completed! Your replacement order has been generated and dispatched.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cancellation & Refund Receipt Banner */}
      {isCancelledOrRefunded && (
        <div
          className={`rounded-xl border p-4 text-xs ${
            order.orderStatus === "refunded"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-950 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-200"
          }`}
        >
          <div className="flex items-start gap-3">
            {order.orderStatus === "refunded" ? (
              <CheckCircle size={18} className="mt-0.5 text-emerald-600 shrink-0" />
            ) : (
              <XCircle size={18} className="mt-0.5 text-red-600 shrink-0" />
            )}
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-sm">
                {order.returnStatus === "Refunded"
                  ? "Return Completed & Refund Issued"
                  : order.orderStatus === "refunded"
                  ? "Order Cancelled & Refund Issued"
                  : "Order Cancelled"}
              </span>
              {order.cancelReason && (
                <p>
                  Reason: <strong>{order.cancelReason}</strong>
                </p>
              )}
              {order.orderStatus === "refunded" && (
                <p className="mt-0.5">
                  Refund Amount:{" "}
                  <strong>
                    {formatCurrency(
                      latestRefund?.amount
                        ? latestRefund.amount / 100
                        : order.totalPrice
                    )}
                  </strong>
                  {latestRefund?.refundId && (
                    <>
                      {" "}
                      · Reference:{" "}
                      <span className="font-mono font-bold">{latestRefund.refundId}</span>
                    </>
                  )}
                  <span className="block text-[11px] opacity-80 mt-0.5">
                    {latestRefund?.method === "manual_cod"
                      ? "Transferred directly to your provided UPI / Bank Account."
                      : "Refund initiated via Razorpay to your original payment method (typically reflects in 5–7 business days)."}
                  </span>
                </p>
              )}
              {order.paymentStatus === "refund_pending" && (
                <p className="mt-0.5 font-medium text-amber-700 dark:text-amber-300">
                  Your refund is currently pending processing by our payments team.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Courier Tracking Card (hidden once order is cancelled or refunded) */}
      {order.trackingNumber && !isCancelledOrRefunded && (
        <div className="card-surface flex flex-col gap-3 p-4 border border-blue-200 dark:border-blue-900/40">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300">
                <Truck size={20} />
              </div>
              <div>
                <p className="text-xs text-stone">
                  {order.shippingPlatformLabel || "Shiprocket Partner"} · Courier Tracking
                </p>
                <p className="text-sm font-semibold">Your Order is on the Way!</p>
                <p className="font-mono text-xs text-[var(--accent)] font-bold">
                  AWB: {order.trackingNumber}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleFetchLiveScans}
                disabled={isLoadingTracking}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw size={12} className={isLoadingTracking ? "animate-spin" : ""} />
                {showScans ? "Hide Scans" : "View Live Scans"}
              </button>
              <a
                href={order.trackingUrl || `https://shiprocket.co/tracking/${encodeURIComponent(order.trackingNumber)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Track Live Shipment <ExternalLink size={13} />
              </a>
            </div>
          </div>

          {showScans && (
            <div className="mt-1 border-t border-hairline pt-3 dark:border-hairline-dark">
              {isLoadingTracking ? (
                <p className="text-xs text-stone">Fetching courier scan updates...</p>
              ) : (
                (() => {
                  const activeForwardShipment = (order.shipments || []).find((s) => s.direction !== "reverse");
                  const scans = liveTracking?.scans?.length
                    ? liveTracking.scans
                    : activeForwardShipment?.scans || [];
                  const etd = liveTracking?.etd || activeForwardShipment?.etd;
                  if (scans.length === 0) {
                    return (
                      <p className="text-xs text-stone">
                        Shipment status: <strong>{liveTracking?.currentStatus || activeForwardShipment?.status || "Manifested"}</strong>
                        {etd ? ` · Expected delivery: ${etd}` : " · Scan milestones will appear once picked up by the courier."}
                      </p>
                    );
                  }
                  return (
                    <div className="flex flex-col gap-2">
                      {etd && (
                        <p className="text-xs text-stone">
                          Estimated Delivery: <strong className="text-[var(--ink)]">{etd}</strong>
                        </p>
                      )}
                      <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
                        {scans.map((scan, idx) => (
                          <div key={idx} className="flex items-start justify-between gap-3 text-xs border-l-2 border-[var(--accent)] pl-3 py-0.5">
                            <div>
                              <p className="font-semibold text-[var(--ink)]">{scan.activity || scan.status}</p>
                              {scan.location && <p className="text-stone">{scan.location}</p>}
                            </div>
                            <span className="text-[11px] text-stone whitespace-nowrap">{scan.date}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()
              )}
            </div>
          )}
        </div>
      )}

      {/* [SINGLE-SELLER MODE] Multi-Seller Package Tracking
      {order.subOrders && order.subOrders.length > 1 && (
        <div className="card-surface p-4 border border-hairline flex flex-col gap-3 dark:border-hairline-dark">
          <div className="flex items-center gap-2">
            <Package size={16} className="text-amber-500" />
            <span className="text-xs font-bold uppercase tracking-wider text-stone">
              Multi-Package Delivery ({order.subOrders.length} Shipments)
            </span>
          </div>
          <div className="flex flex-col divide-y divide-hairline dark:divide-hairline-dark">
            {order.subOrders.map((sub, sIdx) => (
              <div key={sub._id || sIdx} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <strong className="text-stone-800 dark:text-stone-200">
                    Package #{sIdx + 1} ({sub.subOrderNumber || `Sub-Order ${sIdx + 1}`})
                  </strong>
                  {sub.trackingNumber && (
                    <span className="block text-stone mt-0.5">
                      AWB: <span className="font-mono text-amber-500 font-bold">{sub.trackingNumber}</span>
                    </span>
                  )}
                </div>
                <Badge tone={statusTones[sub.orderStatus] || "neutral"}>
                  {sub.orderStatus}
                </Badge>
              </div>
            ))}
          </div>
        </div>
      )}
      */}

      {/* Items Section */}
      <div className="card-surface flex flex-col divide-y divide-hairline p-5 dark:divide-hairline-dark">
        {(order.items || order.orderItems || []).map((item, i) => (
          <div key={i} className="flex gap-4 py-4 first:pt-0 last:pb-0">
            <img src={item.image} alt={item.name} className="h-20 w-16 rounded-lg object-cover" />
            <div className="flex flex-1 justify-between">
              <div>
                <p className="text-sm font-medium">{item.name}</p>
                <p className="text-xs text-stone">
                  {item.color && `${item.color} `}
                  {item.size && `· ${item.size}`} · Qty {item.quantity}
                </p>
                {order.orderStatus === "delivered" && (
                  <div className="mt-2">
                    {(() => {
                      const productTarget =
                        item.slug ||
                        item.product?.slug ||
                        (typeof item.product === "string" ? item.product : item.product?._id) ||
                        "";
                      return (
                        <Link
                          to={`/product/${productTarget}?openReview=true`}
                          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:opacity-90 transition-opacity"
                        >
                          <Star size={12} fill="currentColor" className="text-amber-500" />
                          Write Verified Review
                        </Link>
                      );
                    })()}
                  </div>
                )}
              </div>
              <span className="text-sm font-semibold tabular-nums whitespace-nowrap shrink-0">
                {formatCurrency(item.price * item.quantity)}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div className="card-surface p-5">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone">
            Shipping Address
          </h4>
          <p className="text-sm">{order.shippingAddress.fullName}</p>
          <p className="text-sm text-stone">
            {order.shippingAddress.addressLine1}, {order.shippingAddress.city},{" "}
            {order.shippingAddress.state} {order.shippingAddress.postalCode},{" "}
            {order.shippingAddress.country}
          </p>
          <p className="text-sm text-stone">{order.shippingAddress.phone}</p>
        </div>

        <div className="card-surface p-5">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone">
            Payment Summary
          </h4>
          <div className="flex flex-col gap-1.5 text-sm">
            <div className="flex justify-between text-stone">
              <span>Payment</span>
              <span
                className="font-semibold"
                style={{
                  color: order.paymentMethod === "cod" ? "var(--green)" : "var(--accent)",
                }}
              >
                {order.paymentMethod === "cod"
                  ? "Cash on Delivery (COD)"
                  : `Online Payment (${order.paymentResult?.currency?.toUpperCase() || "INR"})`}
              </span>
            </div>
            <div className="flex justify-between text-stone">
              <span>Payment Status</span>
              <span className="font-semibold capitalize">
                {order.paymentStatus === "refunded" || order.orderStatus === "refunded"
                  ? "Refunded"
                  : order.paymentStatus === "refund_pending"
                  ? "Refund Pending"
                  : order.orderStatus === "cancelled"
                  ? "Cancelled"
                  : order.isPaid
                  ? "Paid"
                  : "Pending on Delivery"}
              </span>
            </div>
            {latestRefund?.refundId && (
              <div className="flex justify-between gap-4 text-emerald-700 dark:text-emerald-300">
                <span>Refund Ref</span>
                <span className="font-mono text-xs font-bold">{latestRefund.refundId}</span>
              </div>
            )}
            <div className="flex justify-between gap-4 text-stone">
              <span>Items</span>
              <span className="tabular-nums whitespace-nowrap">{formatCurrency(order.itemsPrice)}</span>
            </div>
            {order.discountAmount > 0 && (
              <div className="flex justify-between gap-4 text-emerald-600">
                <span>Discount</span>
                <span className="tabular-nums whitespace-nowrap">-{formatCurrency(order.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between gap-4 text-stone">
              <span>Tax</span>
              <span className="tabular-nums whitespace-nowrap">{formatCurrency(order.taxPrice)}</span>
            </div>
            <div className="flex justify-between gap-4 text-stone">
              <span>Shipping</span>
              <span className="tabular-nums whitespace-nowrap">
                {order.shippingPrice === 0 ? "Free" : formatCurrency(order.shippingPrice)}
              </span>
            </div>
            <div className="flex justify-between gap-4 border-t border-hairline pt-2 font-semibold dark:border-hairline-dark">
              <span>Total</span>
              <span className="tabular-nums whitespace-nowrap">{formatCurrency(order.totalPrice)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons: Cancel or Return/Exchange */}
      <div className="flex flex-wrap items-center gap-3">
        {["pending", "processing"].includes(order.orderStatus) && (
          <Button
            variant="secondary"
            onClick={() => setIsCancelModalOpen(true)}
            className="w-fit"
          >
            Cancel Order
          </Button>
        )}

        {canRequestReturn && (
          <Button
            variant="primary"
            onClick={() => setIsReturnModalOpen(true)}
            className="w-fit"
          >
            <RefreshCw size={15} className="mr-1.5" /> Request Return or Exchange
          </Button>
        )}
      </div>

      {/* Cancel Order Modal */}
      {isCancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="card-surface w-full max-w-md rounded-2xl p-6 shadow-xl">
            <h3 className="text-lg font-bold">Cancel Order</h3>
            <p className="mt-1 text-xs text-stone">
              Are you sure you want to cancel order #{order.orderNumber}? Any prepaid amount will be
              refunded.
            </p>

            <div className="mt-4">
              <label className="text-xs font-semibold text-stone">Reason for cancellation</label>
              <select
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm text-[var(--ink)] outline-none"
              >
                {cancelReasons.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <Button
                variant="secondary"
                onClick={() => setIsCancelModalOpen(false)}
                disabled={isCancelling}
              >
                Keep Order
              </Button>
              <Button
                variant="danger"
                onClick={handleCancel}
                disabled={isCancelling}
              >
                {isCancelling ? "Cancelling..." : "Confirm Cancellation"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Return / Exchange Modal */}
      {isReturnModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="card-surface w-full max-w-lg rounded-2xl p-6 shadow-xl">
            <h3 className="text-lg font-bold">Request Return or Exchange</h3>
            <p className="mt-1 text-xs text-stone">
              Under our 7-day policy, you may request a refund or an exchange for a different size/color.
            </p>

            <form onSubmit={handleReturnSubmit} className="mt-4 flex flex-col gap-4">
              {/* Type Selection */}
              <div>
                <label className="text-xs font-semibold text-stone">Resolution Type</label>
                <div className="mt-1.5 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsExchange(false)}
                    className={`rounded-lg border p-3 text-left text-sm transition-all ${
                      !isExchange
                        ? "border-[var(--accent)] bg-[var(--accent-bg)] font-semibold text-[var(--accent)]"
                        : "border-border text-stone hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <p className="font-medium">Return & Refund</p>
                    <p className="text-[11px] opacity-80">Refund to original payment method</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsExchange(true)}
                    className={`rounded-lg border p-3 text-left text-sm transition-all ${
                      isExchange
                        ? "border-[var(--accent)] bg-[var(--accent-bg)] font-semibold text-[var(--accent)]"
                        : "border-border text-stone hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <p className="font-medium">Product Exchange</p>
                    <p className="text-[11px] opacity-80">Swap for a different size or fit</p>
                  </button>
                </div>
              </div>

              {/* Reason */}
              <div>
                <label className="text-xs font-semibold text-stone">Reason for return</label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm text-[var(--ink)] outline-none"
                >
                  {returnReasons.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              {/* COD Refund Destination if Return & Refund selected on a COD order */}
              {!isExchange && order.paymentMethod === "cod" && (
                <div className="rounded-xl border border-border bg-[var(--bg-subtle)] p-3.5 flex flex-col gap-3">
                  <div>
                    <p className="text-xs font-bold text-[var(--ink)]">
                      Where should we send your COD refund?
                    </p>
                    <p className="text-[11px] text-stone">
                      Since you paid Cash on Delivery, enter your UPI ID or Bank Account to receive your refund once the item passes warehouse inspection.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCodPayoutMode("upi")}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-all ${
                        codPayoutMode === "upi"
                          ? "border-[var(--accent)] bg-[var(--accent-bg)] text-[var(--accent)]"
                          : "border-border text-stone"
                      }`}
                    >
                      UPI ID (Fastest)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodPayoutMode("bank")}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-all ${
                        codPayoutMode === "bank"
                          ? "border-[var(--accent)] bg-[var(--accent-bg)] text-[var(--accent)]"
                          : "border-border text-stone"
                      }`}
                    >
                      Bank Account (NEFT)
                    </button>
                  </div>

                  {codPayoutMode === "upi" ? (
                    <input
                      type="text"
                      required
                      value={codUpiId}
                      onChange={(e) => setCodUpiId(e.target.value)}
                      placeholder="e.g. yourname@okicici"
                      className="w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm text-[var(--ink)] outline-none"
                    />
                  ) : (
                    <div className="flex flex-col gap-2">
                      <input
                        type="text"
                        required
                        value={codAccountHolder}
                        onChange={(e) => setCodAccountHolder(e.target.value)}
                        placeholder="Account Holder Full Name"
                        className="w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm text-[var(--ink)] outline-none"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          value={codAccountNumber}
                          onChange={(e) => setCodAccountNumber(e.target.value.replace(/\D/g, ""))}
                          placeholder="Account Number"
                          className="w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm text-[var(--ink)] outline-none"
                        />
                        <input
                          type="text"
                          required
                          maxLength={11}
                          value={codIfscCode}
                          onChange={(e) => setCodIfscCode(e.target.value.toUpperCase())}
                          placeholder="IFSC Code (e.g. HDFC0001234)"
                          className="w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm uppercase text-[var(--ink)] outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Exchange Details if Exchange selected */}
              {isExchange && (
                <div>
                  <label className="text-xs font-semibold text-stone">
                    Exchange Preferences (Size / Color desired)
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={exchangeDetails}
                    onChange={(e) => setExchangeDetails(e.target.value)}
                    placeholder="e.g. Please exchange size 40 for size 42 in Navy Blue."
                    className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] p-2.5 text-sm text-[var(--ink)] outline-none"
                  />
                </div>
              )}

              <div className="mt-3 flex justify-end gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setIsReturnModalOpen(false)}
                  disabled={isSubmittingReturn}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={isSubmittingReturn}
                >
                  {isSubmittingReturn
                    ? "Submitting..."
                    : isExchange
                    ? "Submit Exchange Request"
                    : "Submit Return Request"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Policy and support guidance banner */}
      <div
        className="card-surface p-4 text-xs text-stone"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "0.75rem",
          borderRadius: "0.75rem",
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border)",
        }}
      >
        <span>
          Questions about delivery or returns? Review our{" "}
          <Link
            to="/policies/return-exchange-policy"
            target="_blank"
            className="font-semibold underline hover:text-accent"
            style={{ color: "var(--ink)" }}
          >
            7-Day Return & Exchange Policy
          </Link>{" "}
          and{" "}
          <Link
            to="/policies/shipping-delivery-policy"
            target="_blank"
            className="font-semibold underline hover:text-accent"
            style={{ color: "var(--ink)" }}
          >
            Shipping & Delivery Policy
          </Link>
          .
        </span>
        <span style={{ color: "var(--ink-muted)" }}>Order #{order.orderNumber}</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Link to="/dashboard/orders" className="text-sm text-stone underline-offset-2 hover:underline">
          &larr; Back to Orders
        </Link>
        <div className="flex flex-wrap gap-2">
          {/* WhatsApp support */}
          <a
            href={buildWhatsAppSupportLink(`Hi! I need help with my LyZov order #${order.orderNumber}.`)}
            target="_blank"
            rel="noreferrer"
            id="customer-order-whatsapp-support-btn"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              padding: "0.5rem 0.875rem",
              borderRadius: "0.75rem",
              backgroundColor: "#25d366",
              color: "#fff",
              fontSize: "0.8125rem",
              fontWeight: 600,
              textDecoration: "none",
              transition: "opacity 0.2s",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.85")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
          >
            <MessageCircle size={14} /> WhatsApp Support
          </a>
          <Link
            to={`/dashboard/support?subject=${encodeURIComponent(
              `Inquiry regarding Order #${order.orderNumber}`
            )}&category=Order Tracking & Delivery`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.5rem 1rem",
              borderRadius: "0.75rem",
              backgroundColor: "var(--accent-bg)",
              color: "var(--accent)",
              fontSize: "0.8125rem",
              fontWeight: 600,
              textDecoration: "none",
              transition: "all 0.2s",
            }}
          >
            <Mail size={15} />
            <span>Email Support</span>
          </Link>
        </div>
      </div>
    </div>
  );
};

export default OrderDetailsPage;
