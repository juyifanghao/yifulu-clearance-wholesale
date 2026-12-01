import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../../clients/admin-web/src/domain/orderModel.ts", import.meta.url);
const { module: model } = await runnerImport(fileURLToPath(source), { configFile: false });

test("terminal states take precedence over payment and shipment progress", () => {
  for (const [state, paymentState, shippedQuantity, expected, label] of [
    ["CANCELLED", "PAID", 3, "CLOSED", "已关闭"],
    ["CANCELLED", "UNPAID", 0, "CLOSED", "已关闭"],
    ["CLOSED", "UNPAID", 0, "CLOSED", "已关闭"],
    ["CLOSED", "PAID", 0, "COMPLETED", "已完成"],
    ["COMPLETED", "UNPAID", 0, "COMPLETED", "已完成"],
    ["PAYMENT_EXCEPTION", "UNPAID", 3, "SHIPPING_EXCEPTION", "发货异常"],
    ["ACTIVE", "UNPAID", 3, "PENDING_PAYMENT", "待付款"],
    ["ACTIVE", "PAID", 0, "TO_SHIP", "待发货"],
    ["ACTIVE", "PAID", 1, "PARTIALLY_SHIPPED", "部分发货"],
    ["ACTIVE", "PAID", 3, "SHIPPED", "已发货"],
    ["ACTIVE", "PAID", 4, "SHIPPED", "已发货"],
  ]) {
    const code = model.deriveOrderStatusCode({ state, paymentState, shippedQuantity, totalQuantity: 3 });
    assert.equal(code, expected);
    assert.equal(model.orderStatusLabel(code), label);
  }
});

test("platform mapping uses net quantities, merchant name, thumbnail cache, cents and Shanghai time", () => {
  const raw = {
    id: "order-1", merchantId: "m", totalCents: 12345, paymentState: "PAID",
    createdAt: "2026-01-31T21:40:00Z", shipped: { l: 2 }, received: { l: 1 },
    refundBudget: { unshippedRefundedQty: { l: 1 }, frozenUnshippedQty: { l: 1 } },
    lines: [{ lineId: "l", quantity: 3, goodsCents: 1999, disclosureSnapshot: '{"images":["e"]}' }],
  };
  const before = structuredClone(raw);
  const order = model.mapTradeOrder(raw, {
    merchantName: new Map([["m", "Merchant M"]]).get(raw.merchantId),
    resolveCachedThumb(id, evidence) {
      assert.deepEqual([id, evidence], ["order-1", "e"]);
      return "blob:cached";
    },
  });
  assert.equal(order.merchant, "Merchant M");
  assert.equal(order.amount, 123.45);
  assert.equal(order.createdAt, "2026-02-01 05:40");
  assert.equal(order.statusCode, "SHIPPED");
  assert.equal(order.status, "已发货");
  assert.equal(order.imageUrl, "blob:cached");
  const [line] = order.lines;
  assert.deepEqual([line.amount, line.evidenceId, line.imageUrl, line.shipped, line.received,
    line.unshippedRefundedQty, line.frozenUnshippedQty], [19.99, "e", "blob:cached", 2, 1, 1, 1]);
  assert.deepEqual(raw, before);
  assert.equal(model.mapTradeOrder({ ...raw, shipped: { l: 1 } }).statusCode, "PARTIALLY_SHIPPED");
});

test("merchant partial refresh preserves prior display fields and matches lines by ID", () => {
  const line = { id: "l", listingId: "listing", stockId: "stock", title: "Title", imageUrl: "line-thumb",
    evidenceId: "line-e", fulfillmentMode: "SUPPLIER_DROPSHIP" };
  const prior = {
    merchant: "Prior merchant", imageUrl: "order-thumb", evidenceId: "order-e",
    createdAt: "prior time", warehouse: "prior warehouse", item: "prior item", lines: [line],
  };
  const before = structuredClone(prior);
  const options = { existingOrder: prior };
  const partial = model.mapTradeOrder({ createdAt: "" }, options);
  for (const key of ["merchant", "imageUrl", "evidenceId", "createdAt", "warehouse", "item"]) {
    assert.equal(partial[key], prior[key], key);
  }
  const updated = model.mapTradeOrder({ lines: [{ lineId: "new" }, { lineId: "l" }], createdAt: "2026-01-31T21:40:00Z" }, options);
  assert.equal(updated.createdAt, "2026-02-01 05:40");
  for (const key of Object.keys(line)) assert.equal(updated.lines[1][key], line[key], key);
  assert.equal(updated.evidenceId, "line-e");
  assert.deepEqual(prior, before);
});

test("snapshot image extraction respects scene and tolerates malformed input", () => {
  const snapshot = '{"disclosure":{"images":["clear","second"]},"images":["whole","second"]}';
  assert.equal(model.extractSnapshotFirstImage("CLEARANCE", snapshot), "clear");
  assert.equal(model.extractSnapshotFirstImage("WHOLESALE", snapshot), "whole");
  for (const invalid of [undefined, "", "{", "null", '{"images":[1]}']) {
    assert.equal(model.extractSnapshotFirstImage("WHOLESALE", invalid), "");
  }
});

test("predicates and shipping buckets agree for canonical and legacy orders", () => {
  for (const [code, label, paid, awaiting, fulfilling, issue, bucket] of [
    ["PENDING_PAYMENT", "待付款", false, false, false, false, "OTHER"],
    ["TO_SHIP", "待发货", true, true, true, false, "WAIT"],
    ["PARTIALLY_SHIPPED", "部分发货", true, true, true, false, "PARTIAL"],
    ["SHIPPED", "已发货", true, false, true, false, "OTHER"],
    ["IN_TRANSIT", "配送中", true, false, true, false, "OTHER"],
    ["PENDING_RECEIPT", "待收货", true, false, true, false, "OTHER"],
    ["COMPLETED", "已完成", true, false, false, false, "DONE"],
    ["CLOSED", "已关闭", false, false, false, true, "OTHER"],
    ["AFTER_SALES", "售后中", true, false, false, true, "OTHER"],
    ["SHIPPING_EXCEPTION", "发货异常", true, false, false, true, "OTHER"],
  ]) {
    for (const order of [{ statusCode: code, state: "CLOSED", status: "待付款" }, { status: label }]) {
      assert.equal(model.resolveOrderStatusCode(order), code);
      assert.deepEqual([model.isOrderPaidActive(order), model.isOrderAwaitingShipment(order),
        model.isOrderInFulfillment(order), model.isOrderClosedOrIssue(order), model.getShippingBucket(order)],
        [paid, awaiting, fulfilling, issue, bucket], code);
    }
  }
  assert.equal(model.resolveOrderStatusCode({ status: "待付款", paymentState: "PAID",
    lines: [{ quantity: 3, unshippedRefundedQty: 1, shipped: 2 }] }), "SHIPPED");
});

test("partial legacy orders preserve known progress until authoritative facts are available", () => {
  const paid = { state: "ACTIVE", paymentState: "PAID", status: "已发货" };
  for (const [order, expected] of [
    [paid, "SHIPPED"],
    [{ ...paid, lines: [] }, "SHIPPED"],
    [{ state: "ACTIVE", status: "待发货" }, "TO_SHIP"],
    [{ state: "CLOSED", status: "已完成" }, "COMPLETED"],
    [{ state: "CLOSED", paymentState: "PAID", status: "已关闭" }, "COMPLETED"],
    [{ state: "CLOSED", paymentState: "UNPAID", status: "已完成" }, "CLOSED"],
    [{ state: "COMPLETED", status: "待付款" }, "COMPLETED"],
    [{ state: "CANCELLED", status: "待发货" }, "CLOSED"],
    [{ state: "PAYMENT_EXCEPTION", paymentState: "UNPAID", status: "待发货" }, "SHIPPING_EXCEPTION"],
    [{ ...paid, paymentState: "UNPAID", status: "售后中" }, "PENDING_PAYMENT"],
    [{ status: "unrecognized" }, "PENDING_PAYMENT"],
  ]) assert.equal(model.resolveOrderStatusCode(order), expected, JSON.stringify(order));

  for (const [status, expected] of [["配送中", "IN_TRANSIT"], ["待收货", "PENDING_RECEIPT"], ["售后中", "AFTER_SALES"]]) {
    const order = { ...paid, status, lines: [{ quantity: 2, shipped: 2 }] };
    assert.equal(model.resolveOrderStatusCode(order), expected);
  }
});

test("shipment updates synchronize the machine code and display label", () => {
  const order = { statusCode: "TO_SHIP", status: "待发货" };
  assert.deepEqual(model.shipmentStatusFields(order, 0, 0), order);
  for (const [shipped, statusCode, status] of [[0, "TO_SHIP", "待发货"], [1, "PARTIALLY_SHIPPED", "部分发货"], [2, "SHIPPED", "已发货"]]) {
    assert.deepEqual(model.shipmentStatusFields(order, shipped, 2), { statusCode, status });
  }
});
