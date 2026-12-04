import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const harness = createRequire(import.meta.url)("./client-checks/harness.cjs");

async function loadWebModule(relPath) {
  const source = new URL(
    `../../clients/admin-web/src/${relPath}`,
    import.meta.url,
  );
  const { module } = await runnerImport(fileURLToPath(source), {
    configFile: false,
  });
  return module;
}

const apiBoundary = await loadWebModule("services/apiBoundary.ts");
const merchantApi = await loadWebModule("pages/merchant/merchantApi.ts");
const merchantSupplierApi = await loadWebModule(
  "pages/merchant/api/merchantSupplierApi.ts",
);
const shippingHelpers = await loadWebModule(
  "pages/merchant/shipping/shippingHelpers.ts",
);
const clearanceHelpers = await loadWebModule(
  "pages/merchant/clearance/clearanceHelpers.ts",
);
const dateTime = await loadWebModule("domain/dateTime.ts");
const offerHelpers = await loadWebModule(
  "pages/merchant/offers/offerHelpers.ts",
);
const merchantShared = await loadWebModule("pages/merchant/shared.tsx");
const buyerAddressBook = await loadWebModule(
  "pages/storefront/buyerAddressBook.ts",
);
const txRecoveryStore = await loadWebModule("services/txRecoveryStore.ts");

test("FINAL-05 (1.1): withMerchantError preserves txOutcome, requestId, replayed, status, and code", async () => {
  assert.equal(typeof merchantApi.withMerchantError, "function");
  const upstream = new Error("库存不足");
  upstream.code = "OUT_OF_STOCK";
  upstream.status = 409;
  upstream.txOutcome = "REJECTED";
  upstream.requestId = "req_final05_01";
  upstream.replayed = true;

  await assert.rejects(
    () =>
      merchantApi.withMerchantError(async () => {
        throw upstream;
      }),
    (err) => {
      assert.equal(err.code, "OUT_OF_STOCK");
      assert.equal(err.status, 409);
      assert.equal(err.txOutcome, "REJECTED");
      assert.equal(err.requestId, "req_final05_01");
      assert.equal(err.replayed, true);
      assert.equal(apiBoundary.classifyCommandOutcome(err), "REJECTED");
      return true;
    },
  );
});

test("FINAL-05 (1.2): OrderDrawer shipment validation handles empty pickupExpiresAt for SHIP and PICKUP without RangeError", () => {
  assert.equal(typeof shippingHelpers.resolveOrderShipmentValidation, "function");
  const nowMs = Date.parse("2026-12-03T10:00:00.000Z");

  // Express delivery with empty pickupExpiresAt MUST NOT throw RangeError and MUST emit null (never "" which fails backend Instant.parse)
  const shipResult = shippingHelpers.resolveOrderShipmentValidation({
    delivery: "物流",
    carrier: "顺丰速运",
    trackingNo: "SF1234567890",
    pickupLocation: "",
    pickupExpiresAt: "",
    nowMs,
  });
  assert.deepEqual(shipResult, { error: "", pickupExpiresIso: null });

  // Pickup delivery with empty pickupExpiresAt MUST return validation error (not NaN bypass + RangeError)
  const emptyPickup = shippingHelpers.resolveOrderShipmentValidation({
    delivery: "自提",
    carrier: "",
    trackingNo: "",
    pickupLocation: "杭州总仓自提点",
    pickupExpiresAt: "",
    nowMs,
  });
  assert.equal(emptyPickup.error, "自提有效期必须晚于当前时间");
  assert.equal(emptyPickup.pickupExpiresIso, null);

  // Pickup delivery with invalid date string MUST return validation error
  const invalidPickup = shippingHelpers.resolveOrderShipmentValidation({
    delivery: "自提",
    carrier: "",
    trackingNo: "",
    pickupLocation: "杭州总仓自提点",
    pickupExpiresAt: "not-a-valid-date",
    nowMs,
  });
  assert.equal(invalidPickup.error, "自提有效期必须晚于当前时间");
  assert.equal(invalidPickup.pickupExpiresIso, null);

  // Pickup delivery with future timestamp succeeds and produces valid ISO
  const validPickup = shippingHelpers.resolveOrderShipmentValidation({
    delivery: "自提",
    carrier: "",
    trackingNo: "",
    pickupLocation: "杭州总仓自提点",
    pickupExpiresAt: "2026-12-05T18:00:00.000Z",
    nowMs,
  });
  assert.equal(validPickup.error, "");
  assert.equal(validPickup.pickupExpiresIso, "2026-12-05T18:00:00.000Z");
});

test("FINAL-05 (1.3): normalizeSupplierShipment coalesces nullable carrier/trackingNo to empty string and omits phantom shippedAt", () => {
  assert.equal(typeof merchantSupplierApi.normalizeSupplierShipment, "function");
  const normalized = merchantSupplierApi.normalizeSupplierShipment({
    id: "ship_sup_1",
    version: 2,
    orderId: "ord_1",
    merchantId: "mer_1",
    supplierId: "sup_1",
    dispatchId: "disp_1",
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    trackingSource: "SUPPLIER_MANUAL",
    carrier: null,
    carrierCode: "",
    trackingNo: null,
    trackingCorrectionCount: 0,
    previousTrackingNo: "",
    quantities: { l1: 5 },
    received: {},
  });
  assert.equal(normalized.carrier, "");
  assert.equal(normalized.trackingNo, "");
  assert.equal(normalized.carrier.trim(), "");
  assert.equal(normalized.trackingNo.trim(), "");
  assert.equal(Object.hasOwn(normalized, "shippedAt"), false);
});

test("FINAL-05 (1.4): InquiriesPage quote reply uses authoritative expiresAtIso and exact cent math", () => {
  assert.equal(typeof clearanceHelpers.resolveQuoteReplyExpiryMs, "function");
  assert.equal(typeof clearanceHelpers.computeQuoteReplyPreview, "function");

  const nowMs = Date.parse("2026-12-03T00:00:00.000Z");
  // Authoritative ISO timestamp takes precedence over display string
  const resolvedMs = clearanceHelpers.resolveQuoteReplyExpiryMs(
    {
      expires: "2026-12-05 16:00",
      expiresAtIso: "2026-12-05T08:00:00.000Z",
    },
    nowMs,
  );
  assert.equal(resolvedMs, Date.parse("2026-12-05T08:00:00.000Z"));

  // Fallback quote.expires already carrying Z or explicit offset MUST NOT append duplicate +08:00 -> NaN
  assert.equal(
    clearanceHelpers.resolveQuoteReplyExpiryMs(
      { expires: "2026-12-05T08:00:00Z" },
      nowMs,
    ),
    Date.parse("2026-12-05T08:00:00.000Z"),
  );
  assert.equal(
    clearanceHelpers.resolveQuoteReplyExpiryMs(
      { expires: "2026-12-05T16:00:00+08:00" },
      nowMs,
    ),
    Date.parse("2026-12-05T08:00:00.000Z"),
  );
  assert.equal(
    clearanceHelpers.resolveQuoteReplyExpiryMs(
      { expires: "2026-12-05 16:00" },
      nowMs,
    ),
    Date.parse("2026-12-05T08:00:00.000Z"),
  );

  // Rejects trailing garbage and non-positive quantities
  const dirtyInput = clearanceHelpers.computeQuoteReplyPreview("12.5abc", 10, 20);
  assert.equal(dirtyInput.totalYuan, 0);
  assert.equal(dirtyInput.discountFold, "");
  assert.deepEqual(clearanceHelpers.computeQuoteReplyPreview("10", 0, 20), {
    goodsCents: 0,
    totalYuan: 0,
    discountFold: "",
  });

  // Exact cent calculation eliminates IEEE-754 float drift (19.99 * 3 === 59.97, not 59.970000000000006)
  const exact = clearanceHelpers.computeQuoteReplyPreview("19.99", 3, 25);
  assert.equal(exact.goodsCents, 5997);
  assert.equal(exact.totalYuan, 59.97);
  assert.equal(exact.discountFold, "8");

  // Sub-cent bulk unit prices: preview MUST match submit's multiplyYuanQtyToCents without per-unit truncation
  const subCentBulk = clearanceHelpers.computeQuoteReplyPreview("0.004", 1000, 0.01);
  assert.equal(subCentBulk.goodsCents, 400);
  assert.equal(subCentBulk.totalYuan, 4);
  assert.equal(subCentBulk.discountFold, "4");

  const subCentFold = clearanceHelpers.computeQuoteReplyPreview("0.094", 100, 0.1);
  assert.equal(subCentFold.goodsCents, 940);
  assert.equal(subCentFold.totalYuan, 9.4);
  assert.equal(subCentFold.discountFold, "9.4");

  const halfCentDiscount = clearanceHelpers.computeQuoteReplyPreview("1.005", 2, 1.01);
  assert.equal(halfCentDiscount.goodsCents, 201);
  assert.equal(halfCentDiscount.totalYuan, 2.01);
  assert.equal(halfCentDiscount.discountFold, "10");
});

test("FINAL-05 (1.5): Shanghai timezone formatting eliminates host timezone drift across Web and Mini-Program", () => {
  assert.equal(typeof dateTime.formatShanghaiTimeOnly, "function");
  // 2026-12-03T16:05:09Z is 2026-12-04 00:05:09 in Asia/Shanghai (UTC+8)
  const crossDayInstant = Date.parse("2026-12-03T16:05:09.000Z");
  assert.equal(dateTime.formatShanghaiTimeOnly(crossDayInstant), "00:05:09");
  // Plain date/datetime strings without offset must be interpreted as Asia/Shanghai (+08:00), never UTC
  assert.equal(dateTime.formatShanghaiTimeOnly("2026-12-03"), "00:00:00");
  assert.equal(dateTime.formatShanghaiTimeOnly("2026-12-03 10:05:09"), "10:05:09");
  assert.equal(dateTime.formatShanghaiTimeOnly("2026-12-03T10:05:09"), "10:05:09");
  assert.equal(dateTime.formatShanghaiTimeOnly("2026-12-03T02:05:09Z"), "10:05:09");

  // 2026-12-03T20:30:00Z is 2026-12-04 04:30 in Asia/Shanghai -> tomorrow is 2026-12-05
  const lateUtcMs = Date.parse("2026-12-03T20:30:00.000Z");
  assert.equal(dateTime.formatShanghaiDate(lateUtcMs + 86400_000), "2026-12-05");

  const miniFormat = admin("../mini-program/utils/format.js");
  assert.equal(typeof miniFormat.shanghaiDateText, "function");
  assert.equal(miniFormat.shanghaiDateText(lateUtcMs + 86400_000), "2026-12-05");
});

test("FINAL-05 (2.1): JSON.parse storage & payload boundaries reject arrays and malformed objects", () => {
  const store = new Map();
  const prevLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    // 1. offerHelpers.readSavedWholesaleDraft rejects JSON array & malformed nested arrays
    store.set(offerHelpers.makeDraftStorageKey("m-1"), "[1,2,3]");
    assert.equal(offerHelpers.readSavedWholesaleDraft("m-1"), null);

    store.set(
      offerHelpers.makeDraftStorageKey("m-1"),
      JSON.stringify({ title: "x", tiers: "not-an-array" }),
    );
    assert.equal(offerHelpers.readSavedWholesaleDraft("m-1"), null);

    // 2. shared.parseWaybillLabel rejects JSON array & non-string fields
    assert.equal(typeof merchantShared.parseWaybillLabel, "function");
    assert.equal(merchantShared.parseWaybillLabel("[1,2,3]"), null);
    const parsedLabel = merchantShared.parseWaybillLabel(
      JSON.stringify({ sandbox: true, carrierName: "顺丰", routingCode: 999 }),
    );
    assert.equal(parsedLabel?.sandbox, true);
    assert.equal(parsedLabel?.carrierName, "顺丰");
    assert.equal(parsedLabel?.routingCode, undefined);

    // 3. buyerAddressBook.readUserAddressBook rejects entries missing non-empty string id
    store.set(
      buyerAddressBook.addressStorageKeyOf("u-1"),
      JSON.stringify([
        { receiver: "无ID脏数据", phone: "13800138000", address: "杭州市" },
        { id: "", receiver: "空ID脏数据", phone: "13800138000", address: "杭州市" },
        {
          id: "addr_valid_1",
          receiver: "张采购",
          phone: "13800138000",
          address: "杭州市滨江区1号",
        },
      ]),
    );
    const addresses = buyerAddressBook.readUserAddressBook("u-1");
    assert.equal(addresses.length, 1);
    assert.equal(addresses[0].id, "addr_valid_1");
  } finally {
    if (prevLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevLocalStorage;
    }
  }

  // 4. txRecoveryStore.subscribeTxHandles safely narrows plain Event and malformed CustomEvent detail
  const listeners = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };
  try {
    let changes = 0;
    const unsub = txRecoveryStore.subscribeTxHandles("u-1", () => {
      changes += 1;
    });
    const handler = listeners.get("market-tx-handles-changed");
    assert.equal(typeof handler, "function");
    handler(new Event("market-tx-handles-changed"));
    assert.equal(changes, 1);
    handler(new CustomEvent("market-tx-handles-changed", { detail: { userId: "u-other" } }));
    assert.equal(changes, 1);
    handler(new CustomEvent("market-tx-handles-changed", { detail: { userId: "u-1" } }));
    assert.equal(changes, 2);
    unsub();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test("FINAL-05 (3.1 & 3.2): Mini-Program quoteBadge enrichment/validity, null guards, and RED_FLUSH_PENDING parity", async () => {
  const pastIso = "2020-01-01T00:00:00.000Z";
  const futureIso = "2099-01-01T00:00:00.000Z";

  // 1. orders/index.js loadHubBadges requests enrich: "true" and counts only canOrder quotes
  const allCalls = [];
  const ordersPage = harness.mockPage("orders", {
    all: async (view, extra) => {
      allCalls.push({ view, extra });
      if (view === "quotes") {
        return [
          { id: "q_valid", state: "ISSUED", expiresAt: futureIso, lotVersion: 1, _lot: { version: 1, expiresAt: futureIso } },
          { id: "q_expired", state: "ISSUED", expiresAt: pastIso, lotVersion: 1, _lot: { version: 1, expiresAt: futureIso } },
          { id: "q_lot_expired", state: "ACCEPTED", expiresAt: futureIso, lotVersion: 1, _lot: { version: 1, expiresAt: pastIso } },
          { id: "q_lot_revised", state: "ACCEPTED", expiresAt: futureIso, lotVersion: 1, _lot: { version: 2, expiresAt: futureIso } },
        ];
      }
      if (view === "aftersales") {
        return [{ id: "as_1", state: "APPLIED" }, { id: "as_2", state: "REFUNDED" }];
      }
      return [];
    },
  });
  await ordersPage.loadHubBadges();
  const quoteCall = allCalls.find((c) => c.view === "quotes");
  assert.deepEqual(JSON.parse(JSON.stringify(quoteCall?.extra ?? null)), {
    enrich: "true",
  });
  assert.equal(ordersPage.data.quoteBadge, 1);
  assert.equal(ordersPage.data.aftersalesBadge, 1);

  // 2. order/index.js receive & history guard missing shipment / null order.lines
  const orderPage = harness.mockPage("order", {
    command: async () => ({}),
  });
  orderPage.data.shipments = [];
  orderPage.data.order = null;
  await assert.doesNotReject(() =>
    orderPage.receive({ currentTarget: { dataset: { id: "missing_ship" } } }),
  );
  assert.doesNotThrow(() =>
    orderPage.history({ currentTarget: { dataset: { id: "missing_line" } } }),
  );

  // 3. utils/orderView.js buildSnapshotView guards null / empty / array JSON while surfacing SyntaxError on corrupt JSON
  const miniOrderView = admin("../mini-program/utils/orderView.js");
  assert.doesNotThrow(() => miniOrderView.buildSnapshotView(null));
  assert.doesNotThrow(() => miniOrderView.buildSnapshotView({ title: "空快照" }));
  assert.deepEqual(
    miniOrderView.buildSnapshotView({ disclosureSnapshot: "[1,2,3]" }).fields,
    [],
  );
  orderPage.data.order = {
    lines: [{ lineId: "corrupt_line", disclosureSnapshot: "{corrupt-json" }],
  };
  orderPage.history({ currentTarget: { dataset: { id: "corrupt_line" } } });
  assert.equal(orderPage.data.error, "商品快照暂时无法展开，请稍后重试");

  // 4. utils/api.js all() guards malformed page without items array
  const m = harness.mockApi();
  m.responses.push((r) => r.success({ statusCode: 200, data: { data: {} } }));
  const emptyList = await m.api.all("orders");
  assert.deepEqual(Array.from(emptyList), []);

  // 5. utils/format.js money() & RED_FLUSH_PENDING + utils/invoice.js invoiceStateClass + full jsconfig checkJs coverage
  const miniFormat = admin("../mini-program/utils/format.js");
  const miniInvoice = admin("../mini-program/utils/invoice.js");
  assert.equal(miniFormat.money("not-a-number"), "0.00");
  assert.equal(miniFormat.money(-0.001), "0.00");
  assert.equal(miniFormat.money(12345), "123.45");
  assert.equal(miniFormat.label("invoiceState", "RED_FLUSH_PENDING"), "待红冲");
  assert.equal(miniInvoice.invoiceStateClass("RED_FLUSH_PENDING"), "tag-red");

  const jsconfigPath = fileURLToPath(
    new URL("../../clients/mini-program/jsconfig.json", import.meta.url),
  );
  const jsconfig = JSON.parse(fs.readFileSync(jsconfigPath, "utf8"));
  for (const requiredPattern of [
    "app.js",
    "utils/**/*.js",
    "components/**/*.js",
    "pages/**/*.js",
  ]) {
    assert.ok(
      jsconfig.include.includes(requiredPattern),
      `mini-program jsconfig.json must include ${requiredPattern}`,
    );
  }
});

import "./fe-order-drawer.test.mjs";
import "./fe-quote-editor.test.mjs";
