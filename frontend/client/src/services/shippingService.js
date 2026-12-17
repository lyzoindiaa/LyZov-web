import api from "./api";

export const checkPincode = async (pincode, params = {}) => {
  const res = await api.get(`/shipping/pincode/${pincode}`, { params });
  return res.data;
};

export const checkServiceability = async (params) => {
  const res = await api.post("/shipping/serviceability", params);
  return res.data;
};

export const estimateRates = async (params) => {
  const res = await api.post("/shipping/estimate", params);
  return res.data;
};

export const trackOrder = async (waybill) => {
  const res = await api.get(`/shipping/track/${encodeURIComponent(waybill)}`);
  return res.data;
};

export const syncShipmentStatus = async (identifier) => {
  const res = await api.post(`/shipping/sync/${encodeURIComponent(identifier)}`);
  return res.data;
};

export const manifestOrder = async (orderId, payload = {}) => {
  const res = await api.post(`/shipping/order/${orderId}`, payload);
  return res.data;
};

export const assignAwb = async (shipmentId, payload = {}) => {
  const res = await api.post(`/shipping/awb/${shipmentId}`, payload);
  return res.data;
};

export const createReturnPickup = async (orderId, payload = {}) => {
  const res = await api.post(`/shipping/return/${orderId}`, payload);
  return res.data;
};

export const cancelShipment = async (identifier) => {
  const res = await api.post(`/shipping/cancel/${encodeURIComponent(identifier)}`);
  return res.data;
};

export const getShippingLabel = async (identifier) => {
  const res = await api.get(`/shipping/label/${encodeURIComponent(identifier)}`);
  return res.data;
};

export const getShippingInvoice = async (identifier) => {
  const res = await api.get(`/shipping/invoice/${encodeURIComponent(identifier)}`);
  return res.data;
};

export const generateManifest = async (payload = {}) => {
  const res = await api.post("/shipping/manifest", payload);
  return res.data;
};

export const requestPickup = async (params) => {
  const res = await api.post("/shipping/pickup-request", params);
  return res.data;
};

export const registerPickupLocation = async (payload) => {
  const res = await api.post("/shipping/pickup-location", payload);
  return res.data;
};

export const shippingService = {
  checkPincode,
  checkServiceability,
  estimateRates,
  trackOrder,
  syncShipmentStatus,
  manifestOrder,
  assignAwb,
  createReturnPickup,
  cancelShipment,
  getShippingLabel,
  getShippingInvoice,
  generateManifest,
  requestPickup,
  registerPickupLocation,
};

export default shippingService;
