import assert from "node:assert/strict";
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
    status: "IDLE", errorMsg: "",
  });
  const next = helpers.makeBatchRow("SKU", 10, ["size", "color"], {
    specValues: { size: "L", old: "discard" }, overrideBasePriceYuan: "2.50", stock: "0", supplierSkuCode: "S",
  });
  assert.notEqual(next.idempotencyKey, row.idempotencyKey);
  assert.notEqual(next.rowId, row.rowId);
  assert.deepEqual(next, {
    ...row, rowId: next.rowId, idempotencyKey: next.idempotencyKey, skuCode: "SKU-11",
    specValues: { size: "L", color: "" }, overrideBasePriceYuan: "2.50", stock: "0", supplierSkuCode: "S",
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
