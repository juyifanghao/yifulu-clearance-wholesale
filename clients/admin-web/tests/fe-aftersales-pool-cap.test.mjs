import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const webSource = new URL("../src/domain/afterSalesPoolCap.ts", import.meta.url);
const { module: web } = await runnerImport(fileURLToPath(webSource), {
  configFile: false,
});
const mini = admin("../mini-program/utils/afterSalesPoolCap.js");

test("shipmentPhysicalInTransitQty matches between Web and Mini-Program", () => {
  const shipment = {
    id: "shp_1",
    orderId: "ord_1",
    method: "SHIP",
    quantities: { line_1: 10, line_2: 4 },
    received: { line_1: 3 },
    inTransitRefunded: { line_1: 2, line_2: 9 },
  };
  for (const [s, lineId] of [
    [null, "line_1"],
    [shipment, "line_1"],
    [shipment, "line_2"],
    [shipment, "missing"],
  ]) {
    assert.equal(
      mini.shipmentPhysicalInTransitQty(s, lineId),
      web.shipmentPhysicalInTransitQty(s, lineId),
      `Mismatch for lineId=${lineId}`,
    );
  }
});

test("resolveAfterSalesLineCap matches across blocked, pools, shipment selection, and auto modes", () => {
  const cases = [
    [null, "REFUND_ONLY", "", null],
    [
      {
        wholeRemaining: 5,
        received: 3,
        postReceiptAvailable: 2,
        postReceiptOccupied: 1,
        unshippedAvailable: 2,
        inTransitByShipment: { shp_1: 1 },
        preReceiptAutoAvailable: 2,
        requiresPoolSelection: true,
        requiresShipmentSelection: true,
        blockedCode: "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS",
      },
      "REFUND_ONLY",
      "",
      4,
    ],
    [
      {
        wholeRemaining: 5,
        received: 3,
        postReceiptAvailable: 2,
        postReceiptOccupied: 1,
        unshippedAvailable: 0,
        inTransitByShipment: {},
        preReceiptAutoAvailable: 0,
        requiresPoolSelection: false,
        requiresShipmentSelection: false,
        blockedCode: "HISTORICAL_REFUND_ATTRIBUTION_PENDING",
      },
      "REFUND_ONLY",
      "",
      null,
    ],
    [
      {
        wholeRemaining: 6,
        received: 4,
        postReceiptAvailable: 3,
        postReceiptOccupied: 1,
        unshippedAvailable: 2,
        inTransitByShipment: { shp_1: 1, shp_2: 1 },
        preReceiptAutoAvailable: 2,
        requiresPoolSelection: true,
        requiresShipmentSelection: true,
        blockedCode: "",
      },
      "RETURN_REFUND",
      "",
      null,
    ],
    [
      {
        wholeRemaining: 6,
        received: 4,
        postReceiptAvailable: 3,
        postReceiptOccupied: 1,
        unshippedAvailable: 2,
        inTransitByShipment: { shp_1: 1, shp_2: 1 },
        preReceiptAutoAvailable: 2,
        requiresPoolSelection: false,
        requiresShipmentSelection: true,
        blockedCode: "",
      },
      "REFUND_ONLY",
      "PRE_RECEIPT",
      null,
    ],
    [
      {
        wholeRemaining: 6,
        received: 0,
        postReceiptAvailable: 0,
        postReceiptOccupied: 0,
        unshippedAvailable: 0,
        inTransitByShipment: { shp_1: 2 },
        preReceiptAutoAvailable: 0,
        requiresPoolSelection: false,
        requiresShipmentSelection: true,
        blockedCode: "",
      },
      "REFUND_ONLY",
      "shp_1",
      5,
    ],
    [
      {
        wholeRemaining: 6,
        received: 0,
        postReceiptAvailable: 0,
        postReceiptOccupied: 0,
        unshippedAvailable: 2,
        inTransitByShipment: { shp_1: 2, shp_2: 2 },
        preReceiptAutoAvailable: 2,
        requiresPoolSelection: true,
        requiresShipmentSelection: true,
        blockedCode: "",
      },
      "REFUND_ONLY",
      "",
      null,
    ],
    [
      {
        wholeRemaining: 3,
        received: 4,
        postReceiptAvailable: 3,
        postReceiptOccupied: 1,
        unshippedAvailable: 0,
        inTransitByShipment: {},
        preReceiptAutoAvailable: 0,
        requiresPoolSelection: false,
        requiresShipmentSelection: false,
        blockedCode: "",
      },
      "REFUND_ONLY",
      "",
      null,
    ],
  ];

  for (const [pool, afType, refundTarget, physical] of cases) {
    assert.deepEqual(
      mini.resolveAfterSalesLineCap(pool, afType, refundTarget, physical),
      web.resolveAfterSalesLineCap(pool, afType, refundTarget, physical),
    );
  }
});

test("listSelectableInTransitShipments, clampAfterSalesQuantities, and summarizeOrderAfterSalesPools match", () => {
  const pools = {
    orderId: "ord_1",
    lines: {
      l1: {
        wholeRemaining: 5,
        received: 2,
        postReceiptAvailable: 1,
        postReceiptOccupied: 1,
        unshippedAvailable: 1,
        inTransitByShipment: { shp_1: 2, shp_2: 0 },
        preReceiptAutoAvailable: 3,
        requiresPoolSelection: true,
        requiresShipmentSelection: false,
        blockedCode: "",
      },
      l2: {
        wholeRemaining: 4,
        received: 0,
        postReceiptAvailable: 0,
        postReceiptOccupied: 0,
        unshippedAvailable: 0,
        inTransitByShipment: { shp_2: 1 },
        preReceiptAutoAvailable: 1,
        requiresPoolSelection: false,
        requiresShipmentSelection: true,
        blockedCode: "",
      },
    },
  };
  const shipments = [
    { id: "shp_1", orderId: "ord_1", method: "SHIP", quantities: { l1: 2 } },
    { id: "shp_2", orderId: "ord_1", method: "SHIP", quantities: { l2: 1 } },
    { id: "shp_3", orderId: "ord_1", method: "PICKUP", quantities: { l1: 1 } },
    { id: "shp_4", orderId: "ord_other", method: "SHIP", quantities: { l1: 5 } },
  ];

  assert.deepEqual(
    mini.listSelectableInTransitShipments("ord_1", shipments, pools),
    web.listSelectableInTransitShipments("ord_1", shipments, pools),
  );
  assert.deepEqual(
    mini.clampAfterSalesQuantities(["l1", "l2"], { l1: "9", l2: "1" }, { l1: 3, l2: 2 }),
    web.clampAfterSalesQuantities(["l1", "l2"], { l1: "9", l2: "1" }, { l1: 3, l2: 2 }),
  );
  assert.deepEqual(
    mini.clampAfterSalesQuantities(["l1", "l2"], { l1: "0", l2: "0" }, { l1: 3, l2: 2 }),
    web.clampAfterSalesQuantities(["l1", "l2"], { l1: "0", l2: "0" }, { l1: 3, l2: 2 }),
  );
  assert.deepEqual(
    mini.summarizeOrderAfterSalesPools(pools),
    web.summarizeOrderAfterSalesPools(pools),
  );
});
