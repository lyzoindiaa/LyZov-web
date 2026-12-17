import api from "./api";

export const adminService = {
  // ── Overview & Metrics ──
  getOverview: async () => {
    const res = await api.get("/admin/overview");
    return res.data;
  },

  getStats: async () => {
    const res = await api.get("/admin/stats");
    return res.data;
  },

  // ── Reports & CSV Export (Admin & Seller) ──
  getReport: async (params = {}) => {
    const res = await api.get("/seller/reports", { params });
    return res.data;
  },

  exportReportCsv: async (params = {}) => {
    const res = await api.get("/seller/reports/export", {
      params,
      responseType: "blob",
    });
    return res;
  },

  // ── Seller Management ──
  getSellers: async (params = {}) => {
    const res = await api.get("/admin/sellers", { params });
    return res.data;
  },

  getSellerById: async (id) => {
    const res = await api.get(`/admin/sellers/${id}`);
    return res.data;
  },

  inviteSeller: async (data) => {
    const res = await api.post("/admin/sellers", data);
    return res.data;
  },

  updateSeller: async (id, data) => {
    const res = await api.put(`/admin/sellers/${id}`, data);
    return res.data;
  },

  updateSellerStatus: async (id, isActive) => {
    const res = await api.put(`/admin/sellers/${id}/status`, { isActive });
    return res.data;
  },

  updateSellerKyc: async (id, data) => {
    const res = await api.put(`/admin/sellers/${id}/kyc`, data);
    return res.data;
  },

  resendSellerInvite: async (id) => {
    const res = await api.post(`/admin/sellers/${id}/resend-invite`);
    return res.data;
  },

  getSellerKycDocument: async (id, docType) => {
    const res = await api.get(`/admin/sellers/${id}/kyc-document/${docType}`);
    return res.data;
  },

  // ── Marketplace Financials & Moderation ──
  getPayouts: async (params = {}) => {
    const res = await api.get("/admin/payouts", { params });
    return res.data;
  },

  releasePayout: async (id, payload) => {
    const body = typeof payload === "string" ? { transactionReference: payload } : payload;
    const res = await api.post(`/admin/payouts/${id}/release`, body);
    return res.data;
  },

  getMonthlySettlementSummary: async (params = {}) => {
    const res = await api.get("/admin/payouts/monthly-summary", { params });
    return res.data;
  },

  exportMonthlySettlementCsv: async (params = {}) => {
    const res = await api.get("/admin/payouts/export-neft", {
      params,
      responseType: "blob",
    });
    return res;
  },

  releaseMonthlyBatch: async (data) => {
    const res = await api.post("/admin/payouts/release-monthly-batch", data);
    return res.data;
  },

  releaseSellerBatch: async (data) => {
    const res = await api.post("/admin/payouts/release-seller-batch", data);
    return res.data;
  },

  getBatchOrders: async (params = {}) => {
    const res = await api.get("/admin/payouts/batch-orders", { params });
    return res.data;
  },

  triggerSettlementMaturityJob: async () => {
    const res = await api.post("/admin/payouts/run-maturity-job");
    return res.data;
  },

  getCommissionRules: async () => {
    const res = await api.get("/admin/commission-rules");
    return res.data;
  },

  createCommissionRule: async (data) => {
    const res = await api.post("/admin/commission-rules", data);
    return res.data;
  },

  updateCommissionRule: async (id, data) => {
    const res = await api.put(`/admin/commission-rules/${id}`, data);
    return res.data;
  },

  deleteCommissionRule: async (id) => {
    const res = await api.delete(`/admin/commission-rules/${id}`);
    return res.data;
  },

  getProductsForModeration: async (params = {}) => {
    const res = await api.get("/admin/products/moderation", { params });
    return res.data;
  },

  moderateProduct: async (id, data) => {
    const res = await api.put(`/admin/products/${id}/moderation`, data);
    return res.data;
  },

  // ── Customer Management ──
  getCustomers: async (params = {}) => {
    const res = await api.get("/admin/customers", { params });
    return res.data;
  },

  updateCustomerStatus: async (id, isActive) => {
    const res = await api.put(`/admin/customers/${id}/status`, { isActive });
    return res.data;
  },

  deleteSeller: async (id) => {
    const res = await api.delete(`/admin/sellers/${id}`);
    return res.data;
  },

  deleteCustomer: async (id) => {
    const res = await api.delete(`/admin/customers/${id}`);
    return res.data;
  },
};

