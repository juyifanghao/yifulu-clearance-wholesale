import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../../clients/admin-web/src/pages/merchant/offers/offerHelpers.ts", import.meta.url);
const { module: helpers } = await runnerImport(fileURLToPath(source), { configFile: false });

test("specs preserve order, free text and colons within values", () => {
  for (const empty of [undefined, "", " · "]) {
    assert.deepEqual(helpers.parseSpecsText(empty), [{ key: "", value: "" }]);
  }
  assert.deepEqual(helpers.parseSpecsText(" 颜色 ： 红：白 · · 加大 "), [
    { key: "颜色", value: "红：白" }, { key: "规格", value: "加大" },
  ]);
});

test("discount tags show valid tier savings to one decimal place", () => {
  for (const [base, tier] of [[NaN, 1], [0, 1], [100, Infinity], [100, 0], [100, 101], [1000, 995]]) {
    assert.equal(helpers.formatDiscountTag(base, tier), "");
  }
  assert.equal(helpers.formatDiscountTag(100, 80), "8折");
  assert.equal(helpers.formatDiscountTag(100, 85), "8.5折");
});

test("mixed policy summary uses cents, quantity units and the SKU minimum flag", () => {
  assert.equal(helpers.formatMixedPolicySummary({
    thresholdType: "AMOUNT", minimum: 12345, waiveSkuMinimum: true,
  }), "满 ¥123.45 · 免单款起批量");
  for (const [quantityUnit, expected] of [["箱", "箱"], ["", "件"]]) {
    assert.equal(helpers.formatMixedPolicySummary({
      thresholdType: "QUANTITY", minimum: 12, quantityUnit, waiveSkuMinimum: false,
    }), `满 12 ${expected} · 保留单款起批量`);
  }
});

test("product tone respects listing status precedence over abnormal quotes", () => {
  for (const [status, quoteStatus, tone] of [
    ["PUBLISHED", "ABNORMAL", "green"], ["PENDING_REVIEW", "ABNORMAL", "orange"],
    ["SUSPENDED", undefined, "red"], ["REJECTED", undefined, "red"],
    ["DRAFT", "ABNORMAL", "red"], ["DRAFT", undefined, "gray"],
  ]) {
    assert.equal(helpers.productTone({ status, quoteStatus }), tone);
  }
});

test("batch rows have independent keys, sequenced codes and editable defaults", () => {
  const row = helpers.makeBatchRow("SKU", 0, ["size", "color"]);
  assert.ok(row.idempotencyKey);
  assert.match(row.rowId, /^row_/);
  assert.deepEqual(row, {
    rowId: row.rowId, idempotencyKey: row.idempotencyKey, specValues: { size: "", color: "" },
    skuCode: "SKU-01", overrideBasePriceYuan: "", stock: "200", supplierSkuCode: "",
    overrideSupplierCostYuan: "", status: "IDLE", errorMsg: "",
  });
  const next = helpers.makeBatchRow("SKU", 10, ["size", "color"], {
    specValues: { size: "L", old: "discard" }, overrideBasePriceYuan: "2.50", stock: "0",
    supplierSkuCode: "S", overrideSupplierCostYuan: "12.80",
  });
  assert.notEqual(next.idempotencyKey, row.idempotencyKey);
  assert.notEqual(next.rowId, row.rowId);
  assert.deepEqual(next, {
    ...row, rowId: next.rowId, idempotencyKey: next.idempotencyKey, skuCode: "SKU-11",
    specValues: { size: "L", color: "" }, overrideBasePriceYuan: "2.50", stock: "0",
    supplierSkuCode: "S", overrideSupplierCostYuan: "12.80",
  });
});

function useStorage(t, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
}

test("draft storage isolates merchants, clears one draft and tolerates invalid data", (t) => {
  const items = new Map();
  useStorage(t, {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  });
  const draft = { title: "样品", publishMode: "BATCH" };
  const key = helpers.makeDraftStorageKey("a");
  assert.equal(key, "yifulu.draft.wholesale.a");
  helpers.writeSavedWholesaleDraft("", draft);
  assert.equal(items.size, 0);
  helpers.writeSavedWholesaleDraft("a", draft);
  helpers.writeSavedWholesaleDraft("b", { title: "其他" });
  assert.equal(items.get(key), JSON.stringify(draft));
  assert.deepEqual(helpers.readSavedWholesaleDraft("a"), draft);
  helpers.clearSavedWholesaleDraft("a");
  assert.equal(helpers.readSavedWholesaleDraft("a"), null);
  assert.deepEqual(helpers.readSavedWholesaleDraft("b"), { title: "其他" });
  for (const invalid of ["{", "null", "42"]) {
    items.set(key, invalid);
    assert.equal(helpers.readSavedWholesaleDraft("a"), null);
  }
});

for (const failure of ["missing", "throwing"]) {
  test(`draft operations tolerate ${failure} storage`, (t) => {
    const fail = () => { throw new Error("Storage unavailable"); };
    useStorage(t, failure === "missing" ? undefined : { getItem: fail, setItem: fail, removeItem: fail });
    assert.equal(helpers.readSavedWholesaleDraft("a"), null);
    helpers.writeSavedWholesaleDraft("a", { title: "样品" });
    helpers.clearSavedWholesaleDraft("a");
  });
}

test("Issue #155: wholesale status KPI/tab counts form a strict mutually exclusive partition (published + suspended + pending + abnormal === all)", () => {
  // Exact T13-UI-02 reproduction: 11 items (7 published, 3 pending, 1 rejected)
  const initial = [
    ...Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, status: "PUBLISHED", quoteStatus: "NORMAL" })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `w${i}`, status: "PENDING_REVIEW", quoteStatus: "PENDING" })),
    { id: "r0", status: "REJECTED", quoteStatus: "ABNORMAL" },
  ];
  const c0 = helpers.computeOfferStatusCounts(initial);
  assert.deepEqual(c0, { all: 11, published: 7, suspended: 0, pending: 3, abnormal: 1 });
  assert.equal(c0.published + c0.suspended + c0.pending + c0.abnormal, c0.all);

  // Suspend 2 published items (even if a legacy/stale payload still carried quoteStatus: "ABNORMAL")
  const afterSuspend = initial.map((item, idx) =>
    idx < 2 ? { ...item, status: "SUSPENDED", quoteStatus: "ABNORMAL" } : item,
  );
  const c1 = helpers.computeOfferStatusCounts(afterSuspend);
  assert.deepEqual(c1, { all: 11, published: 5, suspended: 2, pending: 3, abnormal: 1 });
  assert.equal(c1.published + c1.suspended + c1.pending + c1.abnormal, c1.all);

  // Tab filtering must be pairwise disjoint and match bucket counts exactly
  for (const [tab, expected] of [
    ["all", 11],
    ["published", 5],
    ["suspended", 2],
    ["pending", 3],
    ["abnormal", 1],
  ]) {
    const matched = afterSuspend.filter((item) => helpers.matchesOfferStatusTab(item, tab));
    assert.equal(matched.length, expected, `tab=${tab}`);
  }
  const suspendedItems = afterSuspend.filter((item) => helpers.matchesOfferStatusTab(item, "suspended"));
  const abnormalItems = afterSuspend.filter((item) => helpers.matchesOfferStatusTab(item, "abnormal"));
  assert.equal(
    suspendedItems.some((item) => abnormalItems.includes(item)),
    false,
    "SUSPENDED items must never overlap with abnormal/needs-edit tab",
  );

  // Resubmit the 2 suspended items -> pending increases by 2, suspended returns to 0, abnormal stays 1
  const afterResubmit = afterSuspend.map((item) =>
    item.status === "SUSPENDED" ? { ...item, status: "PENDING_REVIEW", quoteStatus: "PENDING" } : item,
  );
  const c2 = helpers.computeOfferStatusCounts(afterResubmit);
  assert.deepEqual(c2, { all: 11, published: 5, suspended: 0, pending: 5, abnormal: 1 });
  assert.equal(c2.published + c2.suspended + c2.pending + c2.abnormal, c2.all);

  // Quote status derivation never labels SUSPENDED as ABNORMAL
  assert.equal(helpers.deriveOfferQuoteStatus("PUBLISHED"), "NORMAL");
  assert.equal(helpers.deriveOfferQuoteStatus("SUSPENDED"), "NORMAL");
  assert.equal(helpers.deriveOfferQuoteStatus("PENDING_REVIEW"), "PENDING");
  assert.equal(helpers.deriveOfferQuoteStatus("REJECTED"), "ABNORMAL");
});

test("Issue #155: resolveOfferDisplayReason hides generic self-suspend notes while keeping platform suspension and rejection reasons", () => {
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "SUSPENDED", reason: "工作台下架" }),
    "",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "SUSPENDED", reason: "商家自主下架" }),
    "",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "SUSPENDED", reason: "资质附件待补充" }),
    "资质附件待补充",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "REJECTED", reason: "阶梯报价填写有误" }),
    "阶梯报价填写有误",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "PUBLISHED", reason: "L过审" }),
    "L过审",
  );

  // Source wiring guard: merchantApi.ts, api.ts, and OffersPage.tsx must not map SUSPENDED -> ABNORMAL
  for (const rel of [
    "../../clients/admin-web/src/pages/merchant/merchantApi.ts",
    "../../clients/admin-web/src/pages/merchant/api/merchantWholesaleApi.ts",
    "../../clients/admin-web/src/services/api.ts",
    "../../clients/admin-web/src/services/apiMappers.ts",
    "../../clients/admin-web/src/services/apiProductMapper.ts",
    "../../clients/admin-web/src/services/platformCommands.ts",
    "../../clients/admin-web/src/pages/merchant/OffersPage.tsx",
  ]) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(
      src,
      /===\s*"SUSPENDED"\s*\|\|\s*[^?\n]*===\s*"REJECTED"\s*\?\s*"ABNORMAL"/,
      `${rel} must not collapse SUSPENDED into ABNORMAL quoteStatus`,
    );
  }
});
