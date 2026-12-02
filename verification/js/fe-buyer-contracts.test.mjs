import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

async function loadDomain(relPath) {
  const source = new URL(`../../clients/admin-web/src/domain/${relPath}`, import.meta.url);
  const { module } = await runnerImport(fileURLToPath(source), { configFile: false });
  return module;
}

const buyerOrderView = await loadDomain("buyerOrderView.ts");
const timelineDomain = await loadDomain("afterSalesTimeline.ts");
const invoiceDomain = await loadDomain("invoicePresentation.ts");
const errorCatalog = await loadDomain("errorCatalog.ts");
const mpErrors = createRequire(import.meta.url)("../../clients/mini-program/utils/errors.js");

test("Issue #115: late bank payment exception never renders as pending payment and clearly reports paused fulfillment", () => {
  const sampleA = {
    state: "PAYMENT_EXCEPTION",
    paymentState: "CAPTURED_EXCEPTION",
    totalCents: 29000,
    delivery: { method: "SHIP" },
    refundBudget: { held: 0, refunded: 0 },
  };
  const viewA = buyerOrderView.resolveBuyerOrderStatus(sampleA, { state: "SUCCEEDED", amountCents: 29000, refundedCents: 0 });
  assert.equal(viewA.label, "付款异常");
  assert.notEqual(viewA.label, "待付款");
  assert.equal(viewA.bucket, "EXCEPTION");
  assert.equal(viewA.tone, "crimson");
  assert.equal(viewA.showStepper, false);
  assert.equal(viewA.canPay, false);
  assert.equal(viewA.isPaymentException, true);
  assert.ok(viewA.paymentNotice?.text.includes("290.00"), viewA.paymentNotice?.text);
  assert.ok(viewA.paymentNotice?.text.includes("已收到"), viewA.paymentNotice?.text);
  assert.ok(viewA.paymentNotice?.text.includes("暂停履约"), viewA.paymentNotice?.text);

  const reversing = {
    ...sampleA,
    totalCents: 35400,
    refundBudget: { held: 35400, refunded: 0 },
  };
  const viewReversing = buyerOrderView.resolveBuyerOrderStatus(reversing, { state: "SUCCEEDED", amountCents: 35400, refundedCents: 0 });
  assert.equal(viewReversing.label, "付款异常");
  assert.equal(viewReversing.secondaryBadge?.label, "冲正退款中");
  assert.ok(viewReversing.paymentNotice?.text.includes("354.00"));
});

test("Issue #115: completed late-payment reversal displays refunded outcome and exact amount", () => {
  for (const totalCents of [29000, 35400]) {
    const reversed = {
      state: "CANCELLED",
      paymentState: "REFUNDED_EXCEPTION",
      totalCents,
      delivery: { method: "SHIP" },
      refundBudget: { held: 0, refunded: totalCents },
    };
    const view = buyerOrderView.resolveBuyerOrderStatus(reversed, {
      state: "SUCCEEDED",
      amountCents: totalCents,
      refundedCents: totalCents,
    });
    assert.equal(view.label, "已取消");
    assert.equal(view.secondaryBadge?.label, "异常款已退回");
    assert.equal(view.secondaryBadge?.tone, "green");
    assert.equal(view.bucket, "DONE");
    assert.equal(view.isRefundedException, true);
    assert.equal(view.refundedAmountCents, totalCents);
    assert.equal(view.showStepper, false);
    assert.equal(view.canPay, false);
    assert.ok(view.paymentNotice?.text.includes((totalCents / 100).toFixed(2)), view.paymentNotice?.text);
    assert.ok(view.paymentNotice?.text.includes("已全额退回"), view.paymentNotice?.text);
  }
});

test("Issue #115: CLOSING and unrecognized future states never fall back to pending payment", () => {
  const closing = buyerOrderView.resolveBuyerOrderStatus({
    state: "CLOSING",
    paymentState: "UNPAID",
    totalCents: 35400,
  });
  assert.equal(closing.label, "关闭核实中");
  assert.equal(closing.bucket, "EXCEPTION");
  assert.equal(closing.showStepper, false);
  assert.equal(closing.canPay, false);

  const futureState = buyerOrderView.resolveBuyerOrderStatus({
    state: "FUTURE_UNKNOWN_STATE",
    paymentState: "UNPAID",
    totalCents: 10000,
  });
  assert.notEqual(futureState.label, "待付款");
  assert.notEqual(futureState.bucket, "PENDING_PAY");
  assert.equal(futureState.canPay, false);

  const pendingPay = buyerOrderView.resolveBuyerOrderStatus({
    state: "PENDING_PAYMENT",
    paymentState: "UNPAID",
    totalCents: 10000,
  });
  assert.equal(pendingPay.label, "待付款");
  assert.equal(pendingPay.bucket, "PENDING_PAY");
  assert.equal(pendingPay.canPay, true);
});

test("Issue #116: inspection reject, platform return rulings, and timeout closures render distinct labels on all surfaces", () => {
  const requiredDistinct = [
    ["MERCHANT", "RETURN_INSPECT_REJECTED", "商家验货拒收"],
    ["PLATFORM", "PLATFORM_ACCEPTED_RETURN", "平台认定原退货有效"],
    ["PLATFORM", "PLATFORM_REQUIRED_RESHIP", "平台要求重新寄回"],
    ["PLATFORM", "PLATFORM_ARBITRATED_REJECT", "平台仲裁维持原判"],
    ["SYSTEM", "RETURN_TIMEOUT_CLOSED", "退货超期自动关闭"],
    ["SYSTEM", "APPEAL_TIMEOUT_CLOSED", "申诉超期自动关闭"],
    ["PLATFORM", "REFUND_CANCELLED", "退款单已取消"],
    ["PLATFORM", "REFUND_SOURCE_ATTRIBUTED", "平台核实退款归属"],
  ];
  for (const [role, action, buyerExpected] of requiredDistinct) {
    const buyer = timelineDomain.resolveAfterSalesTimelineLabel(role, action, "buyer");
    assert.equal(buyer.actionLabel, buyerExpected, `buyer/${action}`);
    assert.notEqual(buyer.actionLabel, "进度更新", `buyer/${action}`);
    for (const surface of ["merchant", "platform"]) {
      const res = timelineDomain.resolveAfterSalesTimelineLabel(role, action, surface);
      assert.ok(res.actionLabel && res.actionLabel !== "进度更新", `${surface}/${action}`);
    }
  }

  const deadline = timelineDomain.deriveReturnShipmentDeadlineIso("RETURN_REQUIRED", [
    { occurredAt: "2026-12-01T00:00:00Z", targetState: "RETURN_REQUIRED" },
  ]);
  assert.equal(deadline, "2026-12-08T00:00:00.000Z");
  assert.equal(
    timelineDomain.deriveReturnShipmentDeadlineIso("CLOSED", [
      { occurredAt: "2026-12-01T00:00:00Z", targetState: "RETURN_REQUIRED" },
    ]),
    null,
  );
});

test("Issue #117: RETURN_SHIPMENT_WINDOW_EXPIRED resolves clearly on web and mini-program instead of HTTP 422 fallback", () => {
  for (const surface of ["buyer", "merchant", "platform"]) {
    const msg = errorCatalog.resolveHttpErrorMessage({
      code: "RETURN_SHIPMENT_WINDOW_EXPIRED",
      status: 422,
      rawMessage: "RETURN_SHIPMENT_WINDOW_EXPIRED",
      surface,
    });
    assert.ok(msg.includes("重寄期限已过"), `${surface}: ${msg}`);
    assert.ok(!msg.includes("422"), `${surface}: ${msg}`);
  }
  assert.equal(errorCatalog.classifyErrorCode("RETURN_SHIPMENT_WINDOW_EXPIRED", 422), "CONFLICT");

  const mpMsg = mpErrors.message("RETURN_SHIPMENT_WINDOW_EXPIRED", 422);
  assert.ok(mpMsg.includes("重寄期限已过"), mpMsg);

  // Also verify UNKNOWN_OUTCOME classification for WeChat unknown result/state codes
  assert.equal(errorCatalog.classifyErrorCode("PAYMENT_RESULT_UNKNOWN", 422), "UNKNOWN_OUTCOME");
  assert.equal(errorCatalog.classifyErrorCode("WECHAT_REFUND_STATE_UNKNOWN", 422), "UNKNOWN_OUTCOME");
});

test("Issue #118: reissued blue invoice clearly marks prior red-flush as historical with original blue attribution", () => {
  const reissued = {
    state: "ISSUED",
    invoiceNo: "INV-4813",
    redFlushInvoiceNo: "INV-4812",
    redFlushReason: "订单退款触发待红冲:refund_1",
    history: [
      { number: "INV-4811", blueInvoiceNo: "INV-4811", amountCents: 29000 },
      { number: "INV-4812", blueInvoiceNo: "INV-4811", amountCents: 29000 },
      { number: "INV-4813", blueInvoiceNo: "INV-4813", amountCents: 23400 },
    ],
  };
  const summary = invoiceDomain.describeInvoiceSummary(reissued);
  assert.equal(summary.currentBlueInvoiceNo, "INV-4813");
  assert.equal(summary.currentBlueLabel, "当前有效发票号");
  assert.equal(summary.isHistoricalRedFlush, true);
  assert.equal(summary.redFlushTargetBlueInvoiceNo, "INV-4811");
  assert.equal(summary.buyerRedFlushSummary, "历史红字票号 INV-4812（对应原蓝票 INV-4811）");
  assert.equal(summary.financeRedFlushSummary, "历史红字号：INV-4812（原蓝票 INV-4811）");
  assert.equal(summary.redFlushReasonLabel, "历史红冲说明");

  // History rows clearly identify active blue, superseded blue, and red->blue mapping
  const historyViews = reissued.history.map((doc) =>
    invoiceDomain.describeInvoiceHistoryDocument(doc, reissued.history, reissued),
  );
  assert.equal(historyViews[0].headline, "蓝票 INV-4811（已红冲）");
  assert.equal(historyViews[1].headline, "红票 INV-4812（对应原蓝字票 INV-4811）");
  assert.equal(historyViews[2].headline, "蓝票 INV-4813（当前有效）");

  // Legacy invoice without list history still marks red-flush as historical
  const legacyListRow = { ...reissued, history: [] };
  const legacySummary = invoiceDomain.describeInvoiceSummary(legacyListRow);
  assert.equal(legacySummary.isHistoricalRedFlush, true);
  assert.ok(legacySummary.buyerRedFlushSummary.includes("历史红字票号 INV-4812"));

  // Currently red-flushed invoice keeps active red-flush labeling
  const activeRed = invoiceDomain.describeInvoiceSummary({
    state: "RED_FLUSHED",
    invoiceNo: "INV-4811",
    redFlushInvoiceNo: "INV-4812",
    redFlushReason: "订单退款触发待红冲:refund_1",
    history: [
      { number: "INV-4811", blueInvoiceNo: "INV-4811", amountCents: 29000 },
      { number: "INV-4812", blueInvoiceNo: "INV-4811", amountCents: 29000 },
    ],
  });
  assert.equal(activeRed.isHistoricalRedFlush, false);
  assert.equal(activeRed.currentBlueLabel, "原蓝票号");
  assert.equal(activeRed.buyerRedFlushSummary, "红字票号 INV-4812");

  // Rejected resubmission after prior red-flush still marks carried red-flush as historical
  const rejectedResubmit = invoiceDomain.describeInvoiceSummary({
    state: "REJECTED",
    invoiceNo: "",
    redFlushInvoiceNo: "INV-4812",
    redFlushReason: "订单退款触发待红冲:refund_1",
    history: [
      { number: "INV-4811", blueInvoiceNo: "INV-4811", amountCents: 29000 },
      { number: "INV-4812", blueInvoiceNo: "INV-4811", amountCents: 29000 },
    ],
  });
  assert.equal(rejectedResubmit.isHistoricalRedFlush, true);
  assert.equal(rejectedResubmit.redFlushTargetBlueInvoiceNo, "INV-4811");
  assert.ok(rejectedResubmit.financeRedFlushSummary.startsWith("历史红字号："));
});
