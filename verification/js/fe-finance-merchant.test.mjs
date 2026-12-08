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
  const apiSrc = [
    "clients/admin-web/src/services/api.ts",
    "clients/admin-web/src/services/platformReads.ts",
    "clients/admin-web/src/services/platformOpsReads.ts",
  ].map(read).join("\n");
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
import "./fe-voucher-selection-310.test.mjs";

test("services/api.ts modular split preserves health 503 decode, finance enrich reads, category merge, mapper & commands", async (t) => {
  const apiUrl = new URL("../../clients/admin-web/src/services/api.ts", import.meta.url);
  const { api, getSessionEpoch, registerSessionResetListener } = (
    await runnerImport(fileURLToPath(apiUrl), { configFile: false })
  ).module;

  assert.equal(typeof getSessionEpoch, "function");
  assert.equal(typeof registerSessionResetListener, "function");

  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const href = String(url);
    calls.push({ href, method: init?.method ?? "GET", body: init?.body });
    if (href.endsWith("/api/health")) {
      return new Response(
        JSON.stringify({ data: { status: "DEGRADED", storage: "mysql" } }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    }
    if (href.includes("view=payments")) {
      return Response.json({ data: { items: [{ id: "pay_1" }], nextCursor: "cur_p2" } });
    }
    if (href.includes("view=wechatShipping")) {
      return Response.json({ data: { items: [{ id: "ws_1" }], nextCursor: null } });
    }
    if (href.endsWith("/api/categories")) {
      return Response.json({
        data: [
          { code: "STEEL", name: "钢材", sortOrder: 20, enabled: true, version: 1 },
          { code: "WOOD", name: "木材", sortOrder: 10, enabled: true, version: 1 },
        ],
      });
    }
    if (href.includes("view=categories")) {
      return Response.json({
        data: {
          items: [
            { code: "STEEL", name: "特种钢材", scenes: ["WHOLESALE"], sortOrder: 5, enabled: false, version: 2 },
          ],
        },
      });
    }
    if (href.endsWith("/api/commands/merchant.review")) {
      return Response.json({ data: { id: "mer_1", state: "ACTIVE" } });
    }
    return Response.json({ data: {} });
  });

  const health = await api.health();
  assert.equal(health.status, "DEGRADED");

  const payPage = await api.loadFinanceViewPage("payments", { cursor: "cur_p1", state: "PAID" });
  assert.equal(payPage.items.length, 1);
  assert.equal(payPage.nextCursor, "cur_p2");
  assert.ok(calls.some((c) => c.href.includes("view=payments") && c.href.includes("enrich=true")));

  const wsPage = await api.loadFinanceViewPage("wechatShipping");
  assert.equal(wsPage.items.length, 1);
  assert.ok(calls.some((c) => c.href.includes("view=wechatShipping") && !c.href.includes("enrich=true")));

  const cats = await api.loadAllPlatformCategories();
  assert.deepEqual(
    cats.map((c) => ({ code: c.code, name: c.name, enabled: c.enabled, version: c.version })),
    [
      { code: "STEEL", name: "特种钢材", enabled: false, version: 2 },
      { code: "WOOD", name: "木材", enabled: true, version: 1 },
    ],
  );

  const mappedAs = api.mapAfterSalesRecord({
    id: "as_1",
    orderId: "ord_1",
    state: "DISPUTED",
    reason: "破损",
    merchantId: "mer_1",
    ownerId: "usr_12345678",
    type: "REFUND_ONLY",
    allocation: { cents: { l1: 1250 }, freightCents: 300 },
  });
  assert.equal(mappedAs.status, "平台介入");
  assert.equal(mappedAs.amount, 15.5);

  const reviewed = await api.reviewMerchant({
    merchantId: "mer_1",
    approve: true,
    reason: "资质齐全",
  });
  assert.equal(reviewed.id, "mer_1");
  assert.equal(reviewed.status, "ACTIVE");
  const cmdCall = calls.find((c) => c.href.endsWith("/api/commands/merchant.review"));
  assert.ok(cmdCall);
  assert.deepEqual(JSON.parse(String(cmdCall.body)), {
    merchantId: "mer_1",
    approve: true,
    reason: "资质齐全",
  });
});

test("Issue #321 Part 1a: RefundsSection renders dual-review warning on full wrapped row in both actionable and abnormal branches", () => {
  const paymentById = new Map([
    [
      "pay_ord_dual_1",
      {
        id: "pay_ord_dual_1",
        version: 1,
        ownerId: "u_buyer_1",
        merchantId: "m_self_001",
        _merchantName: "易富路自营供应链中心",
        orderId: "ord_dual_1",
        channel: "BANK",
        payeeRef: "self-acct",
        amountCents: 12000,
        state: "SUCCEEDED",
        refundedCents: 0,
      },
    ],
    [
      "pay_ord_dual_2",
      {
        id: "pay_ord_dual_2",
        version: 1,
        ownerId: "u_buyer_2",
        merchantId: "m_self_001",
        _merchantName: "易富路自营供应链中心",
        orderId: "ord_dual_2",
        channel: "WECHAT",
        payeeRef: "wx-acct",
        amountCents: 22000,
        state: "SUCCEEDED",
        refundedCents: 0,
      },
    ],
  ]);
  const refunds = [
    {
      id: "late_ord_dual1234",
      version: 0,
      ownerId: "u_buyer_1",
      merchantId: "m_self_001",
      _merchantName: "易富路自营供应链中心",
      orderId: "ord_dual_1",
      paymentId: "pay_ord_dual_1",
      amountCents: 12000,
      state: "REQUESTED",
      requestedBy: "usr_fin_self_01",
    },
    {
      id: "refund_as_abn5678",
      version: 0,
      ownerId: "u_buyer_2",
      merchantId: "m_self_001",
      _merchantName: "易富路自营供应链中心",
      orderId: "ord_dual_2",
      paymentId: "pay_ord_dual_2",
      amountCents: 22000,
      state: "ABNORMAL",
      providerStatus: "CLOSED",
      requestedBy: "usr_fin_self_01",
    },
  ];
  const merchantNames = buildFinanceMerchantNameMap([], [...paymentById.values()], refunds);
  const html = renderToStaticMarkup(
    React.createElement(RefundsSection, {
      visibleRefunds: refunds,
      paymentById,
      merchantNames,
      health: { wechatPayments: true, wechatPaySimulator: true },
      canVerify: true,
      currentUserId: "usr_fin_self_01",
      isMakerCheckerBlocked: () => false,
      onMutated: async () => {},
      onDemoRefundConfirmed: () => {},
      onNotify: () => {},
    }),
  );

  // Both REQUESTED (actionable) and ABNORMAL (isAbnormal) rows emit wrapped review hint class + full text
  const hintMatches = html.match(/class="warning-text finance-refund-review-hint">本人发起的退款需另一位财务复核<\/small>/g) ?? [];
  assert.equal(hintMatches.length, 2, "both actionable and abnormal branches must render finance-refund-review-hint");
  assert.ok(html.includes("#DUAL1234"), "late_ord_* refund ID must display distinguishing suffix instead of #LATEORD");
  assert.ok(html.includes("#ABN5678"), "refund_as_* refund ID must display distinguishing suffix");

  const govCss = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/styles/02-governance-suppliers.css"),
    "utf8",
  );
  assert.ok(
    govCss.includes(".finance-refunds-table .data-tr > span:not(.row-actions) small,"),
    "02-governance-suppliers.css must not ellipsis-truncate small inside .row-actions",
  );
  const polishCss = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/styles/06-ui-polish.css"),
    "utf8",
  );
  assert.ok(polishCss.includes(".finance-refunds-table .data-tr > .row-actions"));
  assert.ok(polishCss.includes("flex-wrap: wrap"));
  assert.ok(polishCss.includes("flex: 1 0 100%"));
  assert.ok(polishCss.includes("overflow: visible"));
  assert.ok(polishCss.includes("text-overflow: clip"));
  assert.ok(polishCss.includes("white-space: normal"));
});
