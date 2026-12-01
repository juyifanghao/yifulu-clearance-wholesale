import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

function createStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(String(k), String(v));
    },
    removeItem: (k) => {
      map.delete(String(k));
    },
    clear: () => map.clear(),
  };
}

if (!globalThis.sessionStorage) globalThis.sessionStorage = createStorage();
if (!globalThis.localStorage) globalThis.localStorage = createStorage();
if (!globalThis.window) globalThis.window = new EventTarget();
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, init = {}) {
      super(type, init);
      this.detail = init.detail;
    }
  };
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const { storefrontApi } = await import(
  "../../clients/admin-web/src/pages/storefront/storefrontApi.ts"
);
const { TabCacheController, hydrateOrderAssociations } = await import(
  "../../clients/admin-web/src/pages/storefront/buyerCenterLoader.ts"
);
const { summarizeBuyerLiveStats } = await import(
  "../../clients/admin-web/src/pages/storefront/buyerStats.ts"
);

test("P1-01: storefrontApi exposes single-page cursor loadCatalogPage with server filters and no 5-page silent truncation", async () => {
  const src = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/pages/storefront/storefrontApi.ts"),
    "utf8",
  );
  assert.equal(
    /for\s*\(\s*let\s+pageIdx\s*=\s*0\s*;\s*pageIdx\s*<\s*5/.test(src),
    false,
    "storefrontApi.ts must not silently truncate catalog or buyer views at 5 pages!",
  );
  assert.equal(
    typeof storefrontApi.loadCatalogPage,
    "function",
    "storefrontApi must expose loadCatalogPage for server-filtered cursor pagination",
  );

  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    requestedUrls.push(u);
    const parsed = new URL(u, "http://test.invalid");
    const q = parsed.searchParams.get("q") ?? "";
    const cursor = parsed.searchParams.get("cursor") ?? "";
    if (q === "深页工业阀门-P6") {
      return jsonResponse(200, {
        data: {
          items: [{ id: "lst_p6_target", title: "深页工业阀门-P6", scene: "WHOLESALE" }],
          nextCursor: null,
        },
      });
    }
    const pageNum = cursor ? Number(cursor.replace("cur_", "")) : 1;
    return jsonResponse(200, {
      data: {
        items: [{ id: `lst_p${pageNum}`, title: `商品页${pageNum}`, scene: "WHOLESALE" }],
        nextCursor: pageNum < 7 ? `cur_${pageNum + 1}` : null,
      },
    });
  };

  // Search pushes q/scene/category directly to server and finds page-6 item immediately
  const searched = await storefrontApi.loadCatalogPage({
    scene: "WHOLESALE",
    category: "HARDWARE",
    q: "深页工业阀门-P6",
  });
  assert.equal(searched.items.length, 1);
  assert.equal(searched.items[0].id, "lst_p6_target");
  assert.equal(searched.nextCursor, null);
  assert.ok(
    requestedUrls[0].includes("scene=WHOLESALE") &&
      requestedUrls[0].includes("category=HARDWARE") &&
      requestedUrls[0].includes("q="),
    `Expected server-side query params in ${requestedUrls[0]}`,
  );

  // Cursor pagination reaches past page 5 all the way to page 7
  const seen = [];
  let cursor = null;
  for (let i = 0; i < 7; i += 1) {
    const page = await storefrontApi.loadCatalogPage({ cursor });
    seen.push(...page.items.map((x) => x.id));
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  assert.deepEqual(seen, [
    "lst_p1",
    "lst_p2",
    "lst_p3",
    "lst_p4",
    "lst_p5",
    "lst_p6",
    "lst_p7",
  ]);
});

test("P1-02: storefrontApi buyer views support cursor pagination past page 5 and BuyerCenterView avoids 9-way loadAll blast", async () => {
  assert.equal(
    typeof storefrontApi.loadBuyerOrdersPage,
    "function",
    "storefrontApi must expose paginated loadBuyerOrdersPage",
  );
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url), "http://test.invalid");
    const cursor = parsed.searchParams.get("cursor") ?? "";
    const pageNum = cursor ? Number(cursor.replace("ord_cur_", "")) : 1;
    return jsonResponse(200, {
      data: {
        items: [{ id: `ord_${pageNum}`, state: "ACTIVE" }],
        nextCursor: pageNum < 6 ? `ord_cur_${pageNum + 1}` : null,
      },
    });
  };

  const collected = [];
  let cursor = null;
  for (let i = 0; i < 6; i += 1) {
    const page = await storefrontApi.loadBuyerOrdersPage({ cursor });
    collected.push(...page.items.map((x) => x.id));
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  assert.deepEqual(collected, ["ord_1", "ord_2", "ord_3", "ord_4", "ord_5", "ord_6"]);

  const buyerCenterSrc = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/pages/storefront/BuyerCenterView.tsx"),
    "utf8",
  );
  assert.equal(
    /storefrontApi\.loadBuyerOrders\(\),\s*storefrontApi\.loadBuyerShipments\(\),\s*storefrontApi\.loadBuyerPayments\(\),\s*storefrontApi\.loadBuyerVouchers\(\),\s*storefrontApi\.loadBuyerQuotes\(\),\s*storefrontApi\.loadBuyerAppointments\(\),\s*storefrontApi\.loadBuyerAfterSales\(\),\s*storefrontApi\.loadInvoiceProfiles\(\),\s*storefrontApi\.loadBuyerInvoices\(\)/.test(
      buyerCenterSrc,
    ),
    false,
    "BuyerCenterView.tsx must not fan out all 9 buyer modules unconditionally in loadAll()!",
  );
});

test("P1-05: OffersPage, OrdersPage, and SupplierPortalPage disclose partial counts with '+' when nextCursor/hasMore exists", () => {
  const offersSrc = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/pages/merchant/OffersPage.tsx"),
    "utf8",
  );
  assert.ok(
    offersSrc.includes("nextCursor ?") && offersSrc.includes("+"),
    "OffersPage.tsx must disclose '+' when nextCursor exists on KPI counts",
  );

  const ordersSrc = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/pages/management/OrdersPage.tsx"),
    "utf8",
  );
  assert.ok(
    ordersSrc.includes('hasMoreOrders ? "+" : ""'),
    "OrdersPage.tsx must disclose '+' on order summary KPIs when hasMoreOrders is true",
  );

  const supplierSrc = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/pages/SupplierPortalPage.tsx"),
    "utf8",
  );
  assert.ok(
    supplierSrc.includes("dispatchesNextCursor ?") && supplierSrc.includes("+"),
    "SupplierPortalPage.tsx must disclose '+' on dispatch KPIs when dispatchesNextCursor exists",
  );
});

test("R2-FE02-01: BuyerCenterView tab cache must NOT poison failed tabs and must hydrate shipments/payments/invoices/vouchers for page-2+ orders", async () => {

  // 1. Failed tab load MUST NOT mark tab loaded -> switching away and back MUST retry!
  const cache = new TabCacheController();
  assert.equal(cache.shouldSkipLoad("orders", false), false);
  cache.markLoadResult("orders", false);
  assert.equal(
    cache.shouldSkipLoad("orders", false),
    false,
    "Failed orders load must NOT be cached as loaded!",
  );
  cache.markLoadResult("orders", true);
  assert.equal(cache.shouldSkipLoad("orders", false), true);
  assert.equal(cache.shouldSkipLoad("orders", true), false, "force=true must bypass cache");
  cache.reset();
  assert.equal(cache.shouldSkipLoad("orders", false), false, "reset() on user change must clear cache");

  // 2. Page-2 order hydration MUST fetch order-scoped shipments/payments/invoices & follow voucher cursor for BANK payments
  const calls = { shipments: [], payments: [], invoices: [], vouchers: [] };
  const result = await hydrateOrderAssociations({
    orders: [
      { id: "ord_p2_1", state: "ACTIVE", paymentState: "PAID", delivery: { method: "PICKUP" } },
      { id: "ord_p2_2", state: "ACTIVE", paymentState: "PENDING", delivery: { method: "SHIP" } },
    ],
    existingShipments: [{ id: "ship_p1", orderId: "ord_p1", method: "SHIP", state: "SHIPPED" }],
    existingPayments: [{ id: "pay_p1", orderId: "ord_p1", channel: "WECHAT", state: "SUCCEEDED" }],
    existingVouchers: [{ id: "vou_p1", paymentId: "pay_old", state: "APPROVED" }],
    existingInvoices: [{ id: "inv_p1", orderId: "ord_p1", state: "ISSUED" }],
    vouchersNextCursor: "v_cur_2",
    forceHydrateAll: true,
    fetchShipmentsByOrder: async (orderId) => {
      calls.shipments.push(orderId);
      if (orderId === "ord_p2_1") {
        return {
          items: [{ id: "ship_p2_1", orderId: "ord_p2_1", method: "PICKUP", state: "READY" }],
          nextCursor: null,
        };
      }
      return { items: [], nextCursor: null };
    },
    fetchPaymentsByOrder: async (orderId) => {
      calls.payments.push(orderId);
      if (orderId === "ord_p2_2") {
        return {
          items: [{ id: "pay_bank_p2", orderId: "ord_p2_2", channel: "BANK", state: "PENDING" }],
          nextCursor: null,
        };
      }
      return { items: [], nextCursor: null };
    },
    fetchInvoicesByOrder: async (orderId) => {
      calls.invoices.push(orderId);
      if (orderId === "ord_p2_1") {
        return {
          items: [{ id: "inv_p2_1", orderId: "ord_p2_1", state: "ISSUED" }],
          nextCursor: null,
        };
      }
      return { items: [], nextCursor: null };
    },
    fetchVouchersPage: async (cursor) => {
      calls.vouchers.push(cursor);
      return {
        items: [{ id: "vou_bank_p2", paymentId: "pay_bank_p2", state: "REJECTED" }],
        nextCursor: null,
      };
    },
  });

  assert.deepEqual(calls.shipments.sort(), ["ord_p2_1", "ord_p2_2"]);
  assert.deepEqual(calls.payments.sort(), ["ord_p2_1", "ord_p2_2"]);
  assert.deepEqual(calls.invoices.sort(), ["ord_p2_1", "ord_p2_2"]);
  assert.deepEqual(calls.vouchers, ["v_cur_2"]);
  assert.ok(result.shipments.some((s) => s.id === "ship_p2_1"), "Page-2 shipment must be merged");
  assert.ok(result.newShipments.some((s) => s.id === "ship_p2_1"), "New ready pickup shipment returned for pickup-code fetch");
  assert.ok(result.payments.some((p) => p.id === "pay_bank_p2"), "Page-2 payment must be merged");
  assert.ok(result.invoices.some((i) => i.id === "inv_p2_1"), "Page-2 invoice must be merged");
  assert.ok(result.vouchers.some((v) => v.id === "vou_bank_p2"), "Page-2 BANK payment voucher must be linked");
  assert.equal(result.vouchersIncomplete, false);
  assert.equal(result.vouchersNextCursor, null);

  // 3. When voucher pages hit cap while BANK payment still unmatched, vouchersIncomplete MUST be true (honest degradation)
  const capped = await hydrateOrderAssociations({
    orders: [{ id: "ord_cap", state: "ACTIVE", paymentState: "PENDING", delivery: { method: "SHIP" } }],
    existingShipments: [],
    existingPayments: [],
    existingVouchers: [],
    existingInvoices: [],
    vouchersNextCursor: "v_cap_1",
    forceHydrateAll: true,
    maxVoucherPages: 2,
    fetchShipmentsByOrder: async () => ({ items: [], nextCursor: null }),
    fetchPaymentsByOrder: async () => ({
      items: [{ id: "pay_bank_missing_v", orderId: "ord_cap", channel: "BANK", state: "PENDING" }],
      nextCursor: null,
    }),
    fetchInvoicesByOrder: async () => ({ items: [], nextCursor: null }),
    fetchVouchersPage: async (c) => ({
      items: [{ id: `vou_unrelated_${c}`, paymentId: "pay_other", state: "APPROVED" }],
      nextCursor: `${c}_next`,
    }),
  });
  assert.equal(
    capped.vouchersIncomplete,
    true,
    "Unmatched BANK payment with remaining voucher cursor must surface vouchersIncomplete=true",
  );
});

test("R2-FE02-02: summarizeBuyerLiveStats distinguishes complete, partial (ordersTruncated/inquiriesTruncated), and unavailable (null)", () => {
  const partial = summarizeBuyerLiveStats(
    {
      status: "fulfilled",
      value: {
        items: [{ id: "o1", state: "ACTIVE", paymentState: "PENDING", shipped: {}, delivery: { method: "SHIP" } }],
        nextCursor: "ord_next_2",
      },
    },
    {
      status: "fulfilled",
      value: { items: [{ id: "q1", state: "QUOTED" }], nextCursor: "quo_next_2" },
    },
    {
      status: "fulfilled",
      value: { items: [], nextCursor: null },
    },
  );
  assert.equal(partial.pendingPay, 1);
  assert.equal(partial.ordersTruncated, true);
  assert.equal(partial.activeInquiries, 1);
  assert.equal(partial.inquiriesTruncated, true);
  assert.equal(partial.hasError, false);
});
