const crypto = require("crypto");
const express = require("express");
const { runSettlementMaturityJob } = require("../jobs/settlementCron");
const { runActiveShipmentsSyncJob } = require("../controllers/shippingController");
const { sendSuccess } = require("../utils/apiResponse");
const ApiError = require("../utils/ApiError");

const router = express.Router();

const safeSecretMatch = (expected, incoming) => {
  if (!expected || !incoming) return false;
  const expectedHash = crypto.createHash("sha256").update(String(expected), "utf8").digest();
  const incomingHash = crypto.createHash("sha256").update(String(incoming), "utf8").digest();
  return crypto.timingSafeEqual(expectedHash, incomingHash);
};

/**
 * Middleware verifying cron invocation authorization.
 * When CRON_SECRET is configured, requires Authorization: Bearer <CRON_SECRET> or x-cron-key header
 * (Vercel Cron automatically sends Authorization: Bearer <CRON_SECRET> when CRON_SECRET is set).
 * Never trusts spoofable x-vercel-cron headers or URL query secrets when CRON_SECRET is set.
 */
const verifyCronAuth = (req, res, next) => {
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret) {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const customHeader = req.headers["x-cron-key"] || "";

    if (!safeSecretMatch(cronSecret, bearer) && !safeSecretMatch(cronSecret, customHeader)) {
      throw ApiError.unauthorized("Unauthorized cron request: invalid or missing secret");
    }
    return next();
  }

  if (process.env.NODE_ENV === "production") {
    throw ApiError.unauthorized("CRON_SECRET is not configured on the server");
  }

  next();
};

// @desc    Process matured cooling-off payouts (run by Vercel cron, GitHub Actions, or external scheduler)
// @route   POST /api/cron/process-settlements
// @route   GET /api/cron/process-settlements
router.all("/process-settlements", verifyCronAuth, async (req, res, next) => {
  try {
    // [SINGLE-SELLER MODE] Payout maturity job disabled; uncomment below to re-enable multi-vendor settlements.
    // const result = await runSettlementMaturityJob();
    return sendSuccess(res, 200, "Settlement maturity job skipped (single-seller mode)", {
      executedAt: new Date(),
      skipped: true,
    });
  } catch (err) {
    next(err);
  }
});

// @desc    Reconcile active Shiprocket shipments (backup for missed webhooks)
// @route   POST /api/cron/sync-shipments
// @route   GET /api/cron/sync-shipments
router.all("/sync-shipments", verifyCronAuth, async (req, res, next) => {
  try {
    const result = await runActiveShipmentsSyncJob();
    return sendSuccess(res, 200, "Active shipments sync completed", {
      executedAt: new Date(),
      ...result,
    });
  } catch (err) {
    next(err);
  }
});

router.verifyCronAuth = verifyCronAuth;
module.exports = router;
