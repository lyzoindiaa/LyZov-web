const test = require("node:test");
const assert = require("node:assert");
const {
  SHIPPING_PLATFORMS,
  buildTrackingUrl,
  buildDefaultShipmentEmailText,
} = require("../config/shippingPlatforms");
const emailTemplates = require("../utils/emailTemplates");
const emailService = require("../services/emailService");

test("Shipment Tracking Flow — Platform tracking URL generation", () => {
  const shiprocketUrl = buildTrackingUrl("shiprocket", "123456789");
  assert.strictEqual(shiprocketUrl, "https://shiprocket.co/tracking/123456789");

  const bluedartUrl = buildTrackingUrl("bluedart", "BD98765");
  assert.strictEqual(bluedartUrl, "https://www.bluedart.com/web/guest/trackdartresult?trackNo=BD98765");

  const dtdcUrl = buildTrackingUrl("dtdc", "DT112233");
  assert.strictEqual(dtdcUrl, "https://www.dtdc.in/tracking.asp?strCnno=DT112233");

  const xpressbeesUrl = buildTrackingUrl("xpressbees", "XB556677");
  assert.strictEqual(xpressbeesUrl, "https://www.xpressbees.com/shipment/tracking?awbNo=XB556677");

  const customUrl = buildTrackingUrl("other", "123", "https://customcourier.com/track/123");
  assert.strictEqual(customUrl, "https://customcourier.com/track/123");
});

test("Shipment Tracking Flow — Default email body builder", () => {
  const text = buildDefaultShipmentEmailText({
    recipientName: "John Doe",
    orderNumber: "ORD-9901",
    platformLabel: "Blue Dart",
    trackingNumber: "BD990112",
    trackingUrl: "https://www.bluedart.com/web/guest/trackdartresult?trackNo=BD990112",
  });

  assert.ok(text.includes("Hello John Doe,"));
  assert.ok(text.includes("ORD-9901"));
  assert.ok(text.includes("Blue Dart"));
  assert.ok(text.includes("BD990112"));
  assert.ok(text.includes("https://www.bluedart.com/web/guest/trackdartresult?trackNo=BD990112"));
});

test("Shipment Tracking Flow — HTML email template generation with custom seller body", () => {
  const { subject, html, text } = emailTemplates.shipmentTrackingTemplate({
    order: { _id: "order_123", orderNumber: "ORD-9901", shippingAddress: { fullName: "John Doe" } },
    user: { name: "John Doe" },
    platformLabel: "Shiprocket",
    trackingNumber: "142371908234",
    trackingUrl: "https://shiprocket.co/tracking/142371908234",
    emailBody: "Your order has been hand-packed with care.\nExpected delivery within 3 days.",
    emailSubject: "Custom Subject: Order ORD-9901 is on its way!",
  });

  assert.strictEqual(subject, "Custom Subject: Order ORD-9901 is on its way!");
  assert.ok(html.includes("142371908234"));
  assert.ok(html.includes("Shiprocket"));
  assert.ok(html.includes("Your order has been hand-packed with care."));
  assert.ok(html.includes("Expected delivery within 3 days."));
  assert.ok(html.includes("https://shiprocket.co/tracking/142371908234"));
});

test("Shipment Tracking Flow — emailService dispatch", async () => {
  let dispatchedMail = null;

  // Temporarily override dispatch for testing
  const originalDispatch = emailService.dispatch;
  emailService.dispatch = async (opts) => {
    dispatchedMail = opts;
    return { success: true, simulated: true };
  };

  try {
    const res = await emailService.sendShipmentTrackingEmail({
      order: { _id: "ord_1", orderNumber: "10042", shippingAddress: { fullName: "Rahul" } },
      user: { name: "Rahul", email: "rahul@example.com" },
      platformLabel: "DTDC",
      trackingNumber: "DTDC-5544",
      trackingUrl: "https://www.dtdc.in/tracking.asp?strCnno=DTDC-5544",
      emailBody: "Thank you for shopping with LyZov!",
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(dispatchedMail.to, "rahul@example.com");
    assert.strictEqual(dispatchedMail.template, "shipment_tracking");
    assert.ok(dispatchedMail.html.includes("DTDC-5544"));
  } finally {
    emailService.dispatch = originalDispatch;
  }
});

test("EmailService — standalone HTTP API (Resend) works without SMTP and SMTP dispatch clears timeout cleanly", async () => {
  const EmailLog = require("../models/EmailLog");
  const origEmailLogCreate = EmailLog.create;
  const origTransporter = emailService.transporter;
  const origSendViaHttpApi = emailService.sendViaHttpApi;
  const origResendKey = process.env.RESEND_API_KEY;

  EmailLog.create = async (doc) => doc;

  try {
    // 1. Standalone RESEND_API_KEY without SMTP transporter must dispatch via HTTP API, NOT simulation mode
    emailService.transporter = null;
    process.env.RESEND_API_KEY = "re_test_key_123";
    assert.strictEqual(emailService.isConfigured(), true);

    emailService.sendViaHttpApi = async () => ({
      success: true,
      messageId: "re_msg_999",
      provider: "resend",
    });

    const httpRes = await emailService.dispatch({
      to: "buyer@example.com",
      recipientName: "Buyer",
      template: "order_confirmation",
      subject: "Test Resend",
      text: "Hello",
      html: "<p>Hello</p>",
    });
    assert.strictEqual(httpRes.success, true);
    assert.strictEqual(httpRes.provider, "resend");
    assert.strictEqual(httpRes.simulated, undefined);

    // 2. SMTP transport dispatches and clears its 30s timeout without hanging Node
    delete process.env.RESEND_API_KEY;
    emailService.sendViaHttpApi = async () => null;
    emailService.transporter = {
      sendMail: async () => ({ messageId: "smtp_msg_888" }),
    };

    const smtpRes = await emailService.dispatch({
      to: "buyer@example.com",
      recipientName: "Buyer",
      template: "order_cancelled",
      subject: "Test SMTP",
      text: "Cancelled",
      html: "<p>Cancelled</p>",
    });
    assert.strictEqual(smtpRes.success, true);
    assert.strictEqual(smtpRes.provider, "smtp");
    assert.strictEqual(smtpRes.messageId, "smtp_msg_888");
  } finally {
    EmailLog.create = origEmailLogCreate;
    emailService.transporter = origTransporter;
    emailService.sendViaHttpApi = origSendViaHttpApi;
    if (origResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = origResendKey;
  }
});
