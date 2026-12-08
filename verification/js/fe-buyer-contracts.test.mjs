import assert from "node:assert/strict";
import fs from "node:fs";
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
const { module: buyerCenterModels } = await runnerImport(
  fileURLToPath(
    new URL("../../clients/admin-web/src/pages/storefront/buyer-center/buyerCenterModels.ts", import.meta.url),
  ),
  { configFile: false },
);
const timelineDomain = await loadDomain("afterSalesTimeline.ts");
const invoiceDomain = await loadDomain("invoicePresentation.ts");
const errorCatalog = await loadDomain("errorCatalog.ts");
const listingAvailability = await loadDomain("listingAvailability.ts");
const mpErrors = createRequire(import.meta.url)("../../clients/mini-program/utils/errors.js");
const mpListingAvailability = createRequire(import.meta.url)(
  "../../clients/mini-program/utils/listingAvailability.js",
);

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
  assert.equal(summary.buyerRedFlushReason, "订单退款触发待红冲");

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

test("Issue #154: listing availability classifier recognizes authoritative unavailable errors and ignores transient errors", () => {
  assert.equal(
    listingAvailability.isListingUnavailableError({ code: "LISTING_NOT_PUBLISHED", status: 422 }),
    true,
  );
  assert.equal(
    listingAvailability.isListingUnavailableError({ code: "NOT_FOUND", status: 404 }),
    true,
  );
  assert.equal(
    listingAvailability.isListingUnavailableError({ code: "MERCHANT_NOT_ACTIVE", status: 422 }),
    true,
  );
  assert.equal(
    listingAvailability.isListingUnavailableError({ status: 404 }),
    true,
  );

  // Transient / non-unavailability errors MUST NOT falsely trigger "商品已下架"
  for (const nonUnavailable of [
    { code: "INSUFFICIENT_STOCK", status: 409 },
    { code: "CHECKOUT_CHANGED_REPREVIEW", status: 409 },
    { code: "INTERNAL_ERROR", status: 500 },
    new TypeError("Failed to fetch"),
    null,
    undefined,
  ]) {
    assert.equal(listingAvailability.isListingUnavailableError(nonUnavailable), false);
  }

  assert.match(
    listingAvailability.resolveListingUnavailableMessage({ code: "LISTING_NOT_PUBLISHED", status: 422 }),
    /尚未上架|已下架/,
  );
  assert.match(
    listingAvailability.resolveListingUnavailableMessage({ code: "NOT_FOUND", status: 404 }),
    /已下架|不存在/,
  );
});

test("Issue #154: commercial disclosures never fabricate MERCHANT or 认证经营主体 when seller metadata is missing", () => {
  const unknown = listingAvailability.resolveCommercialDisclosures({
    shopSellerType: undefined,
    detailSellerType: undefined,
    shopLegalName: undefined,
    shopName: undefined,
    detailMerchantName: undefined,
    method: "SHIP",
    fulfillmentModes: [],
    displayFreightCents: 0,
  });
  assert.equal(unknown.sellerTypeKnown, false);
  assert.equal(unknown.effectiveSellerType, undefined);
  assert.equal(unknown.isSelfOperated, false);
  assert.equal(unknown.sellerAndPayeeText.includes("认证经营主体"), false);
  assert.equal(unknown.sellerAndPayeeText.includes("入驻商家"), false);
  assert.equal(unknown.invoiceRuleText.includes("认证经营主体"), false);

  const selfOperated = listingAvailability.resolveCommercialDisclosures({
    shopSellerType: "SELF_OPERATED",
    shopLegalName: "浙江易富路自营供应链有限公司",
    method: "PICKUP",
    chosenPickupStoreName: "萧山中心自提店",
    fulfillmentModes: ["COMPANY_WAREHOUSE"],
    displayFreightCents: 0,
  });
  assert.equal(selfOperated.sellerTypeKnown, true);
  assert.equal(selfOperated.effectiveSellerType, "SELF_OPERATED");
  assert.equal(selfOperated.isSelfOperated, true);
  assert.match(selfOperated.sellerAndPayeeText, /平台自营（浙江易富路自营供应链有限公司）/);
  assert.match(selfOperated.invoiceRuleText, /平台自营开具/);

  const merchant = listingAvailability.resolveCommercialDisclosures({
    detailSellerType: "FACTORY",
    detailMerchantName: "义乌源头厂",
    method: "SHIP",
    fulfillmentModes: ["SUPPLIER_DROPSHIP"],
    displayFreightCents: 1500,
  });
  assert.equal(merchant.sellerTypeKnown, true);
  assert.equal(merchant.effectiveSellerType, "FACTORY");
  assert.equal(merchant.isSelfOperated, false);
  assert.match(merchant.sellerAndPayeeText, /入驻商家「义乌源头厂」/);
  assert.match(merchant.invoiceRuleText, /由「义乌源头厂」开具/);
  assert.equal(merchant.freightRuleText, "¥15.00 · 下单锁价");

  // Source wiring guards for ProductDetailModal & CheckoutModal
  const detailSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/storefront/ProductDetailModal.tsx", import.meta.url),
    "utf8",
  );
  assert.match(detailSrc, /isListingUnavailableError/);
  assert.match(detailSrc, /data-testid="product-unavailable-state"/);

  const checkoutDirUrl = new URL("../../clients/admin-web/src/pages/storefront/checkout/", import.meta.url);
  const checkoutSrc = [
    fs.readFileSync(
      new URL("../../clients/admin-web/src/pages/storefront/CheckoutModal.tsx", import.meta.url),
      "utf8",
    ),
    ...(fs.existsSync(checkoutDirUrl)
      ? fs
          .readdirSync(checkoutDirUrl)
          .filter((name) => /\.(ts|tsx)$/.test(name))
          .sort()
          .map((name) => fs.readFileSync(new URL(name, checkoutDirUrl), "utf8"))
      : []),
  ].join("\n");
  assert.match(checkoutSrc, /data-testid="checkout-unavailable-state"/);
  assert.match(checkoutSrc, /resolveCommercialDisclosures/);
  assert.doesNotMatch(checkoutSrc, /认证经营主体/);
  assert.doesNotMatch(checkoutSrc, /\?\?\s*"MERCHANT"/);
  assert.doesNotMatch(checkoutSrc, /\|\|\s*"MERCHANT"/);
});

test("Issue #192: mini-program listingAvailability classifier and three-state buildDisclosureView never mislabel missing sellerType as merchant", () => {
  // Authoritative unavailable errors vs transient errors
  for (const unavailable of [
    { code: "LISTING_NOT_PUBLISHED", status: 422 },
    { code: "NOT_FOUND", status: 404 },
    { code: "MERCHANT_NOT_ACTIVE", status: 422 },
    { code: "INVALID_LISTING_STATE", status: 422 },
    { code: "LISTING_EXPIRED", status: 422 },
    { status: 404 },
  ]) {
    assert.equal(mpListingAvailability.isListingUnavailableError(unavailable), true);
  }
  for (const transient of [
    { code: "OUT_OF_STOCK", status: 409 },
    { code: "CHECKOUT_CHANGED_REPREVIEW", status: 409 },
    { code: "INTERNAL_ERROR", status: 500 },
    { network: true, message: "网络超时，请重试" },
    null,
    undefined,
  ]) {
    assert.equal(mpListingAvailability.isListingUnavailableError(transient), false);
  }

  assert.equal(mpListingAvailability.isListingStatusUnavailable({ state: "SUSPENDED" }), true);
  assert.equal(mpListingAvailability.isListingStatusUnavailable({ published: false }), true);
  assert.equal(mpListingAvailability.isListingStatusUnavailable({ state: "PUBLISHED" }), false);
  assert.equal(mpListingAvailability.isListingStatusUnavailable({ id: "lst_1" }), false);

  // Three-state buildDisclosureView: missing sellerType or empty valid items MUST return null
  for (const badInput of [
    null,
    undefined,
    { sellerType: "", shopLegalName: "", shopName: "", method: "SHIP" },
    { sellerType: "   ", method: "SHIP" },
    { sellerType: "SELF_OPERATED", hasValidItems: false, method: "SHIP" },
    { sellerType: "MERCHANT", hasValidItems: false, method: "SHIP" },
  ]) {
    assert.equal(mpListingAvailability.buildDisclosureView(badInput), null);
  }

  // Self-operated listing disclosure
  const selfView = mpListingAvailability.buildDisclosureView({
    sellerType: "SELF_OPERATED",
    shopLegalName: "浙江易富路自营供应链有限公司",
    fulfillmentModes: ["COMPANY_WAREHOUSE"],
    method: "SHIP",
    quote: { freightCents: 0 },
    hasValidItems: true,
  });
  assert.ok(selfView);
  assert.equal(selfView.sellerSubject, "平台自营（浙江易富路自营供应链有限公司）");
  assert.equal(selfView.fulfillmentSubject, "平台自营发货");
  assert.equal(selfView.invoiceRule, "支持在线开具电子普票 / 专票");
  assert.equal(selfView.freightRule, "免运费");

  // Third-party merchant listing disclosure
  const merchantView = mpListingAvailability.buildDisclosureView({
    sellerType: "MERCHANT",
    shopName: "义乌源头厂",
    fulfillmentModes: ["COMPANY_WAREHOUSE"],
    method: "SHIP",
    quote: { freightCents: 1500 },
    hasValidItems: true,
  });
  assert.ok(merchantView);
  assert.equal(merchantView.sellerSubject, "义乌源头厂（商家直收）");
  assert.equal(merchantView.fulfillmentSubject, "商家直发");
  assert.equal(merchantView.invoiceRule, "由卖家开票，请联系商家");
  assert.equal(merchantView.freightRule, "¥15.00");

  // Source wiring guards for mini-program detail & checkout
  const mpDetailJs = fs.readFileSync(
    new URL("../../clients/mini-program/pages/detail/index.js", import.meta.url),
    "utf8",
  );
  const mpDetailWxml = fs.readFileSync(
    new URL("../../clients/mini-program/pages/detail/index.wxml", import.meta.url),
    "utf8",
  );
  const mpCheckoutJs = fs.readFileSync(
    new URL("../../clients/mini-program/pages/checkout/index.js", import.meta.url),
    "utf8",
  );
  const mpCheckoutWxml = fs.readFileSync(
    new URL("../../clients/mini-program/pages/checkout/index.wxml", import.meta.url),
    "utf8",
  );
  assert.match(mpDetailJs, /isListingUnavailableError/);
  assert.match(mpDetailWxml, /listingUnavailable/);
  assert.match(mpCheckoutJs, /isListingUnavailableError/);
  assert.match(mpCheckoutJs, /buildDisclosureView/);
  assert.doesNotMatch(mpCheckoutJs, /"待结算商品"/);
  assert.doesNotMatch(mpCheckoutJs, /认证入驻商家/);
  assert.match(mpCheckoutWxml, /listingUnavailable/);
  assert.match(mpCheckoutWxml, /contextLoadFailed/);
});

test("Issue #194 web parity: formatBuyerInvoiceReason strips internal refund_as_* IDs on buyer storefront while keeping finance raw traceability", () => {
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("订单退款触发待红冲:refund_as_20261203_9001"),
    "订单退款触发待红冲",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("订单发生退款，原开票申请已自动退回:refund_as_20261203_9001"),
    "订单发生退款，原开票申请已自动退回",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("订单退款触发待红冲：refund_as_abc-123"),
    "订单退款触发待红冲",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason(
      "订单退款触发待红冲:refund_as_1; 订单退款触发待红冲:refund_as_2",
    ),
    "订单退款触发待红冲",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason(
      "订单退款触发待红冲:refund_as_1; 财务核销补充说明",
    ),
    "订单退款触发待红冲；财务核销补充说明",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("订单退款触发待红冲:refund_"),
    "订单退款触发待红冲",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("refund_as_999"),
    "订单退款触发",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("税号有误：91310000MA1FL8XQ30"),
    "税号有误：91310000MA1FL8XQ30",
  );
  assert.equal(
    invoiceDomain.formatBuyerInvoiceReason("原蓝票 INV-4811 抬头信息变更"),
    "原蓝票 INV-4811 抬头信息变更",
  );
  assert.equal(invoiceDomain.formatBuyerInvoiceReason(""), "");
  assert.equal(invoiceDomain.formatBuyerInvoiceReason(null), "");
  assert.equal(invoiceDomain.formatBuyerInvoiceReason(undefined), "");

  // Source wiring guards: buyer storefront sanitizes both rejectReason & redFlushReason,
  // while finance InvoicesSection preserves raw traceability fields untouched.
  const buyerCenterDir = new URL(
    "../../clients/admin-web/src/pages/storefront/buyer-center/",
    import.meta.url,
  );
  const buyerCenterSubFiles = fs.existsSync(buyerCenterDir)
    ? fs
        .readdirSync(buyerCenterDir)
        .filter((name) => /\.[jt]sx?$/.test(name))
        .sort()
        .map((name) => fs.readFileSync(new URL(name, buyerCenterDir), "utf8"))
    : [];
  const buyerCenterSrc = [
    fs.readFileSync(
      new URL("../../clients/admin-web/src/pages/storefront/BuyerCenterView.tsx", import.meta.url),
      "utf8",
    ),
    ...buyerCenterSubFiles,
  ].join("\n");
  assert.match(buyerCenterSrc, /formatBuyerInvoiceReason\s*\(\s*inv\.rejectReason/);
  assert.match(buyerCenterSrc, /docSummary\.buyerRedFlushReason/);
  assert.doesNotMatch(buyerCenterSrc, /驳回说明：\{inv\.rejectReason\}/);
  assert.doesNotMatch(buyerCenterSrc, /\{inv\.redFlushReason\}/);

  const buyerModalsSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/storefront/BuyerCenterModals.tsx", import.meta.url),
    "utf8",
  );
  assert.match(buyerModalsSrc, /formatBuyerInvoiceReason\s*\(\s*existingInvoice\?\.redFlushReason/);
  assert.doesNotMatch(buyerModalsSrc, /· \$\{existingInvoice\.redFlushReason\}/);

  const financeInvoicesSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/finance/InvoicesSection.tsx", import.meta.url),
    "utf8",
  );
  assert.match(financeInvoicesSrc, /inv\.redFlushReason/);
  assert.match(financeInvoicesSrc, /inv\.rejectReason/);
  assert.doesNotMatch(financeInvoicesSrc, /formatBuyerInvoiceReason/);
});

test("Issue #335: PENDING_PICKUP is a first-class BuyerOrderBucket and homepage KPI stats match BuyerCenter counts 1:1", () => {
  const orders = [
    {
      id: "ord_unpaid",
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
      totalCents: 12000,
      delivery: { method: "SHIP" },
      shipped: {},
    },
    {
      id: "ord_ship_wait_1",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 15000,
      delivery: { method: "SHIP" },
      shipped: {},
    },
    {
      id: "ord_ship_wait_2",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 16000,
      delivery: { method: "SHIP" },
      shipped: { l_w2: 0 },
    },
    {
      id: "ord_ship_wait_3",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 17000,
      delivery: { method: "SHIP" },
      shipped: {},
    },
    {
      id: "ord_pickup_wait_1",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 21000,
      delivery: { method: "PICKUP" },
      shipped: {},
    },
    {
      id: "ord_ship_sent_1",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 25000,
      delivery: { method: "SHIP" },
      shipped: { l_s1: 4 },
    },
    {
      id: "ord_ship_sent_2",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 26000,
      delivery: { method: "SHIP" },
      shipped: { l_s2: 2 },
    },
    {
      id: "ord_pickup_ready_1",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 31000,
      delivery: { method: "PICKUP" },
      shipped: { l_p1: 6 },
    },
    {
      id: "ord_done_1",
      state: "COMPLETED",
      paymentState: "PAID",
      totalCents: 40000,
      delivery: { method: "PICKUP" },
      shipped: { l_d1: 10 },
    },
  ];

  // Verify all 4 active fulfillment states + unpaid + completed
  const byId = Object.fromEntries(
    orders.map((o) => [o.id, buyerOrderView.resolveBuyerOrderStatus(o)]),
  );
  assert.equal(byId.ord_unpaid.label, "待付款");
  assert.equal(byId.ord_unpaid.bucket, "PENDING_PAY");

  assert.equal(byId.ord_ship_wait_1.label, "待卖家发货");
  assert.equal(byId.ord_ship_wait_1.bucket, "PENDING_SHIP");

  assert.equal(byId.ord_pickup_wait_1.label, "待门店备货");
  assert.equal(byId.ord_pickup_wait_1.bucket, "PENDING_SHIP");
  assert.notEqual(byId.ord_pickup_wait_1.bucket, "PENDING_PICKUP");

  assert.equal(byId.ord_ship_sent_1.label, "已发货待收货");
  assert.equal(byId.ord_ship_sent_1.bucket, "PENDING_RECEIVE");

  assert.equal(byId.ord_pickup_ready_1.label, "已备妥待自提");
  assert.equal(byId.ord_pickup_ready_1.bucket, "PENDING_PICKUP");
  assert.notEqual(byId.ord_pickup_ready_1.bucket, "PENDING_RECEIVE");

  assert.equal(byId.ord_done_1.label, "交易完成");
  assert.equal(byId.ord_done_1.bucket, "DONE");

  // Homepage KPI summary MUST match computeOrderBucketCounts 100%
  const kpi = buyerOrderView.summarizeBuyerOrderStats(orders);
  const buckets = buyerCenterModels.computeOrderBucketCounts(orders, new Map());
  assert.deepEqual(kpi, {
    pendingPay: 1,
    pendingReceive: 2,
    pendingPickup: 1,
  });
  assert.equal(kpi.pendingPay, buckets.PENDING_PAY);
  assert.equal(kpi.pendingReceive, buckets.PENDING_RECEIVE);
  assert.equal(kpi.pendingPickup, buckets.PENDING_PICKUP);
  assert.equal(buckets.PENDING_SHIP, 4);
  assert.equal(buckets.DONE, 1);
  assert.equal(buckets.ALL, orders.length);

  // Express 待收货 and Pickup 待自提 lists are strictly mutually exclusive
  const receiveIds = orders
    .filter((o) => buyerOrderView.resolveBuyerOrderStatus(o).bucket === "PENDING_RECEIVE")
    .map((o) => o.id);
  const pickupIds = orders
    .filter((o) => buyerOrderView.resolveBuyerOrderStatus(o).bucket === "PENDING_PICKUP")
    .map((o) => o.id);
  const shipWaitIds = orders
    .filter((o) => buyerOrderView.resolveBuyerOrderStatus(o).bucket === "PENDING_SHIP")
    .map((o) => o.id);
  assert.deepEqual(receiveIds, ["ord_ship_sent_1", "ord_ship_sent_2"]);
  assert.deepEqual(pickupIds, ["ord_pickup_ready_1"]);
  assert.ok(shipWaitIds.includes("ord_pickup_wait_1"));
  assert.ok(shipWaitIds.includes("ord_ship_wait_1"));
  assert.equal(
    receiveIds.some((id) => pickupIds.includes(id)),
    false,
  );

  // Wiring guards across CatalogGrid / CatalogHeroSection (P4-5), homepage hook, and BuyerCenterView
  const catalogGridSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/storefront/CatalogGrid.tsx", import.meta.url),
    "utf8",
  );
  const catalogHeroSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/storefront/catalog/CatalogHeroSection.tsx", import.meta.url),
    "utf8",
  );
  const buyerDataHookSrc = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/pages/storefront/app/useStorefrontCatalogAndBuyerData.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const buyerCenterViewSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/storefront/BuyerCenterView.tsx", import.meta.url),
    "utf8",
  );
  assert.match(catalogGridSrc, /<CatalogHeroSection[\s\S]*onOpenBuyerCenter=\{onOpenBuyerCenter\}/);
  assert.match(catalogHeroSrc, /onOpenBuyerCenter\("orders", "PENDING_RECEIVE"\)/);
  assert.match(catalogHeroSrc, /onOpenBuyerCenter\("orders", "PENDING_PICKUP"\)/);
  assert.match(buyerDataHookSrc, /summarizeBuyerOrderStats\(/);
  assert.match(
    buyerCenterViewSrc,
    /bucketCounts\.PENDING_PAY\s*\+\s*bucketCounts\.PENDING_RECEIVE\s*\+\s*bucketCounts\.PENDING_PICKUP/,
  );
});

test("Issue #332: buyer cancel toast and RESERVATION_NOT_ACTIVE avoid internal stock jargon while keeping finance copy intact", () => {
  const buyerOrdersTabSrc = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/pages/storefront/buyer-center/BuyerOrdersTab.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(buyerOrdersTabSrc, /onNotify\("订单已取消", "info"\)/);
  assert.doesNotMatch(buyerOrdersTabSrc, /预占库存/);

  const expectedReservationCopy = "订单状态已更新或已失效，请刷新后查看";
  assert.equal(
    errorCatalog.resolveErrorMessage("RESERVATION_NOT_ACTIVE", "buyer"),
    expectedReservationCopy,
  );
  assert.equal(
    mpErrors.message("RESERVATION_NOT_ACTIVE", 409),
    expectedReservationCopy,
  );
  assert.doesNotMatch(expectedReservationCopy, /库存锁定|预占库存/);

  const financeModalSrc = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/pages/finance/payments/PaymentActionModals.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(financeModalSrc, /锁定库存已释放/);
});

import "./fe-product-detail.test.mjs";
import "./fe-product-detail-invariants.test.mjs";

test("Issue #321 Part 3: InvoiceHistory renders styled buttons and BuyerInvoicesTab separates history from non-shrinking action column", async () => {
  const React = admin("react");
  const { renderToStaticMarkup } = admin("react-dom/server");
  const srcRoot = fileURLToPath(
    new URL("../../clients/admin-web/src/", import.meta.url),
  ).replaceAll("\\", "/");
  const entry = "virtual:invoice-history-ui-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  let InvoiceHistory;
  let BuyerInvoicesTab;
  try {
    ({ InvoiceHistory, BuyerInvoicesTab } = (
      await runnerImport(entry, {
        configFile: false,
        plugins: [
          {
            name: "invoice-history-ui-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { InvoiceHistory } from "/@fs/${srcRoot}components/InvoiceHistory.tsx";`,
                  `export { BuyerInvoicesTab } from "/@fs/${srcRoot}pages/storefront/buyer-center/BuyerInvoicesTab.tsx";`,
                ].join("\n");
              }
            },
          },
        ],
      })
    ).module);
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }

  // 1. InvoiceHistory renders semantic classes with zero unstyled native <button> elements
  const historyHtml = renderToStaticMarkup(
    React.createElement(InvoiceHistory, {
      load: async () => ({ history: [] }),
      download: async () => {},
      currentState: "ISSUED",
      currentInvoiceNo: "INV-4813",
    }),
  );
  assert.ok(historyHtml.includes('class="invoice-history"'));
  assert.ok(historyHtml.includes('class="invoice-history-toggle"'));
  assert.ok(historyHtml.includes('aria-expanded="false"'));
  assert.ok(historyHtml.includes("查看票据历史"));

  const invoiceHistorySrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/components/InvoiceHistory.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(invoiceHistorySrc.includes('className="invoice-history-toggle"'));
  assert.ok(invoiceHistorySrc.includes('className="invoice-history-list"'));
  assert.ok(invoiceHistorySrc.includes('className="invoice-history-item"'));
  assert.ok(invoiceHistorySrc.includes('className="invoice-history-item-meta"'));
  assert.ok(invoiceHistorySrc.includes('className="invoice-history-pdf-btn"'));
  assert.ok(invoiceHistorySrc.includes("收起票据历史"));
  assert.ok(invoiceHistorySrc.includes("查看 PDF"));
  assert.ok(invoiceHistorySrc.includes("暂无历史票据"));
  const rawButtons = invoiceHistorySrc.match(/<button\b[^>]*>/g) ?? [];
  assert.ok(rawButtons.length >= 2, "expected toggle and pdf buttons in InvoiceHistory.tsx");
  for (const tag of rawButtons) {
    assert.ok(tag.includes("className="), `every <button> in InvoiceHistory must have className: ${tag}`);
  }

  // 2. BuyerInvoicesTab places main + actions inside .sf-inv-record-top and InvoiceHistory below it
  const tabHtml = renderToStaticMarkup(
    React.createElement(BuyerInvoicesTab, {
      actionGateRef: { current: { runExclusive: async () => {}, isCurrent: () => true } },
      profiles: [],
      invoices: [
        {
          id: "inv_ord_1",
          version: 2,
          orderId: "ord_inv_1",
          title: "浙江易富路贸易有限公司",
          amountCents: 23400,
          state: "ISSUED",
          invoiceNo: "INV-4813",
          redFlushInvoiceNo: "INV-4812",
          evidenceId: "file_pdf_4813",
          history: [
            { number: "INV-4811", blueInvoiceNo: "INV-4811", amountCents: 29000, evidenceId: "file_1" },
            { number: "INV-4812", blueInvoiceNo: "INV-4811", amountCents: 29000, evidenceId: "file_2" },
            { number: "INV-4813", blueInvoiceNo: "INV-4813", amountCents: 23400, evidenceId: "file_3" },
          ],
        },
      ],
      ordersById: new Map(),
      invoicesError: null,
      profilesError: null,
      onOpenInvoiceModal: () => {},
      onReload: async () => {},
      onNotify: () => {},
    }),
  );
  assert.ok(tabHtml.includes('class="sf-profile-card sf-inv-record-card"'));
  assert.ok(tabHtml.includes('class="sf-inv-record-top"'));
  assert.ok(tabHtml.includes("下载发票 PDF"));
  const topIdx = tabHtml.indexOf('class="sf-inv-record-top"');
  const mainIdx = tabHtml.indexOf('class="sf-inv-record-main"');
  const actionsIdx = tabHtml.indexOf('class="sf-inv-record-actions"');
  const historyIdx = tabHtml.indexOf('class="invoice-history"');
  assert.ok(
    topIdx >= 0 && mainIdx > topIdx && actionsIdx > mainIdx && historyIdx > actionsIdx,
    "InvoiceHistory must render after .sf-inv-record-actions so expanding history never compresses action buttons",
  );

  // 3. CSS guards for shared InvoiceHistory and storefront non-shrinking actions
  const sharedCss = fs.readFileSync(
    new URL("../../clients/admin-web/src/styles/06-ui-polish.css", import.meta.url),
    "utf8",
  );
  assert.ok(sharedCss.includes(".invoice-history-toggle"));
  assert.ok(sharedCss.includes(".invoice-history-pdf-btn"));

  const sfCss = fs.readFileSync(
    new URL("../../clients/admin-web/src/styles/storefront/09-invoice-history.css", import.meta.url),
    "utf8",
  );
  assert.ok(sfCss.includes(".sf-inv-record-card"));
  assert.ok(sfCss.includes("flex-direction: column"));
  assert.ok(sfCss.includes("flex-shrink: 0"));
  assert.ok(sfCss.includes("white-space: nowrap"));
});
