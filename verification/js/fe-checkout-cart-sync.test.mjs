import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const webSource = new URL(
  "../../clients/admin-web/src/domain/checkoutCartSync.ts",
  import.meta.url,
);
const { module: web } = await runnerImport(fileURLToPath(webSource), {
  configFile: false,
});
const mini = admin("../mini-program/utils/checkoutCartSync.js");

const titles = {
  lst_a: "测试批发品A",
  lst_b: "同店批发品B",
  lst_other: "异店商品",
};

function runBoth(prevSelections, cartItems) {
  const w = web.reconcileCheckoutSelectionsWithCart(
    prevSelections,
    cartItems,
    (id) => titles[id],
  );
  const m = mini.reconcileCheckoutSelectionsWithCart(
    prevSelections,
    cartItems,
    titles,
  );
  assert.deepEqual(m, w, "Web and Mini-Program cart sync reconciliation must match exactly");
  return w;
}

test("reconciles quantity reduction 10 -> 5 while ignoring unrelated other-shop items", () => {
  const result = runBoth(
    [{ listingId: "lst_a", quantity: 10, quotationId: "" }],
    [
      { listingId: "lst_a", merchantId: "m1", quantity: 5, selected: true },
      { listingId: "lst_other", merchantId: "m2", quantity: 6, selected: false },
    ],
  );
  assert.equal(result.empty, false);
  assert.equal(result.changed, true);
  assert.deepEqual(result.nextSelections, [
    { listingId: "lst_a", quantity: 5, quotationId: "" },
  ]);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].kind, "REDUCED");
  assert.equal(
    web.formatCartCheckoutDiffEntry(result.changes[0]),
    "测试批发品A（10 → 5）",
  );
  assert.equal(
    mini.formatCartCheckoutDiffEntry(result.changes[0]),
    "测试批发品A（10 → 5）",
  );
  assert.match(result.summaryText, /购物车已变更/);
});

test("reconciles single-item removal to empty and signals return to cart", () => {
  const result = runBoth(
    [{ listingId: "lst_a", quantity: 10, quotationId: "" }],
    [{ listingId: "lst_other", merchantId: "m2", quantity: 6, selected: false }],
  );
  assert.equal(result.empty, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.nextSelections, []);
  assert.equal(result.changes[0].kind, "REMOVED");
  assert.match(result.summaryText, /购物车已变更.*移除.*返回进货单/);
});

test("reconciles single-item unselection to empty and signals return to cart", () => {
  const result = runBoth(
    [{ listingId: "lst_a", quantity: 10, quotationId: "" }],
    [
      { listingId: "lst_a", merchantId: "m1", quantity: 10, selected: false },
      { listingId: "lst_other", merchantId: "m2", quantity: 6, selected: false },
    ],
  );
  assert.equal(result.empty, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.nextSelections, []);
  assert.equal(result.changes[0].kind, "UNSELECTED");
  assert.match(result.summaryText, /购物车已变更.*取消勾选.*返回进货单/);
});

test("excludes removed or unselected line in multi-line checkout while keeping remaining selected lines", () => {
  const result = runBoth(
    [
      { listingId: "lst_a", quantity: 10, quotationId: "" },
      { listingId: "lst_b", quantity: 6, quotationId: "" },
    ],
    [
      { listingId: "lst_a", merchantId: "m1", quantity: 10, selected: false },
      { listingId: "lst_b", merchantId: "m1", quantity: 6, selected: true },
    ],
  );
  assert.equal(result.empty, false);
  assert.equal(result.changed, true);
  assert.deepEqual(result.nextSelections, [
    { listingId: "lst_b", quantity: 6, quotationId: "" },
  ]);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].kind, "UNSELECTED");
  assert.equal(
    web.formatCartCheckoutDiffEntry(result.changes[0]),
    "测试批发品A（已取消勾选）",
  );
});

test("handles concurrent increase without dropping selection when another line triggers sync", () => {
  const result = runBoth(
    [
      { listingId: "lst_a", quantity: 10, quotationId: "" },
      { listingId: "lst_b", quantity: 5, quotationId: "" },
    ],
    [
      { listingId: "lst_a", merchantId: "m1", quantity: 5, selected: true },
      { listingId: "lst_b", merchantId: "m1", quantity: 15, selected: true },
    ],
  );
  assert.equal(result.empty, false);
  assert.deepEqual(result.nextSelections, [
    { listingId: "lst_a", quantity: 5, quotationId: "" },
    { listingId: "lst_b", quantity: 15, quotationId: "" },
  ]);
  assert.deepEqual(
    result.changes.map((c) => `${c.listingId}:${c.kind}`),
    ["lst_a:REDUCED", "lst_b:INCREASED"],
  );
});

import "./fe-checkout-cashier.test.mjs";
import "./fe-checkout-confirm.test.mjs";
