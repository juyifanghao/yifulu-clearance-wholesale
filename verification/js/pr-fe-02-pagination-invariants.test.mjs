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
