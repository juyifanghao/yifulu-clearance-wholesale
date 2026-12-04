import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

async function loadWebModule(relPath) {
  const source = new URL(`../../clients/admin-web/src/${relPath}`, import.meta.url);
  const { module } = await runnerImport(fileURLToPath(source), { configFile: false });
  return module;
}

const webValidity = await loadWebModule("domain/clearanceValidity.ts");
const checkoutFallback = await loadWebModule("domain/checkoutQuoteFallback.ts");
const clearanceHelpers = await loadWebModule("pages/merchant/clearance/clearanceHelpers.ts");
const miniValidity = admin("../mini-program/utils/clearanceValidity.js");

const NOW = Date.parse("2026-12-02T10:00:00.000Z");
const PAST = "2026-12-02T09:59:50.000Z";
const FUTURE = "2026-12-03T10:00:00.000Z";

function assertQuoteParity(quote, nowMs = NOW) {
  const w = webValidity.resolveQuoteValidity(quote, nowMs);
  const m = miniValidity.resolveQuoteValidity(quote, nowMs);
  assert.equal(m.effectiveState, w.effectiveState, "effectiveState parity");
  assert.equal(m.expired, w.expired, "expired parity");
  assert.equal(m.invalidReason, w.invalidReason, "invalidReason parity");
  assert.equal(m.actionable, w.actionable, "actionable parity");
  assert.equal(m.canOrder, w.canOrder, "canOrder parity");
  assert.equal(m.canWithdraw, w.canWithdraw, "canWithdraw parity");
  return w;
}

test("Issue #138: expired ISSUED and ACCEPTED quotes disable actions, drop from pending badges, and map to merchant CLOSED", () => {
  const expiredIssuedClientOnly = assertQuoteParity({
    id: "q2",
    state: "ISSUED",
    expiresAt: PAST,
    lotVersion: 0,
  });
  assert.equal(expiredIssuedClientOnly.effectiveState, "EXPIRED");
  assert.equal(expiredIssuedClientOnly.expired, true);
  assert.equal(expiredIssuedClientOnly.invalidReason, "EXPIRED");
  assert.equal(expiredIssuedClientOnly.actionable, false);
  assert.equal(expiredIssuedClientOnly.canOrder, false);
  assert.equal(expiredIssuedClientOnly.canWithdraw, false);
  assert.equal(expiredIssuedClientOnly.countsAsPendingInquiry, false);
  assert.equal(expiredIssuedClientOnly.buyerBadgeLabel, "报价已过期");
  assert.equal(expiredIssuedClientOnly.buyerTone, "muted");
  assert.equal(expiredIssuedClientOnly.merchantStatus, "已过期");

  const expiredAcceptedServer = assertQuoteParity({
    id: "q4",
    state: "ACCEPTED",
    expiresAt: PAST,
    _effectiveState: "EXPIRED",
    _expired: true,
    _invalidReason: "EXPIRED",
    _actionable: false,
  });
  assert.equal(expiredAcceptedServer.effectiveState, "EXPIRED");
  assert.equal(expiredAcceptedServer.actionable, false);
  assert.equal(expiredAcceptedServer.canOrder, false);
  assert.equal(expiredAcceptedServer.countsAsPendingInquiry, false);
  assert.equal(expiredAcceptedServer.merchantStatus, "已过期");

  // Historical CONSUMED quote with past expiresAt MUST NOT flip to EXPIRED
  const consumedPast = assertQuoteParity({
    id: "q_done",
    state: "CONSUMED",
    expiresAt: PAST,
    orderId: "ord_1",
  });
  assert.equal(consumedPast.effectiveState, "CONSUMED");
  assert.equal(consumedPast.expired, false);
  assert.equal(consumedPast.actionable, false);
  assert.equal(consumedPast.canOrder, false);
  assert.equal(consumedPast.countsAsPendingInquiry, false);
  assert.equal(consumedPast.buyerBadgeLabel, "已生成订单");
  assert.equal(consumedPast.buyerTone, "green");
  assert.equal(consumedPast.merchantStatus, "已接受");
});

test("Issue #138: revised clearance lot invalidates old ACCEPTED quote by server flag or lotVersion mismatch", () => {
  const byServer = assertQuoteParity({
    id: "q_rev_server",
    state: "ACCEPTED",
    expiresAt: FUTURE,
    lotVersion: 0,
    _effectiveState: "INVALIDATED",
    _expired: false,
    _invalidReason: "LOT_REVISED",
    _actionable: false,
    _lot: { version: 1, expiresAt: FUTURE },
  });
  assert.equal(byServer.effectiveState, "INVALIDATED");
  assert.equal(byServer.invalidReason, "LOT_REVISED");
  assert.equal(byServer.actionable, false);
  assert.equal(byServer.canOrder, false);
  assert.equal(byServer.countsAsPendingInquiry, false);
  assert.equal(byServer.buyerBadgeLabel, "批次已修订失效");
  assert.equal(byServer.merchantStatus, "已失效");

  const byClientVersion = assertQuoteParity({
    id: "q_rev_client",
    state: "ACCEPTED",
    expiresAt: FUTURE,
    lotVersion: 0,
    _lot: { version: 2, expiresAt: FUTURE },
  });
  assert.equal(byClientVersion.effectiveState, "INVALIDATED");
  assert.equal(byClientVersion.invalidReason, "LOT_REVISED");
  assert.equal(byClientVersion.canOrder, false);
  assert.equal(byClientVersion.countsAsPendingInquiry, false);
});

test("Issue #138: expired clearance lot resolves to EXPIRED (non-green, excluded from published KPI) while suspended stays SUSPENDED", () => {
  const expiredPublished = webValidity.resolveClearanceLotState(
    { listingState: "PUBLISHED", expiresAt: PAST },
    NOW,
  );
  assert.equal(expiredPublished.effectiveState, "EXPIRED");
  assert.equal(expiredPublished.expired, true);
  assert.equal(expiredPublished.isOnSale, false);

  const activePublished = webValidity.resolveClearanceLotState(
    { listingState: "PUBLISHED", expiresAt: FUTURE },
    NOW,
  );
  assert.equal(activePublished.effectiveState, "PUBLISHED");
  assert.equal(activePublished.expired, false);
  assert.equal(activePublished.isOnSale, true);

  const expiredSuspended = webValidity.resolveClearanceLotState(
    { listingState: "SUSPENDED", expiresAt: PAST },
    NOW,
  );
  assert.equal(expiredSuspended.effectiveState, "SUSPENDED");
  assert.equal(expiredSuspended.expired, true);
  assert.equal(expiredSuspended.isOnSale, false);

  assert.equal(clearanceHelpers.statusTone("EXPIRED"), "gray");
  assert.equal(clearanceHelpers.statusLabel("EXPIRED"), "已过期");
  assert.equal(
    clearanceHelpers.effectiveLotState(
      { listingState: "PUBLISHED", expiresAt: PAST },
      NOW,
    ),
    "EXPIRED",
  );
});

test("Issue #139 Scenario B: failed re-preview (quote === null) NEVER gets overwritten by generic CHECKOUT_CHANGED_REPREVIEW error", () => {
  // Merchant withdrew quote -> 409 CHECKOUT_CHANGED_REPREVIEW -> re-preview 422 QUOTE_EXPIRED_OR_UNAVAILABLE
  assert.equal(
    checkoutFallback.shouldOverwriteRepreviewError({
      quote: null,
      priceChanged: false,
      cartChanged: false,
      errorCode: "QUOTE_EXPIRED_OR_UNAVAILABLE",
    }),
    false,
  );
  assert.equal(
    checkoutFallback.shouldOverwriteRepreviewError({
      quote: null,
      priceChanged: false,
      cartChanged: false,
    }),
    false,
  );
  // Re-preview succeeded with identical total -> show generic confirmation message
  assert.equal(
    checkoutFallback.shouldOverwriteRepreviewError({
      quote: { id: "cq_new", totalCents: 86000 },
      priceChanged: false,
      cartChanged: false,
    }),
    true,
  );
  // Re-preview succeeded with price change -> priceDiffNotice banner handles it, no generic overwrite
  assert.equal(
    checkoutFallback.shouldOverwriteRepreviewError({
      quote: { id: "cq_new", totalCents: 90000 },
      priceChanged: true,
      cartChanged: false,
    }),
    false,
  );
});

test("Issue #139 Scenario A: failed negotiated quote never displays 已锁定议价金额 on fallback listing price and avoids 422 retry loop", () => {
  assert.equal(checkoutFallback.isNegotiatedQuoteInvalidCode("QUOTE_EXPIRED_OR_UNAVAILABLE"), true);
  assert.equal(checkoutFallback.isNegotiatedQuoteInvalidCode("QUOTE_SCOPE_MISMATCH"), true);
  assert.equal(checkoutFallback.isNegotiatedQuoteInvalidCode("OUT_OF_STOCK"), false);

  const failedLabel = checkoutFallback.resolveCheckoutLineLabel({
    hasQuotationId: true,
    hasQuotedLine: false,
    negotiatedQuoteFailed: true,
    previewLoading: false,
    fallbackUnitCents: 50000,
  });
  assert.doesNotMatch(failedLabel, /已锁定议价/);
  assert.match(failedLabel, /失效|挂牌/);

  const verifiedLabel = checkoutFallback.resolveCheckoutLineLabel({
    hasQuotationId: true,
    hasQuotedLine: true,
    negotiatedQuoteFailed: false,
    previewLoading: false,
    breakdownUnitPriceCents: 50000,
    fallbackUnitCents: 50000,
  });
  assert.match(verifiedLabel, /已锁定议价/);

  const action = checkoutFallback.resolveCheckoutPrimaryAction({
    submitting: false,
    previewLoading: false,
    hasQuote: false,
    hasError: true,
    negotiatedQuoteFailed: true,
    hasCartChangeNotice: false,
    hasPriceDiffNotice: false,
    hasPendingHandle: false,
  });
  assert.equal(action.mode, "FALLBACK_LISTING");
  assert.notEqual(action.label, "重新计算价格");
  assert.match(action.label, /挂牌原价/);

  const original = [{ listingId: "lot_1", quantity: 2, quotationId: "q_expired" }];
  const stripped = checkoutFallback.stripNegotiatedQuotations(original);
  assert.deepEqual(stripped, [{ listingId: "lot_1", quantity: 2, quotationId: "" }]);
  assert.equal(original[0].quotationId, "q_expired", "must not mutate original selections");
});

test("Issue #138 & #139 wiring invariants: UI pages delegate to canonical validity and fallback helpers", () => {
  const read = (rel) =>
    fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
  const readDirBundle = (entryRel, dirRel) => {
    const dirUrl = new URL(`../../${dirRel}/`, import.meta.url);
    const dirFiles = fs.existsSync(dirUrl)
      ? fs
          .readdirSync(dirUrl)
          .filter((name) => /\.(ts|tsx)$/.test(name))
          .sort()
          .map((name) => read(`${dirRel}/${name}`))
      : [];
    return [read(entryRel), ...dirFiles].join("\n");
  };

  const checkoutSrc = readDirBundle(
    "clients/admin-web/src/pages/storefront/CheckoutModal.tsx",
    "clients/admin-web/src/pages/storefront/checkout",
  );
  assert.match(checkoutSrc, /shouldOverwriteRepreviewError/);
  assert.match(checkoutSrc, /resolveCheckoutLineLabel/);
  assert.match(checkoutSrc, /stripNegotiatedQuotations/);

  const buyerCenterSrc = read("clients/admin-web/src/pages/storefront/BuyerCenterView.tsx");
  assert.match(buyerCenterSrc, /resolveQuoteValidity/);

  const storefrontAppDirUrl = new URL("../../clients/admin-web/src/pages/storefront/app/", import.meta.url);
  const storefrontAppSrc = [
    read("clients/admin-web/src/pages/storefront/StorefrontApp.tsx"),
    ...(fs.existsSync(storefrontAppDirUrl)
      ? fs
          .readdirSync(storefrontAppDirUrl)
          .filter((name) => /\.(ts|tsx)$/.test(name))
          .sort()
          .map((name) => fs.readFileSync(new URL(name, storefrontAppDirUrl), "utf8"))
      : []),
  ].join("\n");
  assert.match(storefrontAppSrc, /resolveQuoteValidity/);

  const inquiriesSrc = read("clients/admin-web/src/pages/merchant/InquiriesPage.tsx");
  assert.match(inquiriesSrc, /resolveQuoteValidity/);

  const clearanceLotsSrc = read("clients/admin-web/src/pages/merchant/ClearanceLotsPage.tsx");
  assert.match(clearanceLotsSrc, /effectiveLotState/);

  const miniQuotesSrc = read("clients/mini-program/pages/quotes/index.js");
  assert.match(miniQuotesSrc, /clearanceValidity/);
  assert.match(miniQuotesSrc, /enrich:\s*["']true["']/);
});

test("B010 regression: in-flight checkout submission renders 提交中… and hides unknown recovery panel until request settles", () => {
  // While submitting=true, saveTxHandle has already persisted the crash-recovery handle (hasPendingHandle=true),
  // so primaryAction MUST stay LOADING ("提交中…") rather than prematurely jumping to PENDING_HANDLE ("请先核对原订单").
  const inFlight = checkoutFallback.resolveCheckoutPrimaryAction({
    submitting: true,
    previewLoading: false,
    hasQuote: true,
    hasError: false,
    negotiatedQuoteFailed: false,
    hasCartChangeNotice: false,
    hasPriceDiffNotice: false,
    hasPendingHandle: true,
  });
  assert.deepEqual(inFlight, { mode: "LOADING", label: "提交中…" });

  // Once the network request settles into UNKNOWN (submitting=false, hasPendingHandle=true), lock to PENDING_HANDLE.
  const settledUnknown = checkoutFallback.resolveCheckoutPrimaryAction({
    submitting: false,
    previewLoading: false,
    hasQuote: true,
    hasError: true,
    negotiatedQuoteFailed: false,
    hasCartChangeNotice: false,
    hasPriceDiffNotice: false,
    hasPendingHandle: true,
  });
  assert.deepEqual(settledUnknown, { mode: "PENDING_HANDLE", label: "请先核对原订单" });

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
  assert.match(
    checkoutSrc,
    /pendingHandle\s*&&\s*!submitting\s*&&/,
    "CheckoutModal must not render checkout-unknown-panel while submitting is still true",
  );
});

import "./fe-buyer-center-invariants.test.mjs";
import "./fe-buyer-center-tabs.test.mjs";

