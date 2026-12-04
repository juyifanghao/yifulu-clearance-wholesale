import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

async function loadFinanceModules() {
  const src = fileURLToPath(new URL("../../clients/admin-web/src/", import.meta.url)).replaceAll("\\", "/");
  const entry = "virtual:finance-merchant-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => null } });
  try {
    return (await runnerImport(entry, {
      configFile: false,
      plugins: [{
        name: "finance-merchant-test-entry",
        resolveId(id) { if (id === entry) return "\0" + entry; },
        load(id) {
          if (id === "\0" + entry) {
            return [
              `export * from "/@fs/${src}domain/financeMerchant.ts";`,
              `export { PlatformFinancePage } from "/@fs/${src}pages/PlatformFinancePage.tsx";`,
              `export { RefundsSection } from "/@fs/${src}pages/finance/RefundsSection.tsx";`,
              `export { PaymentsSection } from "/@fs/${src}pages/finance/PaymentsSection.tsx";`,
              `export { ReconciliationSection } from "/@fs/${src}pages/finance/ReconciliationSection.tsx";`,
            ].join("\n");
          }
        },
      }],
    })).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

const {
  buildFinanceMerchantNameMap,
  collectKnownFinanceMerchantIds,
  formatFinanceMerchantOptionLabel,
  formatUnknownMerchantLabel,
  resolveFinanceMerchantName,
  resolveFinanceMerchantSearchName,
  PlatformFinancePage,
  RefundsSection,
  PaymentsSection,
  ReconciliationSection,
} = await loadFinanceModules();

const REFUND_SELF = {
  id: "ref_self_1", version: 0, ownerId: "u_buyer_1", merchantId: "m_self_001",
  _merchantName: "易富路自营供应链中心", _sellerType: "SELF_OPERATED",
  orderId: "ord_1", paymentId: "pay_self_1", amountCents: 12000, state: "REQUESTED",
};
const REFUND_SUSPENDED_FACTORY = {
  id: "ref_suspended_2", version: 0, ownerId: "u_buyer_2", merchantId: "m_factory_suspended_002",
  _merchantName: "华东五金直供厂", _sellerType: "FACTORY",
  orderId: "ord_2", paymentId: "pay_2", amountCents: 35000, state: "REQUESTED",
};
const REFUND_ORPHAN = {
  id: "ref_orphan_3", version: 0, ownerId: "u_buyer_3", merchantId: "m_orphan_abcdef",
  orderId: "ord_3", paymentId: "pay_orphan_3", amountCents: 5000, state: "REQUESTED",
};
// Payment hydrated via /api/resources/payments/{id} without _merchantName
const HYDRATED_FACTORY_PAYMENT = {
  id: "pay_2", version: 1, ownerId: "u_buyer_2", merchantId: "m_factory_suspended_002",
  orderId: "ord_2", channel: "BANK", payeeRef: "factory-payee",
  amountCents: 35000, state: "SUCCEEDED", refundedCents: 0,
};

test("finance-only actor with empty merchants[] resolves real names for SELF_OPERATED, suspended FACTORY, and hydrated sibling rows", () => {
  const names = buildFinanceMerchantNameMap([], [HYDRATED_FACTORY_PAYMENT], [REFUND_SELF, REFUND_SUSPENDED_FACTORY, REFUND_ORPHAN]);
  assert.equal(names.get("m_self_001"), "易富路自营供应链中心");
  assert.equal(names.get("m_factory_suspended_002"), "华东五金直供厂");
  assert.equal(names.has("m_orphan_abcdef"), false);

  assert.equal(resolveFinanceMerchantName(REFUND_SELF, names), "易富路自营供应链中心");
  assert.equal(resolveFinanceMerchantName(REFUND_SUSPENDED_FACTORY, names), "华东五金直供厂");
  assert.equal(resolveFinanceMerchantName(HYDRATED_FACTORY_PAYMENT, names), "华东五金直供厂");

  // Truly missing merchant must NEVER be mislabeled as "入驻商家"
  const orphanLabel = resolveFinanceMerchantName(REFUND_ORPHAN, names);
  assert.ok(!orphanLabel.includes("入驻商家"), `unexpected fallback: ${orphanLabel}`);
  assert.equal(orphanLabel, formatUnknownMerchantLabel("m_orphan_abcdef"));
  assert.equal(formatUnknownMerchantLabel(""), "未知商家");

  // Search helper returns authoritative name or empty string (never fake fallback text)
  assert.equal(resolveFinanceMerchantSearchName(REFUND_SELF, names), "易富路自营供应链中心");
  assert.equal(resolveFinanceMerchantSearchName(HYDRATED_FACTORY_PAYMENT, names), "华东五金直供厂");
  assert.equal(resolveFinanceMerchantSearchName(REFUND_ORPHAN, names), "");

  // Reconciliation modal merchant dropdown collects all known IDs & formats names cleanly
  const knownIds = collectKnownFinanceMerchantIds([], [HYDRATED_FACTORY_PAYMENT], [REFUND_SELF, REFUND_SUSPENDED_FACTORY, REFUND_ORPHAN]);
  assert.deepEqual(knownIds, ["m_factory_suspended_002", "m_self_001", "m_orphan_abcdef"]);
  assert.ok(formatFinanceMerchantOptionLabel("m_self_001", names).startsWith("易富路自营供应链中心（"));
  assert.ok(formatFinanceMerchantOptionLabel("m_orphan_abcdef", names).startsWith("未知商家（"));
});

test("RefundsSection, PaymentsSection, ReconciliationSection, and PlatformFinancePage render real names and never fall back to 入驻商家", () => {
  const refunds = [REFUND_SELF, REFUND_ORPHAN];
  const payments = [
    {
      id: "pay_self_1", version: 0, ownerId: "u_buyer_1", merchantId: "m_self_001",
      _merchantName: "易富路自营供应链中心", _sellerType: "SELF_OPERATED",
      orderId: "ord_1", channel: "BANK", payeeRef: "self-payee", amountCents: 12000, state: "SUCCEEDED", refundedCents: 0,
    },
    {
      id: "pay_orphan_3", version: 0, ownerId: "u_buyer_3", merchantId: "m_orphan_abcdef",
      orderId: "ord_3", channel: "TEST", payeeRef: "orphan-payee", amountCents: 5000, state: "PENDING", refundedCents: 0,
    },
  ];
  const reconciliations = [
    {
      id: "rec_factory_1", version: 0, ownerId: "u_fin", merchantId: "m_factory_suspended_002",
      _merchantName: "华东五金直供厂", _sellerType: "FACTORY",
      createdAt: "2026-11-26T08:00:00Z", sourceReference: "STMT-001", mismatches: [], comparedRows: 2,
    },
    {
      id: "rec_orphan_2", version: 0, ownerId: "u_fin", merchantId: "m_orphan_abcdef",
      createdAt: "2026-11-26T08:00:00Z", sourceReference: "STMT-002", mismatches: [], comparedRows: 0,
    },
  ];

  // Empty merchants[] simulates pure finance role without platform.merchant.review
  const merchantNames = buildFinanceMerchantNameMap([], payments, refunds, reconciliations);
  const paymentById = new Map(payments.map((p) => [p.id, p]));
  const noop = () => {};
  const noopAsync = async () => {};
  const notBlocked = () => false;

  const refundsHtml = renderToStaticMarkup(React.createElement(RefundsSection, {
    visibleRefunds: refunds, paymentById, merchantNames, health: null, canVerify: true,
    isMakerCheckerBlocked: notBlocked, onMutated: noopAsync, onDemoRefundConfirmed: noop, onNotify: noop,
  }));
  assert.ok(refundsHtml.includes("易富路自营供应链中心"));
  assert.ok(refundsHtml.includes("未知商家"));
  assert.ok(!refundsHtml.includes("入驻商家"));

  const paymentsHtml = renderToStaticMarkup(React.createElement(PaymentsSection, {
    visiblePayments: payments, latestVoucherByPayment: new Map(), merchantNames, health: null, canVerify: true,
    isMakerCheckerBlocked: notBlocked, onMutated: noopAsync, onDemoPaymentConfirmed: noop, onNotify: noop,
  }));
  assert.ok(paymentsHtml.includes("易富路自营供应链中心"));
  assert.ok(paymentsHtml.includes("未知商家"));
  assert.ok(!paymentsHtml.includes("入驻商家"));

  const reconHtml = renderToStaticMarkup(React.createElement(ReconciliationSection, {
    reconciliations, merchantNames, canReconcile: true,
  }));
  assert.ok(reconHtml.includes("华东五金直供厂"));
  assert.ok(reconHtml.includes("未知商家"));
  assert.ok(!reconHtml.includes("入驻商家"));

  const pageHtml = renderToStaticMarkup(React.createElement(PlatformFinancePage, {
    merchants: [],
    access: {
      kind: "authenticated", scope: "platform", userId: "u_demo_finance",
      permissions: ["platform.payment.verify", "platform.reconciliation.read"],
      platformRoles: ["FINANCE"], memberMerchantIds: [],
    },
    onNotify: noop,
  }));
  assert.ok(!pageHtml.includes("入驻商家"));
});

test("static regression guard: least-privilege accessControl preserved, enrich wired, and finance UI has zero 入驻商家 fallbacks", () => {
  const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");
  assert.ok(
    read("clients/admin-web/src/domain/accessControl.ts").includes(
      'case "merchants": return hasPermission(access, "platform.merchant.review");',
    ),
    "accessControl.ts must keep platform.merchant.review least-privilege guard for merchants",
  );
  const apiSrc = read("clients/admin-web/src/services/api.ts");
  for (const view of ['"payments"', '"vouchers"', '"refunds"', '"reconciliation"', '"invoices"']) {
    assert.ok(apiSrc.includes(view), `api.ts must include ${view} in finance enrichment`);
  }
  assert.ok(apiSrc.includes("enrich: FINANCE_ENRICHED_VIEWS.has(view)"));

  for (const rel of [
    "clients/admin-web/src/pages/PlatformFinancePage.tsx",
    "clients/admin-web/src/pages/finance/RefundsSection.tsx",
    "clients/admin-web/src/pages/finance/PaymentsSection.tsx",
    "clients/admin-web/src/pages/finance/ReconciliationSection.tsx",
    "clients/admin-web/src/pages/finance/payments/PaymentActionModals.tsx",
    "clients/admin-web/src/pages/finance/refunds/RefundConfirmAndCancelModals.tsx",
    "clients/admin-web/src/pages/finance/refunds/AbnormalRefundResolveModal.tsx",
    "clients/admin-web/src/pages/finance/reconciliation/ReconciliationDetailDrawer.tsx",
    "clients/admin-web/src/pages/finance/reconciliation/ReconcileStatementModal.tsx",
    "clients/admin-web/src/pages/finance/invoices/InvoiceActionDrawer.tsx",
    "clients/admin-web/src/pages/finance/invoices/InvoiceSummaryCards.tsx",
  ]) {
    assert.ok(!read(rel).includes('"入驻商家"'), `${rel} must not contain dishonest "入驻商家" fallback`);
  }
});

import "./fe-finance-write-mutex.test.mjs";
