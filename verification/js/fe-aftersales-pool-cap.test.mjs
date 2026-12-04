import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const mini = createRequire(new URL("../../clients/mini-program/config.js", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

async function loadWebModule(relPath) {
  const source = new URL(`../../clients/admin-web/src/${relPath}`, import.meta.url);
  const { module } = await runnerImport(fileURLToPath(source), { configFile: false });
  return module;
}

const LINE_ID = "l1";
const SHP_1 = "shp_delivered_4";
const SHP_2 = "shp_transit_3";
const SHP_3 = "shp_transit_2";

// Authoritative server pool snapshots matching Issue #135 10-unit split-fulfillment order:
// 10 ordered -> Shipment 1 delivered/received 4, Shipment 2 in-transit 3, 3 unshipped.
const POOLS_AFTER_W1 = {
  orderId: "ord_issue_135",
  lines: {
    [LINE_ID]: {
      wholeRemaining: 8,
      received: 4,
      postReceiptAvailable: 2,
      postReceiptOccupied: 2,
      unshippedAvailable: 3,
      inTransitByShipment: { [SHP_2]: 3 },
      preReceiptAutoAvailable: 6,
      requiresPoolSelection: true,
      requiresShipmentSelection: false,
      preReceiptHistoricalBlocked: false,
      blockedCode: "",
    },
  },
};

const POOLS_AFTER_W1_W2_W3 = {
  orderId: "ord_issue_135",
  lines: {
    [LINE_ID]: {
      wholeRemaining: 5,
      received: 4,
      postReceiptAvailable: 1,
      postReceiptOccupied: 3,
      unshippedAvailable: 3,
      inTransitByShipment: { [SHP_2]: 1 },
      preReceiptAutoAvailable: 4,
      requiresPoolSelection: true,
      requiresShipmentSelection: false,
      preReceiptHistoricalBlocked: false,
      blockedCode: "",
    },
  },
};

const SHIPMENTS_ISSUE_135 = [
  {
    id: SHP_1,
    orderId: "ord_issue_135",
    method: "SHIP",
    carrier: "顺丰速运",
    trackingNo: "SF1001",
    quantities: { [LINE_ID]: 4 },
    received: { [LINE_ID]: 4 },
    inTransitRefunded: {},
  },
  {
    id: SHP_2,
    orderId: "ord_issue_135",
    method: "SHIP",
    carrier: "圆通速递",
    trackingNo: "YT2002",
    quantities: { [LINE_ID]: 3 },
    received: {},
    inTransitRefunded: {},
  },
];

test("Issue #135: Web and Mini-Program resolve exact per-pool caps through W1 -> W2 -> W3 -> 4th modal open", async () => {
  const webPool = await loadWebModule("domain/afterSalesPoolCap.ts");
  const mpPool = mini("./utils/afterSalesPoolCap");

  for (const [label, api] of [
    ["web", webPool],
    ["mini-program", mpPool],
  ]) {
    // Step 3 (after W1=2 RETURN_REFUND): selecting in-transit Shipment 2 (3 units) caps at 3, NOT whole-order 8!
    const step3Ship2 = api.resolveAfterSalesLineCap(
      POOLS_AFTER_W1.lines[LINE_ID],
      "REFUND_ONLY",
      SHP_2,
      3,
    );
    assert.equal(step3Ship2.maxQty, 3, `${label}: Shipment 2 cap must be 3, not whole-order 8`);
    assert.ok(step3Ship2.caption.includes("最多可退 3"), `${label}: ${step3Ship2.caption}`);

    const step3Post = api.resolveAfterSalesLineCap(
      POOLS_AFTER_W1.lines[LINE_ID],
      "REFUND_ONLY",
      "POST_RECEIPT",
    );
    assert.equal(step3Post.maxQty, 2, `${label}: POST_RECEIPT after W1=2 must be 2`);
    assert.ok(step3Post.caption.includes("已签收 4"), `${label}: ${step3Post.caption}`);
    assert.ok(step3Post.caption.includes("2"), `${label}: ${step3Post.caption}`);

    const step3Pre = api.resolveAfterSalesLineCap(
      POOLS_AFTER_W1.lines[LINE_ID],
      "REFUND_ONLY",
      "PRE_RECEIPT",
    );
    assert.equal(step3Pre.maxQty, 6, `${label}: PRE_RECEIPT with single in-transit parcel must be 3+3=6`);

    // Step 5 (after W1=2 RETURN_REFUND, W2=2 on SHP_2, W3=1 POST_RECEIPT):
    // RETURN_REFUND must cap at 1 (4 received - 3 occupied), NOT 4!
    const step5Return = api.resolveAfterSalesLineCap(
      POOLS_AFTER_W1_W2_W3.lines[LINE_ID],
      "RETURN_REFUND",
      "",
    );
    assert.equal(step5Return.maxQty, 1, `${label}: RETURN_REFUND after W1=2 + W3=1 must be 1, not 4`);
    assert.equal(step5Return.postReceiptOccupied, 3, `${label}: occupied post-receipt count`);
    assert.ok(step5Return.caption.includes("已签收 4"), `${label}: ${step5Return.caption}`);
    assert.ok(step5Return.caption.includes("3"), `${label}: ${step5Return.caption}`);
    assert.ok(step5Return.caption.includes("最多可退 1"), `${label}: ${step5Return.caption}`);

    // Shipment 2 now has 3 physical - 2 active W2 = 1 remaining
    const step5Ship2 = api.resolveAfterSalesLineCap(
      POOLS_AFTER_W1_W2_W3.lines[LINE_ID],
      "REFUND_ONLY",
      SHP_2,
      3,
    );
    assert.equal(step5Ship2.maxQty, 1, `${label}: SHP_2 remaining after W2=2 must be 1`);
    assert.equal(step5Ship2.shipmentOccupied, 2, `${label}: SHP_2 occupied count`);
    assert.ok(step5Ship2.caption.includes("最多可退 1"), `${label}: ${step5Ship2.caption}`);

    // Auto target when both pre and post exist flags needsPoolSelection
    const step5Auto = api.resolveAfterSalesLineCap(
      POOLS_AFTER_W1_W2_W3.lines[LINE_ID],
      "REFUND_ONLY",
      "",
    );
    assert.equal(step5Auto.needsPoolSelection, true, `${label}: ambiguous auto target must flag pool selection`);
    assert.equal(step5Auto.maxQty, 5, `${label}: whole remaining while unselected`);

    // Selectable parcels include SHP_2 with remaining 1, exclude fully received SHP_1
    const selectable = api.listSelectableInTransitShipments(
      "ord_issue_135",
      SHIPMENTS_ISSUE_135,
      POOLS_AFTER_W1_W2_W3,
    );
    assert.deepEqual(
      selectable.map((item) => ({ id: item.shipment.id, remainingQty: item.remainingQty })),
      [{ id: SHP_2, remainingQty: 1 }],
      `${label}: only SHP_2 with remaining 1 should be selectable`,
    );
  }
});

test("Issue #135: switching afType/refundTarget clamps quantities, handles multi-parcel/pickup/terminal/blocked edge cases", async () => {
  const webPool = await loadWebModule("domain/afterSalesPoolCap.ts");
  const mpPool = mini("./utils/afterSalesPoolCap");

  for (const [label, api] of [
    ["web", webPool],
    ["mini-program", mpPool],
  ]) {
    // Switching from whole-order 8 to Shipment 2 (cap 3) clamps 8 -> 3
    const clampedToShip2 = api.clampAfterSalesQuantities(
      [LINE_ID],
      { [LINE_ID]: "8" },
      { [LINE_ID]: 3 },
    );
    assert.deepEqual(clampedToShip2, { [LINE_ID]: "3" }, `${label}: clamp 8 -> 3`);

    // Switching from 0-cap target back to 1-cap target restores 1; multi-line preserves intentionally zeroed line
    const restoredSingle = api.clampAfterSalesQuantities(
      [LINE_ID],
      { [LINE_ID]: "0" },
      { [LINE_ID]: 1 },
    );
    assert.deepEqual(restoredSingle, { [LINE_ID]: "1" }, `${label}: restore single line from 0 -> 1`);

    const multiPreserved = api.clampAfterSalesQuantities(
      ["a", "b"],
      { a: "4", b: "0" },
      { a: 2, b: 5 },
    );
    assert.deepEqual(multiPreserved, { a: "2", b: "0" }, `${label}: preserve zeroed sibling line`);

    // Multi-parcel (2+ in-transit shipments): PRE_RECEIPT caps at unshippedAvailable only
    const multiParcelPool = {
      wholeRemaining: 7,
      received: 0,
      postReceiptAvailable: 0,
      postReceiptOccupied: 0,
      unshippedAvailable: 2,
      inTransitByShipment: { [SHP_2]: 3, [SHP_3]: 2 },
      preReceiptAutoAvailable: 2,
      requiresPoolSelection: false,
      requiresShipmentSelection: true,
      preReceiptHistoricalBlocked: false,
      blockedCode: "",
    };
    const preMulti = api.resolveAfterSalesLineCap(multiParcelPool, "REFUND_ONLY", "PRE_RECEIPT");
    assert.equal(preMulti.maxQty, 2, `${label}: 2+ parcels PRE_RECEIPT caps at unshipped=2`);
    assert.equal(preMulti.needsShipmentSelection, true, `${label}: flags shipment selection`);
    assert.equal(api.resolveAfterSalesLineCap(multiParcelPool, "REFUND_ONLY", SHP_2, 3).maxQty, 3);
    assert.equal(api.resolveAfterSalesLineCap(multiParcelPool, "REFUND_ONLY", SHP_3, 2).maxQty, 2);

    // Closed/withdrawn release: postReceiptOccupied=0 restores RETURN_REFUND cap to full received=4
    const afterWithdraw = {
      wholeRemaining: 10,
      received: 4,
      postReceiptAvailable: 4,
      postReceiptOccupied: 0,
      unshippedAvailable: 6,
      inTransitByShipment: {},
      preReceiptAutoAvailable: 6,
      requiresPoolSelection: true,
      requiresShipmentSelection: false,
      preReceiptHistoricalBlocked: false,
      blockedCode: "",
    };
    const retAfterWithdraw = api.resolveAfterSalesLineCap(afterWithdraw, "RETURN_REFUND", "");
    assert.equal(retAfterWithdraw.maxQty, 4, `${label}: withdrawn case must not occupy capacity`);
    assert.equal(retAfterWithdraw.caption, "已签收 4 · 最多可退 4", `${label}: clean caption when unoccupied`);

    // Unshipped / PICKUP order: inTransitByShipment empty, auto resolves directly to preReceiptAutoAvailable
    const pickupPool = {
      wholeRemaining: 4,
      received: 0,
      postReceiptAvailable: 0,
      postReceiptOccupied: 0,
      unshippedAvailable: 4,
      inTransitByShipment: {},
      preReceiptAutoAvailable: 4,
      requiresPoolSelection: false,
      requiresShipmentSelection: false,
      preReceiptHistoricalBlocked: false,
      blockedCode: "",
    };
    const pickupAuto = api.resolveAfterSalesLineCap(pickupPool, "REFUND_ONLY", "");
    assert.equal(pickupAuto.maxQty, 4, `${label}: pickup auto cap`);
    assert.equal(pickupAuto.needsPoolSelection, false);
    assert.equal(api.resolveAfterSalesLineCap(pickupPool, "RETURN_REFUND", "").maxQty, 0);

    // Hard-blocked line (non-divisible in progress) fails closed to 0
    const blockedPool = {
      ...POOLS_AFTER_W1_W2_W3.lines[LINE_ID],
      postReceiptAvailable: 0,
      unshippedAvailable: 0,
      inTransitByShipment: {},
      preReceiptAutoAvailable: 0,
      requiresPoolSelection: false,
      blockedCode: "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS",
    };
    const blockedRes = api.resolveAfterSalesLineCap(blockedPool, "RETURN_REFUND", "");
    assert.equal(blockedRes.maxQty, 0, `${label}: blocked line must cap at 0`);
    assert.equal(blockedRes.blockedCode, "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS");

    // Historical shipment review blocks PRE_RECEIPT only, leaves POST_RECEIPT / RETURN_REFUND usable
    const histBlockedPre = {
      ...POOLS_AFTER_W1_W2_W3.lines[LINE_ID],
      unshippedAvailable: 0,
      inTransitByShipment: {},
      preReceiptAutoAvailable: 0,
      preReceiptHistoricalBlocked: true,
    };
    assert.equal(api.resolveAfterSalesLineCap(histBlockedPre, "REFUND_ONLY", "PRE_RECEIPT").maxQty, 0);
    assert.equal(
      api.resolveAfterSalesLineCap(histBlockedPre, "REFUND_ONLY", "PRE_RECEIPT").blockedCode,
      "HISTORICAL_SHIPMENT_REVIEW_REQUIRED",
    );
    assert.equal(api.resolveAfterSalesLineCap(histBlockedPre, "RETURN_REFUND", "").maxQty, 1);
  }
});

test("Issue #135: RETURN_QUANTITY_EXCEEDS_RECEIPT message explicitly mentions deducting applied/refunded quantities on Web and Mini-Program", async () => {
  const errorCatalog = await loadWebModule("domain/errorCatalog.ts");
  const mpErrors = mini("./utils/errors");

  const webMsg = errorCatalog.resolveHttpErrorMessage({
    code: "RETURN_QUANTITY_EXCEEDS_RECEIPT",
    status: 422,
    rawMessage: "RETURN_QUANTITY_EXCEEDS_RECEIPT",
    surface: "buyer",
  });
  assert.ok(webMsg.includes("剩余可退"), `web message must clarify remaining refundable receipt cap: ${webMsg}`);
  assert.ok(
    webMsg.includes("进行中售后") || webMsg.includes("已申请") || webMsg.includes("已退"),
    `web message must mention deducting active/refunded quantities: ${webMsg}`,
  );

  const mpMsg = mpErrors.message("RETURN_QUANTITY_EXCEEDS_RECEIPT", 422);
  assert.ok(mpMsg.includes("剩余可退"), `mini-program message must clarify remaining refundable receipt cap: ${mpMsg}`);
  assert.ok(
    mpMsg.includes("进行中售后") || mpMsg.includes("已申请") || mpMsg.includes("已退"),
    `mini-program message must mention deducting active/refunded quantities: ${mpMsg}`,
  );
});

test("Issue #135: Mini-Program aftersales page loads authoritative pools, narrows cap on target/type switch, and blocks ambiguous or over-cap submit", async () => {
  const vm = await import("node:vm");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const pagePath = fileURLToPath(new URL("../../clients/mini-program/pages/aftersales/index.js", import.meta.url));
  const pageRequire = createRequire(pagePath);
  const commands = [];
  const mockApi = {
    requireLogin: () => true,
    session: () => ({ token: "tok" }),
    request: async (url) => {
      if (url === "/api/resources/orders/ord_issue_135") {
        return {
          id: "ord_issue_135",
          paymentState: "PAID",
          delivery: { method: "SHIP" },
          freightCents: 1000,
          shipped: { [LINE_ID]: 7 },
          received: { [LINE_ID]: 4 },
          refundBudget: { heldQty: { [LINE_ID]: 5 }, paidQty: {} },
          lines: [{ lineId: LINE_ID, title: "60L周转箱", quantity: 10 }],
        };
      }
      if (url === "/api/orders/ord_issue_135/aftersales-pools") {
        return POOLS_AFTER_W1_W2_W3;
      }
      throw new Error(`Unexpected request: ${url}`);
    },
    all: async (kind) => (kind === "shipments" ? SHIPMENTS_ISSUE_135 : []),
    command: async (name, payload) => {
      commands.push({ name, payload });
      return { id: "as_new" };
    },
  };
  let pageDef = null;
  const uiMod = pageRequire("../../utils/ui");
  const customRequire = (spec) => {
    if (spec === "../../utils/ui") return { ...uiMod, api: mockApi };
    return pageRequire(spec);
  };
  const sandbox = {
    require: customRequire,
    module: { exports: {} },
    exports: {},
    Page: (def) => { pageDef = def; },
    wx: { showToast: () => {} },
    console,
    Promise,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Math,
    encodeURIComponent,
  };
  vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), sandbox, { filename: pagePath });
  const page = Object.assign({}, pageDef, {
    data: JSON.parse(JSON.stringify(pageDef.data)),
    setData(patch) { Object.assign(this.data, patch); },
  });
  page.onLoad({ orderId: "ord_issue_135" });
  await page.load();

  // After W1+W2+W3: auto target flags ambiguous pool -> submit rejected cleanly before command!
  page.setData({ reason: "测试", evidenceIds: ["evi_1"] });
  await page.submit();
  assert.equal(commands.length, 0);
  assert.ok(page.data.error.includes("已签收还是未签收"), page.data.error);

  // Switch to Shipment 2 target -> cap narrows to 1 (not 5!) and clamps quantity to 1
  const shp2Idx = page.data.refundTargets.findIndex((t) => t.value === SHP_2);
  assert.ok(shp2Idx > 0, "SHP_2 must appear in refundTargets");
  page.pickRefundTarget({ detail: { value: shp2Idx } });
  assert.equal(page.data.rows[0].currentMax, 1);
  assert.equal(page.data.rows[0].quantity, 1);

  // Switch to RETURN_REFUND -> cap narrows to 1 (not 4!) and caption shows occupied=3
  page.pickType({ currentTarget: { dataset: { type: "RETURN_REFUND" } } });
  assert.equal(page.data.rows[0].currentMax, 1);
  assert.equal(page.data.rows[0].quantity, 1);
  assert.ok(page.data.rows[0].capText.includes("已签收 4"), page.data.rows[0].capText);
  assert.ok(page.data.rows[0].capText.includes("最多可退 1"), page.data.rows[0].capText);
});

import "./fe-aftersales-open-modal.test.mjs";
