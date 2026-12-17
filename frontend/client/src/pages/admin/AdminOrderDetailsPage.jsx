import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import {
  ArrowLeft, ExternalLink, Truck, RefreshCw, AlertCircle,
  CheckCircle, AlertTriangle, MessageCircle, Lock, Copy, Edit2, Send, Check, Eye, Mail, FileText
} from "lucide-react";
import { orderService } from "../../services/cartService";
import { SHIPPING_PLATFORMS, buildTrackingUrl } from "../../utils/shipmentPlatforms";
import { shippingService } from "../../services/shippingService";
import { formatCurrency, formatDateTime } from "../../utils/formatters";
import Modal from "../../components/ui/Modal";
import Button from "../../components/ui/Button";

const ALL_STATUS_OPTIONS = ["pending", "processing", "shipped", "delivered", "cancelled", "refunded"];
const FORWARD_STATUSES = ["pending", "processing", "shipped", "delivered"];

const EMAIL_TEMPLATES = [
  { key: "standard", label: "Standard Dispatch" },
  { key: "express", label: "Express Shipping" },
  { key: "delayed", label: "Dispatch Note (Delayed)" },
  { key: "custom", label: "Custom Message" },
];

/**
 * Fulfillment statuses only move forward (e.g. processing cannot go back to pending).
 * Terminal states (delivered, cancelled, refunded) are locked.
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

const AdminOrderDetailsPage = () => {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const ordersBasePath = pathname.startsWith("/admin") ? "/admin/orders" : "/seller/orders";
  const [order, setOrder] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isApprovingReturn, setIsApprovingReturn] = useState(false);
  const [isRejectingReturn, setIsRejectingReturn] = useState(false);
  const [isRefundingReturn, setIsRefundingReturn] = useState(false);
  const [isProcessingExchange, setIsProcessingExchange] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Delivered, Cancel & Return Refund confirmation modals
  const [showDeliveredModal, setShowDeliveredModal] = useState(false);
  const [showCancelOrderModal, setShowCancelOrderModal] = useState(false);
  const [adminCancelReason, setAdminCancelReason] = useState("Out of stock / Unable to fulfill");
  const [isCancellingOrder, setIsCancellingOrder] = useState(false);
  const [showRefundReturnModal, setShowRefundReturnModal] = useState(false);
  const [refundReferenceInput, setRefundReferenceInput] = useState("");
  const [refundNoteInput, setRefundNoteInput] = useState("Return received & verified at warehouse");

  // Manual shipment state (Platform, AWB, Tracking Link, Email Template, Subject, Body)
  const [selectedPlatform, setSelectedPlatform] = useState("shiprocket");
  const [customPlatformLabel, setCustomPlatformLabel] = useState("");
  const [trackingInput, setTrackingInput] = useState("");
  const [trackingUrlInput, setTrackingUrlInput] = useState("");
  const [markAsShipped, setMarkAsShipped] = useState(true);

  // Shiprocket automated fulfillment state
  const [dispatchMode, setDispatchMode] = useState("shiprocket"); // "shiprocket" | "manual"
  const [srWeightKg, setSrWeightKg] = useState("0.5");
  const [srLengthCm, setSrLengthCm] = useState("20");
  const [srBreadthCm, setSrBreadthCm] = useState("15");
  const [srHeightCm, setSrHeightCm] = useState("10");
  const [srSchedulePickup, setSrSchedulePickup] = useState(false);
  const [srCouriers, setSrCouriers] = useState([]);
  const [srSelectedCourierId, setSrSelectedCourierId] = useState("");
  const [isCheckingRates, setIsCheckingRates] = useState(false);
  const [isManifesting, setIsManifesting] = useState(false);
  const [isRetryingAwb, setIsRetryingAwb] = useState(false);
  const [isSchedulingPickup, setIsSchedulingPickup] = useState(false);
  const [isFetchingDoc, setIsFetchingDoc] = useState("");
  const [isCancellingShipment, setIsCancellingShipment] = useState(false);
  const [isSyncingStatus, setIsSyncingStatus] = useState(false);

  const [selectedTemplate, setSelectedTemplate] = useState("standard");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");

  const [isEditingTracking, setIsEditingTracking] = useState(false);
  const [isSavingShipment, setIsSavingShipment] = useState(false);
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  // Email Preview Modal
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);

  const getEffectivePlatformLabel = (platformId = selectedPlatform, customLabel = customPlatformLabel) => {
    if (platformId === "other") return customLabel.trim() || "Courier";
    const found = SHIPPING_PLATFORMS.find((p) => p.id === platformId);
    return found?.label || "Courier";
  };

  const generateEmailContent = (tplKey, orderObj, platformId, customLabel, awb, url) => {
    if (!orderObj) return { subject: "", body: "" };
    const recipientName = orderObj.shippingAddress?.fullName || orderObj.user?.name || "Valued Customer";
    const platformLabel = getEffectivePlatformLabel(platformId, customLabel);
    const tracking = String(awb || "").trim() || "[AWB ID]";
    const trackLink = String(url || "").trim();

    if (tplKey === "standard") {
      return {
        subject: `Order #${orderObj.orderNumber} shipped — ${platformLabel} tracking ${tracking}`,
        body: `Hello ${recipientName},\n\nYour LyZov order #${orderObj.orderNumber} has been dispatched.\n\nCourier / Platform: ${platformLabel}\nTracking / AWB ID: ${tracking}${trackLink ? `\nTrack package: ${trackLink}` : ""}\n\nYou can also check your order progress anytime from your LyZov account.\n\nThank you for choosing LyZov.`,
      };
    }

    if (tplKey === "express") {
      return {
        subject: `🚀 Priority Dispatch: Order #${orderObj.orderNumber} is on its way!`,
        body: `Dear ${recipientName},\n\nExciting news! Your order #${orderObj.orderNumber} has been shipped via Express Delivery (${platformLabel}).\n\nAWB Tracking ID: ${tracking}${trackLink ? `\nLive Tracking Link: ${trackLink}` : ""}\n\nExpected delivery within 2-4 business days.\n\nBest regards,\nTeam LyZov`,
      };
    }

    if (tplKey === "delayed") {
      return {
        subject: `Order #${orderObj.orderNumber} dispatched — Thank you for your patience`,
        body: `Hello ${recipientName},\n\nThank you so much for your patience! Your order #${orderObj.orderNumber} is now fully packed and handed over to ${platformLabel}.\n\nTracking / AWB Number: ${tracking}${trackLink ? `\nTrack your package: ${trackLink}` : ""}\n\nWe appreciate your understanding and support!\n\nWarm regards,\nLyZov`,
      };
    }

    // Custom
    return {
      subject: `Update regarding your LyZov order #${orderObj.orderNumber}`,
      body: `Hello ${recipientName},\n\n`,
    };
  };

  const loadOrder = async ({ silent = false } = {}) => {
    try {
      if (!silent) setIsLoading(true);
      const res = await orderService.getOrderById(orderId);
      const o = res.data;
      setOrder(o);

      if (o) {
        const plat = o.shippingPlatform || "shiprocket";
        setSelectedPlatform(plat);
        setCustomPlatformLabel(o.shippingPlatformLabel || "");
        setTrackingInput(o.trackingNumber || "");
        const computedUrl = buildTrackingUrl(plat, o.trackingNumber, o.trackingUrl);
        setTrackingUrlInput(computedUrl || "");

        const initialTpl = generateEmailContent("standard", o, plat, o.shippingPlatformLabel, o.trackingNumber, computedUrl);
        setEmailSubject(initialTpl.subject);
        setEmailBody(initialTpl.body);

        // Pre-populate Shiprocket package dimensions across all ordered products
        let totalWeightKg = 0;
        let maxL = 0;
        let maxB = 0;
        let sumH = 0;
        for (const item of o.items || []) {
          const qty = Math.max(1, Number(item.quantity) || 1);
          const prod = item.product && typeof item.product === "object" ? item.product : null;
          if (prod?.weight) {
            const m = String(prod.weight).match(/\d+(\.\d+)?/);
            if (m) {
              const num = parseFloat(m[0]);
              const rawLower = String(prod.weight).toLowerCase();
              const kg = rawLower.includes("kg")
                ? num
                : rawLower.includes("g")
                ? num / 1000
                : num > 25
                ? num / 1000
                : num;
              totalWeightKg += kg * qty;
            }
          }
          const l = parseFloat(prod?.packagingSizeLength || prod?.productSizeLength);
          const b = parseFloat(prod?.packagingSizeWidth || prod?.productSizeWidth);
          const h = parseFloat(prod?.packagingSizeHeight || prod?.productSizeHeight);
          if (Number.isFinite(l) && l > 0) maxL = Math.max(maxL, l);
          if (Number.isFinite(b) && b > 0) maxB = Math.max(maxB, b);
          if (Number.isFinite(h) && h > 0) sumH += h * qty;
        }
        if (totalWeightKg > 0) setSrWeightKg(String(Number(Math.max(0.1, totalWeightKg).toFixed(2))));
        if (maxL > 0) setSrLengthCm(String(maxL));
        if (maxB > 0) setSrBreadthCm(String(maxB));
        if (sumH > 0) setSrHeightCm(String(sumH));
      }
    } catch (err) {
      if (!silent) {
        toast.error(err.response?.data?.message || "Could not load order");
        navigate(ordersBasePath);
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    loadOrder();
  }, [orderId]);

  const handlePlatformChange = (newPlatform) => {
    setSelectedPlatform(newPlatform);
    const computed = buildTrackingUrl(newPlatform, trackingInput);
    setTrackingUrlInput(computed);

    const updated = generateEmailContent(selectedTemplate, order, newPlatform, customPlatformLabel, trackingInput, computed);
    setEmailSubject(updated.subject);
    setEmailBody(updated.body);
  };

  const handleAwbChange = (val) => {
    setTrackingInput(val);
    const computed = buildTrackingUrl(selectedPlatform, val);
    setTrackingUrlInput(computed);

    const updated = generateEmailContent(selectedTemplate, order, selectedPlatform, customPlatformLabel, val, computed);
    setEmailSubject(updated.subject);
    setEmailBody(updated.body);
  };

  const handleTemplateSelect = (tplKey) => {
    setSelectedTemplate(tplKey);
    const updated = generateEmailContent(tplKey, order, selectedPlatform, customPlatformLabel, trackingInput, trackingUrlInput);
    setEmailSubject(updated.subject);
    setEmailBody(updated.body);
  };

  const handlePreviewEmail = async () => {
    if (!trackingInput.trim()) {
      toast.error("Please enter a tracking / AWB number first");
      return;
    }
    try {
      setIsGeneratingPreview(true);
      const res = await orderService.previewShipmentEmail(orderId, {
        shippingPlatform: selectedPlatform,
        shippingPlatformLabel: customPlatformLabel,
        trackingNumber: trackingInput.trim(),
        trackingUrl: trackingUrlInput.trim(),
      });
      setPreviewData(res.data);
      setShowPreviewModal(true);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not generate email preview");
    } finally {
      setIsGeneratingPreview(false);
    }
  };

  const handleSaveShipment = async ({ sendEmail = true }) => {
    const cleanAwb = trackingInput.trim();
    if (!cleanAwb) {
      toast.error("Please enter a valid tracking or AWB number");
      return;
    }

    if (sendEmail && !emailBody.trim()) {
      toast.error("Email message body cannot be empty when sending email");
      return;
    }

    const payload = {
      shippingPlatform: selectedPlatform,
      shippingPlatformLabel: selectedPlatform === "other" ? customPlatformLabel : undefined,
      trackingNumber: cleanAwb,
      trackingUrl: trackingUrlInput.trim(),
      markAsShipped,
      emailSubject: emailSubject.trim(),
      emailBody: emailBody.trim(),
      sendInAppNotification: true,
    };

    try {
      if (sendEmail) {
        setIsSendingEmail(true);
        const res = await orderService.notifyOrderShipment(orderId, payload);
        await loadOrder({ silent: true });
        if (res.data?.emailSent) {
          toast.success(`Shipment details saved & email sent to customer! ✓`);
        } else if (res.data?.emailError) {
          toast.warning(`Shipment details saved & status updated! (Email issue: ${res.data.emailError})`);
        } else {
          toast.success(`Shipment details saved & status updated! ✓`);
        }
      } else {
        setIsSavingShipment(true);
        await orderService.saveOrderShipment(orderId, payload);
        await loadOrder({ silent: true });
        toast.success(`Shipment details saved & in-app notification sent to customer! ✓`);
      }
      setIsEditingTracking(false);
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Failed to save shipment details");
    } finally {
      setIsSendingEmail(false);
      setIsSavingShipment(false);
    }
  };

  const handleCopyTracking = () => {
    if (order?.trackingNumber) {
      navigator.clipboard.writeText(order.trackingNumber);
      toast.success("Tracking / AWB copied to clipboard!");
    }
  };

  const updateOrder = async (payload, message) => {
    try {
      setIsUpdatingStatus(true);
      await orderService.updateOrderStatus(orderId, payload);
      await loadOrder({ silent: true });
      toast.success(message);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update order");
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleStatusSelectChange = (newStatus) => {
    if (newStatus === "delivered") {
      setShowDeliveredModal(true);
      return;
    }
    if (newStatus === "cancelled") {
      setAdminCancelReason("Out of stock / Unable to fulfill");
      setShowCancelOrderModal(true);
      return;
    }
    updateOrder({ status: newStatus }, "Order status updated");
  };

  const handleConfirmDelivered = async () => {
    await updateOrder({ status: "delivered" }, "Order marked as delivered ✓");
    setShowDeliveredModal(false);
  };

  const handleConfirmAdminCancel = async () => {
    try {
      setIsCancellingOrder(true);
      const res = await orderService.adminCancelOrder(
        orderId,
        adminCancelReason.trim() || "Cancelled by seller/admin"
      );
      toast.success(
        res?.data?.orderStatus === "refunded"
          ? "Order cancelled, Shiprocket pickup stopped & Razorpay refund issued! ✓"
          : "Order cancelled & Shiprocket pickup stopped! ✓"
      );
      setShowCancelOrderModal(false);
      await loadOrder({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to cancel order");
    } finally {
      setIsCancellingOrder(false);
    }
  };

  const handleCheckRates = async () => {
    try {
      setIsCheckingRates(true);
      const res = await shippingService.checkServiceability({
        orderId,
        weightKg: Number(srWeightKg) || 0.5,
        lengthCm: Number(srLengthCm) || 20,
        breadthCm: Number(srBreadthCm) || 15,
        heightCm: Number(srHeightCm) || 10,
      });
      const couriers = res?.data?.couriers || [];
      setSrCouriers(couriers);
      if (couriers.length === 0) {
        toast.warn("No serviceable Shiprocket couriers returned for this pincode/weight.");
      } else {
        toast.success(`Found ${couriers.length} serviceable courier(s)!`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to fetch Shiprocket courier rates");
    } finally {
      setIsCheckingRates(false);
    }
  };

  const handleManifestShiprocket = async () => {
    try {
      setIsManifesting(true);
      const res = await shippingService.manifestOrder(orderId, {
        weightKg: Number(srWeightKg) || 0.5,
        lengthCm: Number(srLengthCm) || 20,
        breadthCm: Number(srBreadthCm) || 15,
        heightCm: Number(srHeightCm) || 10,
        courierId: srSelectedCourierId ? Number(srSelectedCourierId) : undefined,
        schedulePickup: srSchedulePickup,
      });
      if (res?.partialManifest) {
        toast.warning(res.message || "Order created in Shiprocket; AWB pending retry.");
      } else {
        toast.success(res?.message || "Manifested successfully with Shiprocket!");
      }
      await loadOrder({ silent: true });
    } catch (err) {
      toast.error("Manifestation failed: " + (err.response?.data?.message || err.message));
    } finally {
      setIsManifesting(false);
    }
  };

  const handleRetryAwb = async (shipmentId) => {
    try {
      setIsRetryingAwb(true);
      const res = await shippingService.assignAwb(shipmentId, {
        courierId: srSelectedCourierId ? Number(srSelectedCourierId) : undefined,
      });
      toast.success(res?.message || "AWB assigned successfully!");
      await loadOrder({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.message || "AWB assignment failed");
    } finally {
      setIsRetryingAwb(false);
    }
  };

  const handleSchedulePickup = async (shipment) => {
    try {
      setIsSchedulingPickup(true);
      await shippingService.requestPickup({
        shipmentId: shipment._id,
        shiprocketShipmentId: shipment.shiprocketShipmentId,
      });
      toast.success("Courier pickup scheduled with Shiprocket!");
      await loadOrder({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not schedule pickup");
    } finally {
      setIsSchedulingPickup(false);
    }
  };

  const handleOpenShipmentDoc = async (docType, shipment) => {
    const identifier = shipment.waybillNumber || shipment.shiprocketShipmentId || shipment.shiprocketOrderId || shipment._id;
    try {
      setIsFetchingDoc(docType);
      let url = null;
      if (docType === "label") {
        const res = await shippingService.getShippingLabel(identifier);
        url = res?.data?.labelUrl;
      } else if (docType === "invoice") {
        const res = await shippingService.getShippingInvoice(shipment.shiprocketOrderId || identifier);
        url = res?.data?.invoiceUrl;
      } else if (docType === "manifest") {
        const res = await shippingService.generateManifest({
          shipmentId: shipment._id,
          shipmentIds: shipment.shiprocketShipmentId ? [shipment.shiprocketShipmentId] : [],
        });
        url = res?.data?.manifestUrl;
      }
      if (url) {
        window.open(url, "_blank", "noopener,noreferrer");
        await loadOrder({ silent: true });
      } else {
        toast.info(`No ${docType} PDF URL returned (offline/simulated mode or not yet available).`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to generate ${docType}`);
    } finally {
      setIsFetchingDoc("");
    }
  };

  const handleCancelShiprocketShipment = async (shipment) => {
    const identifier = shipment.waybillNumber || shipment.shiprocketOrderId || shipment._id;
    try {
      setIsCancellingShipment(true);
      await shippingService.cancelShipment(identifier);
      toast.success("Shiprocket shipment cancelled");
      await loadOrder({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to cancel shipment");
    } finally {
      setIsCancellingShipment(false);
    }
  };

  const handleSyncLiveStatus = async (shipment) => {
    const identifier = shipment.waybillNumber || shipment.shiprocketShipmentId || shipment._id;
    try {
      setIsSyncingStatus(true);
      const res = await shippingService.syncShipmentStatus(identifier);
      toast.success(res?.message || "Synced latest tracking status from Shiprocket!");
      await loadOrder({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not sync live status");
    } finally {
      setIsSyncingStatus(false);
    }
  };

  const handleApproveReturn = async () => {
    try {
      setIsApprovingReturn(true);
      await orderService.approveReturn(orderId);
      toast.success("Return approved & Shiprocket reverse pickup registered!");
      loadOrder();
    } catch (err) {
      toast.error("Approval failed: " + (err.response?.data?.message || err.message));
    } finally {
      setIsApprovingReturn(false);
    }
  };

  const handleRejectReturn = async () => {
    const reason = window.prompt("Enter reason for declining this return request:", "Item not eligible for return");
    if (reason === null) return;
    try {
      setIsRejectingReturn(true);
      await orderService.rejectReturn(orderId, { reason: reason.trim() });
      toast.success("Return request declined.");
      loadOrder();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not reject return request");
    } finally {
      setIsRejectingReturn(false);
    }
  };

  const handleOpenReturnRefundModal = () => {
    setRefundReferenceInput("");
    setRefundNoteInput("Return received & verified at warehouse");
    setShowRefundReturnModal(true);
  };

  const handleCompleteReturnRefund = async () => {
    if (order?.paymentMethod === "cod" && !refundReferenceInput.trim()) {
      toast.error("Please enter the UPI or Bank UTR reference number for this COD refund.");
      return;
    }
    try {
      setIsRefundingReturn(true);
      await orderService.completeReturnRefund(orderId, {
        refundReference: refundReferenceInput.trim() || undefined,
        note: refundNoteInput.trim() || "Return received & verified — refund issued",
      });
      toast.success("Return completed, stock restored & refund issued! ✓");
      setShowRefundReturnModal(false);
      loadOrder();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to complete return refund");
    } finally {
      setIsRefundingReturn(false);
    }
  };

  const handleProcessExchange = async () => {
    try {
      setIsProcessingExchange(true);
      const res = await orderService.processExchange(orderId);
      toast.success(`Exchange processed! New replacement order: ${res.data.replacementOrder?.orderNumber}`);
      loadOrder();
    } catch (err) {
      toast.error("Exchange processing failed: " + (err.response?.data?.message || err.message));
    } finally {
      setIsProcessingExchange(false);
    }
  };

  /** Build a WhatsApp deep-link with pre-filled tracking message for the customer */
  const buildWhatsAppLink = () => {
    if (!order) return "#";
    const phone = order.shippingAddress?.phone?.replace(/\D/g, "") || "";
    const intlPhone = phone.startsWith("91") ? phone : `91${phone}`;
    const lines = [
      `Hi ${order.user?.name?.split(" ")[0] || "there"}! 👋`,
      ``,
      `Your *LyZov* order *#${order.orderNumber}* has been ${order.orderStatus === "shipped" ? "shipped! 🚚" : "updated."}`,
      order.trackingNumber
        ? `Tracking / AWB: *${order.trackingNumber}*`
        : `Your tracking ID will be shared within 2 business days.`,
      `Estimated delivery: 7–10 business days from order date.`,
      ``,
      `Track your order anytime: ${window.location.origin}/track`,
      ``,
      `Thank you for shopping with LyZov! 🛍️`,
    ];
    return `https://wa.me/${intlPhone}?text=${encodeURIComponent(lines.join("\n"))}`;
  };

  if (isLoading) return <div className="py-12 text-center text-sm text-stone">Loading order details...</div>;
  if (!order) return null;

  const isDelivered = order.orderStatus === "delivered";
  const isLockedTerminal = ["delivered", "cancelled", "refunded"].includes(order.orderStatus);

  return (
    <>
      {/* ── Rendered Email Preview Modal ── */}
      <Modal
        isOpen={showPreviewModal}
        onClose={() => setShowPreviewModal(false)}
        title="Shipment Email Preview"
        size="md"
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-hairline bg-[var(--bg-subtle)] p-3.5 text-xs dark:border-hairline-dark flex flex-col gap-1.5">
            <div>
              <span className="font-bold text-stone uppercase">To: </span>
              <span className="font-semibold text-[var(--ink)]">{previewData?.recipientEmail || order?.user?.email || "Customer"}</span>
            </div>
            <div>
              <span className="font-bold text-stone uppercase">Subject: </span>
              <span className="font-semibold text-[var(--ink)]">{emailSubject || previewData?.emailSubject}</span>
            </div>
            {(trackingUrlInput || previewData?.trackingUrl) && (
              <div className="truncate">
                <span className="font-bold text-stone uppercase">Tracking URL: </span>
                <span className="text-[var(--accent)]">{trackingUrlInput || previewData?.trackingUrl}</span>
              </div>
            )}
          </div>

          <pre className="whitespace-pre-wrap rounded-xl border border-border bg-[var(--surface)] p-4 text-xs leading-relaxed font-sans text-[var(--ink)] max-h-64 overflow-y-auto">
            {emailBody || previewData?.emailBody}
          </pre>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="secondary" onClick={() => setShowPreviewModal(false)}>
              Close
            </Button>
            <Button
              variant="primary"
              isLoading={isSendingEmail}
              onClick={async () => {
                setShowPreviewModal(false);
                await handleSaveShipment({ sendEmail: true });
              }}
            >
              Send This Email Now
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Delivered confirmation modal (uses app's Modal component) ── */}
      <Modal
        isOpen={showDeliveredModal}
        onClose={() => !isUpdatingStatus && setShowDeliveredModal(false)}
        title="Mark as Delivered?"
        size="sm"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-sm text-amber-900 dark:text-amber-200">
              This action <strong>cannot be undone.</strong> Once delivered, this order cannot be reverted to shipped, processing, or pending.
            </p>
          </div>

          <div className="rounded-lg border border-hairline bg-[var(--bg-subtle)] px-4 py-3 dark:border-hairline-dark">
            <p className="text-sm font-semibold">Order {order.orderNumber}</p>
            <p className="text-xs text-stone mt-0.5">Customer: {order.user?.name || "—"}</p>
          </div>

          <div className="flex justify-end gap-3 pt-1">
            <Button
              variant="secondary"
              onClick={() => setShowDeliveredModal(false)}
              disabled={isUpdatingStatus}
            >
              Cancel
            </Button>
            <Button
              id="admin-order-detail-confirm-delivered-btn"
              variant="primary"
              isLoading={isUpdatingStatus}
              onClick={handleConfirmDelivered}
            >
              Yes, Mark Delivered
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Cancel Order & Auto-Refund Modal ── */}
      <Modal
        isOpen={showCancelOrderModal}
        onClose={() => !isCancellingOrder && setShowCancelOrderModal(false)}
        title="Cancel Order & Stop Shipment?"
        size="sm"
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 dark:border-red-900/50 dark:bg-red-950/30">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
            <p className="text-xs text-red-900 dark:text-red-200 leading-relaxed">
              This will immediately <strong>cancel the Shiprocket AWB &amp; pickup</strong>, restore product stock, unlock any used coupon, void seller payout, and{" "}
              {order.paymentMethod === "razorpay" && order.isPaid ? (
                <strong>automatically refund {formatCurrency(order.totalPrice)} via Razorpay</strong>
              ) : (
                <strong>mark this COD order as cancelled</strong>
              )}
              .
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-stone">Cancellation Reason (sent to customer)</label>
            <input
              type="text"
              value={adminCancelReason}
              onChange={(e) => setAdminCancelReason(e.target.value)}
              placeholder="e.g. Out of stock / Quality check failed"
              className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] outline-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-1">
            <Button
              variant="secondary"
              onClick={() => setShowCancelOrderModal(false)}
              disabled={isCancellingOrder}
            >
              Keep Order
            </Button>
            <Button
              variant="danger"
              isLoading={isCancellingOrder}
              onClick={handleConfirmAdminCancel}
            >
              Confirm Cancel{order.paymentMethod === "razorpay" && order.isPaid ? " & Refund" : ""}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Complete Return & Issue Refund Modal ── */}
      <Modal
        isOpen={showRefundReturnModal}
        onClose={() => !isRefundingReturn && setShowRefundReturnModal(false)}
        title="Complete Return & Issue Refund"
        size="md"
      >
        <div className="flex flex-col gap-4">
          {order.paymentMethod === "cod" ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200 flex flex-col gap-2">
              <p className="font-bold text-sm">
                Cash on Delivery Return — Transfer {formatCurrency(order.totalPrice)} to Customer
              </p>
              {order.returnPayoutDetails?.upiId ? (
                <p>
                  Customer UPI ID:{" "}
                  <span className="font-mono font-bold text-sm bg-white/80 dark:bg-stone-900 px-2 py-0.5 rounded">
                    {order.returnPayoutDetails.upiId}
                  </span>
                </p>
              ) : order.returnPayoutDetails?.accountNumber ? (
                <div className="flex flex-col gap-0.5">
                  <p>
                    Account Holder: <strong>{order.returnPayoutDetails.accountHolderName}</strong>
                  </p>
                  <p>
                    Account No: <span className="font-mono font-bold">{order.returnPayoutDetails.accountNumber}</span> · IFSC:{" "}
                    <span className="font-mono font-bold">{order.returnPayoutDetails.ifscCode}</span>
                  </p>
                </div>
              ) : (
                <p className="italic">
                  No UPI/Bank details stored on order — verify destination with customer ({order.shippingAddress?.phone}) before transferring.
                </p>
              )}
              <p className="text-[11px] opacity-85">
                Transfer the refund via UPI/NEFT first, then paste the 12-digit UTR / transaction reference below.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
              This order was paid online via <strong>Razorpay</strong>. Confirming below will{" "}
              <strong>automatically trigger a {formatCurrency(order.totalPrice)} Razorpay refund</strong> back to the customer&apos;s original payment method, restore item inventory, and void seller payout.
            </div>
          )}

          {order.paymentMethod === "cod" && (
            <div>
              <label className="text-xs font-semibold text-stone">
                UPI / Bank UTR Reference Number <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={refundReferenceInput}
                onChange={(e) => setRefundReferenceInput(e.target.value)}
                placeholder="e.g. 435219874512 (UTR / UPI Ref)"
                className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] px-3 py-2 text-sm font-mono text-[var(--ink)] outline-none"
              />
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-stone">Inspection / Refund Note</label>
            <input
              type="text"
              value={refundNoteInput}
              onChange={(e) => setRefundNoteInput(e.target.value)}
              placeholder="e.g. Return received & verified at warehouse"
              className="mt-1.5 w-full rounded-lg border border-border bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] outline-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-1">
            <Button
              variant="secondary"
              onClick={() => setShowRefundReturnModal(false)}
              disabled={isRefundingReturn}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              isLoading={isRefundingReturn}
              onClick={handleCompleteReturnRefund}
            >
              {order.paymentMethod === "cod"
                ? "Save UTR & Mark Refunded"
                : `Issue ${formatCurrency(order.totalPrice)} Razorpay Refund`}
            </Button>
          </div>
        </div>
      </Modal>

      <div className="flex flex-col gap-6">
        {/* Page header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={() => navigate(ordersBasePath)}
              className="mb-3 inline-flex items-center gap-2 text-sm text-stone hover:text-[var(--accent)]"
            >
              <ArrowLeft size={15} /> Back to Orders
            </button>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="font-display text-3xl tracking-tightest">{order.orderNumber}</h1>
              {order.returnStatus && order.returnStatus !== "Not Requested" && (
                <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  Return: {order.returnStatus}
                </span>
              )}
              {isDelivered && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  <Lock size={11} /> Delivered &amp; Locked
                </span>
              )}
              {order.orderStatus === "cancelled" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">
                  <Lock size={11} /> Cancelled &amp; Locked
                </span>
              )}
              {order.orderStatus === "refunded" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  <Lock size={11} /> Refunded &amp; Locked
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-stone">Placed on {formatDateTime(order.createdAt)}</p>
          </div>

          {/* Status selector + Cancel + WhatsApp button */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={order.orderStatus}
              disabled={isUpdatingStatus || isLockedTerminal}
              onChange={(e) => handleStatusSelectChange(e.target.value)}
              className="rounded-lg border border-ink/12 bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:border-cream/15 dark:bg-[var(--bg-raised)] dark:text-[var(--ink)]"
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

            {["pending", "processing"].includes(order.orderStatus) && (
              <button
                type="button"
                onClick={() => {
                  setAdminCancelReason("Out of stock / Unable to fulfill");
                  setShowCancelOrderModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              >
                Cancel Order{order.paymentMethod === "razorpay" && order.isPaid ? " & Refund" : ""}
              </button>
            )}

            {/* 1-click WhatsApp update button — free, opens WhatsApp with pre-filled message */}
            <a
              id="admin-order-detail-whatsapp-btn"
              href={buildWhatsAppLink()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-85"
              style={{ backgroundColor: "#25d366" }}
              title="Opens WhatsApp with pre-filled tracking message for the customer"
            >
              <MessageCircle size={15} /> Send WhatsApp Update
            </a>
          </div>
        </div>

        {/* Return / Exchange Alert Banner */}
        {order.returnStatus && order.returnStatus !== "Not Requested" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" size={20} />
                <div>
                  <h3 className="text-sm font-semibold">
                    Customer requested a {order.isExchange ? "Product Exchange" : "Return & Refund"} ({order.returnStatus})
                  </h3>
                  <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
                    Reason: <strong>{order.returnReason || "No reason provided"}</strong>
                  </p>
                  {order.exchangeDetails && (
                    <p className="mt-0.5 text-xs text-stone-600 dark:text-stone-300">
                      Exchange Details:{" "}
                      <strong>
                        {typeof order.exchangeDetails === "object"
                          ? JSON.stringify(order.exchangeDetails)
                          : order.exchangeDetails}
                      </strong>
                    </p>
                  )}
                  {!order.isExchange &&
                    order.paymentMethod === "cod" &&
                    (order.returnPayoutDetails?.upiId || order.returnPayoutDetails?.accountNumber) && (
                      <p className="mt-1 text-xs text-amber-950 dark:text-amber-100">
                        COD Refund To:{" "}
                        {order.returnPayoutDetails.upiId ? (
                          <span className="font-mono font-bold">UPI {order.returnPayoutDetails.upiId}</span>
                        ) : (
                          <span className="font-mono font-bold">
                            {order.returnPayoutDetails.accountHolderName} · A/C {order.returnPayoutDetails.accountNumber} · IFSC {order.returnPayoutDetails.ifscCode}
                          </span>
                        )}
                      </p>
                    )}
                  {order.returnRejectionReason && order.returnStatus === "Rejected" && (
                    <p className="mt-0.5 text-xs text-red-700 dark:text-red-300">
                      Declined Reason: <strong>{order.returnRejectionReason}</strong>
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {order.returnStatus === "Requested" && (
                  <>
                    <button
                      type="button"
                      disabled={isApprovingReturn || isRejectingReturn}
                      onClick={handleApproveReturn}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle size={14} />
                      {isApprovingReturn ? "Scheduling..." : "Approve Return (Auto-Schedule Pickup)"}
                    </button>
                    <button
                      type="button"
                      disabled={isApprovingReturn || isRejectingReturn}
                      onClick={handleRejectReturn}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {isRejectingReturn ? "Declining..." : "Reject Return"}
                    </button>
                  </>
                )}
                {!order.isExchange &&
                  ["Approved", "Picked Up", "Returned"].includes(order.returnStatus) && (
                    <button
                      type="button"
                      disabled={isRefundingReturn}
                      onClick={handleOpenReturnRefundModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <CheckCircle size={14} />
                      {isRefundingReturn ? "Issuing Refund..." : "Complete Return & Issue Refund"}
                    </button>
                  )}
                {order.isExchange &&
                  ["Approved", "Picked Up", "Returned"].includes(order.returnStatus) && (
                    <button
                      type="button"
                      disabled={isProcessingExchange}
                      onClick={handleProcessExchange}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <RefreshCw size={14} className={isProcessingExchange ? "animate-spin" : ""} />
                      {isProcessingExchange ? "Creating Replacement..." : "Process Exchange (Auto-Ship Replacement)"}
                    </button>
                  )}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
          {/* Products section */}
          <section className="card-surface p-5">
            <h2 className="mb-4 text-lg font-semibold">Products</h2>
            <div className="flex flex-col divide-y divide-hairline dark:divide-hairline-dark">
              {(order.items || order.orderItems || []).map((item, index) => {
                const product = item.product && typeof item.product === "object" ? item.product : null;
                const image = item.image || product?.images?.[0]?.url;
                return (
                  <div
                    key={`${item.product?._id || item.product || item.name}-${index}`}
                    className="flex gap-4 py-4 first:pt-0 last:pb-0"
                  >
                    <img
                      src={image || "https://via.placeholder.com/96?text=Product"}
                      alt={item.name}
                      className="h-24 w-20 rounded-lg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      {product?.slug ? (
                        <Link
                          to={`/product/${product.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold hover:text-[var(--accent)]"
                        >
                          {item.name}
                        </Link>
                      ) : (
                        <p className="font-semibold">{item.name}</p>
                      )}
                      <p className="mt-1 text-sm text-stone">
                        Qty {item.quantity}
                        {item.color ? ` · ${item.color}` : ""}
                        {item.size ? ` · ${item.size}` : ""}
                      </p>
                      <p className="mt-2 font-semibold tabular-nums whitespace-nowrap">
                        {formatCurrency(item.price * item.quantity)}
                      </p>
                      {product?.slug ? (
                        <Link
                          to={`/product/${product.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                        >
                          View product <ExternalLink size={12} />
                        </Link>
                      ) : (
                        <span className="mt-2 inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400 font-medium">
                          Product no longer exists in catalog
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="flex flex-col gap-6">
            {/* ── Shipment & Courier Card (Shiprocket Automated + Manual Fallback) ── */}
            <section className="card-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  <Truck size={18} className="text-[var(--accent)]" /> Shipment &amp; Dispatch
                </h2>
                {order.trackingNumber && !["cancelled", "refunded"].includes(order.orderStatus) && (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    AWB Assigned
                  </span>
                )}
              </div>

              {(() => {
                const forwardShipment = (order.shipments || []).find(
                  (s) => s.direction !== "reverse" && s.status !== "Cancelled"
                );
                const reverseShipment = (order.shipments || []).find(
                  (s) => s.direction === "reverse" && s.status !== "Cancelled"
                );

                return (
                  <div className="flex flex-col gap-4">
                    {["cancelled", "refunded"].includes(order.orderStatus) && !forwardShipment ? (
                      <div className="rounded-xl border border-hairline bg-[var(--bg-subtle)] p-3.5 text-xs text-stone dark:border-hairline-dark flex items-center gap-2">
                        <Lock size={14} className="shrink-0" />
                        <span>
                          Forward dispatch is locked because this order has been{" "}
                          <strong className="text-[var(--ink)]">{order.orderStatus}</strong>.
                        </span>
                      </div>
                    ) : (
                      <>
                    {/* Mode Switcher Tabs */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1 border border-border">
                      <button
                        type="button"
                        onClick={() => setDispatchMode("shiprocket")}
                        className={`rounded-lg py-1.5 text-xs font-bold transition-all ${
                          dispatchMode === "shiprocket"
                            ? "bg-[var(--surface)] text-[var(--accent)] shadow-sm"
                            : "text-stone hover:text-[var(--ink)]"
                        }`}
                      >
                        Shiprocket Automated
                      </button>
                      <button
                        type="button"
                        onClick={() => setDispatchMode("manual")}
                        className={`rounded-lg py-1.5 text-xs font-bold transition-all ${
                          dispatchMode === "manual"
                            ? "bg-[var(--surface)] text-[var(--accent)] shadow-sm"
                            : "text-stone hover:text-[var(--ink)]"
                        }`}
                      >
                        Manual AWB &amp; Email
                      </button>
                    </div>

                    {dispatchMode === "shiprocket" ? (
                      forwardShipment ? (
                        <div className="flex flex-col gap-3">
                          <div className="p-3.5 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-bg,rgba(197,160,89,0.08))] flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-stone">
                                {forwardShipment.courierName || "Shiprocket"} · {forwardShipment.status}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  Auto-Shipped
                                </span>
                                {forwardShipment.isTest && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                    Simulated
                                  </span>
                                )}
                              </div>
                            </div>
                            {forwardShipment.waybillNumber ? (
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-mono font-extrabold text-base text-[var(--accent)]">
                                  {forwardShipment.waybillNumber}
                                </p>
                                <button
                                  type="button"
                                  onClick={handleCopyTracking}
                                  title="Copy AWB Number"
                                  className="p-1.5 rounded-lg border border-border bg-white text-xs text-[var(--ink)] dark:bg-stone-900"
                                >
                                  <Copy size={13} />
                                </button>
                              </div>
                            ) : (
                              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                                Order created in Shiprocket — AWB assignment pending.
                              </p>
                            )}
                            <div className="text-[11px] text-stone flex flex-wrap gap-x-3 gap-y-1">
                              {forwardShipment.shiprocketOrderId && (
                                <span>SR Order: #{forwardShipment.shiprocketOrderId}</span>
                              )}
                              {forwardShipment.shiprocketShipmentId && (
                                <span>Shipment: #{forwardShipment.shiprocketShipmentId}</span>
                              )}
                              {forwardShipment.pickupScheduledDate && (
                                <span>Pickup: {forwardShipment.pickupScheduledDate}</span>
                              )}
                            </div>
                          </div>

                          {!forwardShipment.waybillNumber && (
                            <button
                              type="button"
                              onClick={() => handleRetryAwb(forwardShipment._id)}
                              disabled={isRetryingAwb}
                              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                            >
                              <RefreshCw size={13} className={isRetryingAwb ? "animate-spin" : ""} />
                              {isRetryingAwb ? "Assigning AWB..." : "Retry AWB Assignment"}
                            </button>
                          )}

                          {forwardShipment.waybillNumber && (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => handleOpenShipmentDoc("label", forwardShipment)}
                                disabled={isFetchingDoc === "label"}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:opacity-85 disabled:opacity-50"
                              >
                                <FileText size={13} />
                                {isFetchingDoc === "label" ? "Loading..." : "Label PDF"}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenShipmentDoc("invoice", forwardShipment)}
                                disabled={isFetchingDoc === "invoice"}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:opacity-85 disabled:opacity-50"
                              >
                                <FileText size={13} />
                                {isFetchingDoc === "invoice" ? "Loading..." : "Invoice PDF"}
                              </button>
                              {!["Pickup Scheduled", "Picked Up", "In Transit", "Out for Delivery", "Delivered"].includes(
                                forwardShipment.status
                              ) && (
                                <button
                                  type="button"
                                  onClick={() => handleSchedulePickup(forwardShipment)}
                                  disabled={isSchedulingPickup}
                                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  <Truck size={13} />
                                  {isSchedulingPickup ? "Scheduling..." : "Schedule Pickup"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenShipmentDoc("manifest", forwardShipment)}
                                disabled={isFetchingDoc === "manifest"}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:opacity-85 disabled:opacity-50"
                              >
                                <FileText size={13} />
                                {isFetchingDoc === "manifest" ? "Loading..." : "Manifest PDF"}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSyncLiveStatus(forwardShipment)}
                                disabled={isSyncingStatus}
                                className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:opacity-85 disabled:opacity-50"
                              >
                                <RefreshCw size={13} className={isSyncingStatus ? "animate-spin" : ""} />
                                {isSyncingStatus ? "Refreshing Status..." : "Refresh Live Status from Shiprocket"}
                              </button>
                            </div>
                          )}

                          {!["Delivered", "Cancelled", "RTO Delivered"].includes(forwardShipment.status) && (
                            <button
                              type="button"
                              onClick={() => handleCancelShiprocketShipment(forwardShipment)}
                              disabled={isCancellingShipment}
                              className="text-xs font-semibold text-red-600 hover:underline text-left w-fit disabled:opacity-50"
                            >
                              {isCancellingShipment ? "Cancelling..." : "Cancel Shiprocket Shipment"}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          <div className="grid grid-cols-4 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-stone mb-1">Wt (kg)</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                value={srWeightKg}
                                onChange={(e) => setSrWeightKg(e.target.value)}
                                className="w-full rounded-lg border border-border bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-stone mb-1">L (cm)</label>
                              <input
                                type="number"
                                min="1"
                                value={srLengthCm}
                                onChange={(e) => setSrLengthCm(e.target.value)}
                                className="w-full rounded-lg border border-border bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-stone mb-1">B (cm)</label>
                              <input
                                type="number"
                                min="1"
                                value={srBreadthCm}
                                onChange={(e) => setSrBreadthCm(e.target.value)}
                                className="w-full rounded-lg border border-border bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-stone mb-1">H (cm)</label>
                              <input
                                type="number"
                                min="1"
                                value={srHeightCm}
                                onChange={(e) => setSrHeightCm(e.target.value)}
                                className="w-full rounded-lg border border-border bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)]"
                              />
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={handleCheckRates}
                            disabled={isCheckingRates}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:opacity-85 disabled:opacity-50"
                          >
                            <RefreshCw size={13} className={isCheckingRates ? "animate-spin" : ""} />
                            {isCheckingRates ? "Checking Couriers..." : "Compare Shiprocket Courier Rates"}
                          </button>

                          {srCouriers.length > 0 && (
                            <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto rounded-xl border border-border p-2 bg-[var(--bg-subtle)]">
                              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer p-1">
                                <input
                                  type="radio"
                                  name="srCourier"
                                  checked={srSelectedCourierId === ""}
                                  onChange={() => setSrSelectedCourierId("")}
                                />
                                <span>Auto-assign best courier</span>
                              </label>
                              {srCouriers.map((c) => (
                                <label
                                  key={c.courierCompanyId}
                                  className="flex items-center justify-between gap-2 text-xs cursor-pointer p-1 rounded hover:bg-[var(--surface)]"
                                >
                                  <span className="flex items-center gap-2">
                                    <input
                                      type="radio"
                                      name="srCourier"
                                      checked={String(srSelectedCourierId) === String(c.courierCompanyId)}
                                      onChange={() => setSrSelectedCourierId(String(c.courierCompanyId))}
                                    />
                                    <span className="font-semibold">{c.courierName}</span>
                                  </span>
                                  <span className="text-stone whitespace-nowrap">
                                    ₹{c.rate} {c.estimatedDays ? `· ${c.estimatedDays}d` : ""}
                                  </span>
                                </label>
                              ))}
                            </div>
                          )}

                          <label className="flex items-center gap-2 text-xs text-stone cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={srSchedulePickup}
                              onChange={(e) => setSrSchedulePickup(e.target.checked)}
                              className="rounded accent-[var(--accent)]"
                            />
                            <span>Schedule courier pickup immediately</span>
                          </label>

                          <button
                            type="button"
                            onClick={handleManifestShiprocket}
                            disabled={isManifesting || ["cancelled", "refunded"].includes(order.orderStatus)}
                            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50 shadow-sm"
                          >
                            <Truck size={14} />
                            {isManifesting ? "Creating Shipment..." : "Ship with Shiprocket"}
                          </button>
                        </div>
                      )
                    ) : order.trackingNumber && !isEditingTracking ? (
                <div className="flex flex-col gap-3">
                  <div className="p-3.5 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-bg,rgba(197,160,89,0.08))] flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-stone block">
                        Carrier: {order.shippingPlatformLabel || getEffectivePlatformLabel(order.shippingPlatform)}
                      </span>
                      <p className="font-mono font-extrabold text-base text-[var(--accent)] tracking-wide mt-0.5">
                        {order.trackingNumber}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyTracking}
                        title="Copy AWB Number"
                        className="p-2 rounded-lg border border-border bg-white text-xs font-semibold text-[var(--ink)] hover:bg-[var(--bg-subtle)] dark:bg-stone-900 transition-colors"
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingTracking(true)}
                        title="Edit Shipment & Email Message"
                        className="p-2 rounded-lg border border-border bg-white text-xs font-semibold text-[var(--ink)] hover:bg-[var(--bg-subtle)] dark:bg-stone-900 transition-colors"
                      >
                        <Edit2 size={14} />
                      </button>
                    </div>
                  </div>

                  {order.trackingUrl && (
                    <div className="text-xs text-stone truncate">
                      <span className="font-semibold">Tracking Link: </span>
                      <a href={order.trackingUrl} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
                        {order.trackingUrl}
                      </a>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Link
                      to={`/track`}
                      target="_blank"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      <ExternalLink size={13} /> View Live Tracking Page (/track)
                    </Link>
                    <button
                      type="button"
                      onClick={() => setIsEditingTracking(true)}
                      className="text-xs text-stone hover:text-[var(--ink)] underline"
                    >
                      Edit Shipment / Resend Email
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {/* Step 1: Courier Platform Selector */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-stone mb-1">
                      1. Courier / Shipping Platform
                    </label>
                    <select
                      value={selectedPlatform}
                      onChange={(e) => handlePlatformChange(e.target.value)}
                      className="w-full rounded-xl border border-border bg-[var(--bg-subtle)] px-3.5 py-2.5 text-sm font-semibold text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      {SHIPPING_PLATFORMS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedPlatform === "other" && (
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-stone mb-1">
                        Custom Courier Name
                      </label>
                      <input
                        type="text"
                        value={customPlatformLabel}
                        onChange={(e) => {
                          setCustomPlatformLabel(e.target.value);
                          const updated = generateEmailContent(selectedTemplate, order, "other", e.target.value, trackingInput, trackingUrlInput);
                          setEmailSubject(updated.subject);
                          setEmailBody(updated.body);
                        }}
                        placeholder="e.g. Shadowfax, Professional Couriers"
                        className="w-full rounded-xl border border-border bg-[var(--bg-subtle)] px-3.5 py-2 text-sm font-semibold text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Step 2: AWB Tracking Number */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-stone mb-1">
                      2. Tracking / AWB Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={trackingInput}
                      onChange={(e) => handleAwbChange(e.target.value)}
                      placeholder="e.g. 142371908234 or BLUEDART-88219"
                      className="w-full rounded-xl border border-border bg-[var(--bg-subtle)] px-3.5 py-2.5 font-mono text-sm font-bold text-[var(--ink)] placeholder:text-stone/50 focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>

                  {/* Step 3: Tracking URL */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-stone mb-1">
                      3. Live Tracking Link (Optional)
                    </label>
                    <input
                      type="url"
                      value={trackingUrlInput}
                      onChange={(e) => setTrackingUrlInput(e.target.value)}
                      placeholder="https://www.courier.com/track/..."
                      className="w-full rounded-xl border border-border bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] placeholder:text-stone/50 focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>

                  {/* Mark as shipped toggle */}
                  {!["shipped", "delivered"].includes(order.orderStatus) && (
                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-border bg-[var(--bg-subtle)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={markAsShipped}
                        onChange={(e) => setMarkAsShipped(e.target.checked)}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <div className="text-xs">
                        <span className="font-semibold text-[var(--ink)] block">
                          Update order status to "Shipped"
                        </span>
                        <span className="text-stone">
                          Advances status stepper &amp; flags order as dispatched.
                        </span>
                      </div>
                    </label>
                  )}

                  {/* Step 4: Customizable Email Body & Templates */}
                  <div className="pt-2 border-t border-hairline dark:border-hairline-dark">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-stone flex items-center gap-1.5">
                        <Mail size={14} className="text-[var(--accent)]" /> 4. Customer Email Message &amp; Template
                      </label>
                    </div>

                    {/* Template Pills */}
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {EMAIL_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.key}
                          type="button"
                          onClick={() => handleTemplateSelect(tpl.key)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                            selectedTemplate === tpl.key
                              ? "bg-[var(--accent)] text-white shadow-sm"
                              : "bg-[var(--bg-subtle)] text-stone border border-border hover:bg-stone-200 dark:hover:bg-stone-800"
                          }`}
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>

                    {/* Email Subject Line */}
                    <div className="mb-2">
                      <span className="text-[11px] font-semibold text-stone block mb-1">Subject Line</span>
                      <input
                        type="text"
                        value={emailSubject}
                        onChange={(e) => setEmailSubject(e.target.value)}
                        placeholder="Subject line..."
                        className="w-full rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>

                    {/* Email Body Textarea */}
                    <div>
                      <span className="text-[11px] font-semibold text-stone block mb-1">Email Body Message</span>
                      <textarea
                        rows={4}
                        value={emailBody}
                        onChange={(e) => setEmailBody(e.target.value)}
                        placeholder="Type custom instructions, delivery notes, or customer message..."
                        className="w-full rounded-xl border border-border bg-[var(--bg-subtle)] p-3 text-xs leading-relaxed font-sans text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none resize-none"
                      />
                    </div>
                  </div>

                  {/* Actions & Live Email Preview */}
                  <div className="flex flex-col gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handlePreviewEmail}
                      disabled={isGeneratingPreview || !trackingInput.trim()}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-stone-200 dark:hover:bg-stone-800 transition-colors"
                    >
                      <Eye size={14} />
                      {isGeneratingPreview ? "Building Email Preview..." : "Preview rendered Email Modal"}
                    </button>

                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveShipment({ sendEmail: true })}
                        disabled={isSendingEmail || isSavingShipment || !trackingInput.trim()}
                        className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50 transition-opacity shadow-sm"
                      >
                        {isSendingEmail ? (
                          <>
                            <RefreshCw size={14} className="animate-spin" />
                            Sending Mail...
                          </>
                        ) : (
                          <>
                            <Send size={14} />
                            Send Email &amp; Assign Tracking
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSaveShipment({ sendEmail: false })}
                        disabled={isSendingEmail || isSavingShipment || !trackingInput.trim()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2.5 text-xs font-semibold text-stone hover:text-[var(--ink)] disabled:opacity-50"
                        title="Save tracking to database & send in-app notification without email"
                      >
                        Save (No Mail)
                      </button>
                    </div>

                    {isEditingTracking && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingTracking(false);
                        }}
                        className="text-xs text-center text-stone hover:underline mt-1"
                      >
                        Cancel Editing
                      </button>
                    )}
                  </div>
                </div>
              )}
                      </>
                    )}

                    {reverseShipment && (
                      <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs dark:border-amber-900/50 dark:bg-amber-950/30 flex flex-col gap-2">
                        <div>
                          <p className="font-bold text-amber-900 dark:text-amber-200">
                            Reverse Return Shipment ({reverseShipment.status})
                          </p>
                          <p className="mt-0.5 text-stone">
                            AWB: <span className="font-mono font-semibold">{reverseShipment.waybillNumber || "Pending"}</span>
                            {reverseShipment.shiprocketOrderId ? ` · SR #${reverseShipment.shiprocketOrderId}` : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {!reverseShipment.waybillNumber && (
                            <button
                              type="button"
                              onClick={() => handleRetryAwb(reverseShipment._id)}
                              disabled={isRetryingAwb}
                              className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                            >
                              {isRetryingAwb ? "Assigning..." : "Retry Reverse AWB"}
                            </button>
                          )}
                          {reverseShipment.waybillNumber && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleOpenShipmentDoc("label", reverseShipment)}
                                disabled={isFetchingDoc === "label"}
                                className="rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] dark:bg-stone-900"
                              >
                                Return Label PDF
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSyncLiveStatus(reverseShipment)}
                                disabled={isSyncingStatus}
                                className="rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] dark:bg-stone-900"
                              >
                                Refresh Status
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>

            {/* Customer */}
            <section className="card-surface p-5">
              <h2 className="mb-3 text-lg font-semibold">Customer</h2>
              <p className="font-medium">{order.user?.name}</p>
              <p className="text-sm text-stone">{order.user?.email}</p>
              <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-stone">Shipping Address</h3>
              <p className="mt-2 text-sm">
                {order.shippingAddress.fullName}, {order.shippingAddress.phone}
              </p>
              <p className="text-sm text-stone">
                {order.shippingAddress.addressLine1}
                {order.shippingAddress.addressLine2 ? `, ${order.shippingAddress.addressLine2}` : ""},{" "}
                {order.shippingAddress.city}, {order.shippingAddress.state}{" "}
                {order.shippingAddress.postalCode}, {order.shippingAddress.country}
              </p>
            </section>

            {/* Payment Summary */}
            <section className="card-surface p-5">
              <h2 className="mb-3 text-lg font-semibold">Payment Summary</h2>
              <div className="flex flex-col gap-2 text-sm">
                <div className="flex justify-between text-stone">
                  <span>Payment</span>
                  <span className="capitalize">
                    {order.paymentMethod} · {order.payment?.currency || order.paymentResult?.currency?.toUpperCase() || "INR"}
                  </span>
                </div>
                <div className="flex justify-between text-stone">
                  <span>Payment Status</span>
                  <span className="font-semibold capitalize">
                    {order.paymentStatus || (order.isPaid ? "captured" : "pending")}
                  </span>
                </div>
                {order.cancelReason && (
                  <div className="flex justify-between gap-4 text-red-600 dark:text-red-400 text-xs">
                    <span>Cancel Reason</span>
                    <span className="text-right font-medium">{order.cancelReason}</span>
                  </div>
                )}
                {Array.isArray(order.payment?.refunds) &&
                  order.payment.refunds.map((rf, idx) => (
                    <div
                      key={rf.refundId || idx}
                      className="flex justify-between gap-3 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 px-2.5 py-1.5 text-xs text-emerald-800 dark:text-emerald-200"
                    >
                      <span>
                        Refund ({rf.method === "manual_cod" ? "COD UTR" : "Razorpay"} · {rf.status || "processed"})
                      </span>
                      <span className="font-mono font-bold">
                        {rf.refundId} · {formatCurrency((rf.amount || 0) / 100)}
                      </span>
                    </div>
                  ))}
                <div className="flex justify-between gap-4 text-stone">
                  <span>Items</span>
                  <span className="tabular-nums whitespace-nowrap">{formatCurrency(order.itemsPrice)}</span>
                </div>
                <div className="flex justify-between gap-4 text-stone">
                  <span>Tax</span>
                  <span className="tabular-nums whitespace-nowrap">{formatCurrency(order.taxPrice)}</span>
                </div>
                <div className="flex justify-between gap-4 text-stone">
                  <span>Shipping</span>
                  <span className="tabular-nums whitespace-nowrap">{order.shippingPrice ? formatCurrency(order.shippingPrice) : "Free"}</span>
                </div>
                <div className="flex justify-between gap-4 border-t border-hairline pt-2 font-semibold dark:border-hairline-dark">
                  <span>Total</span>
                  <span className="tabular-nums whitespace-nowrap">{formatCurrency(order.totalPrice)}</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </>
  );
};

export default AdminOrderDetailsPage;
