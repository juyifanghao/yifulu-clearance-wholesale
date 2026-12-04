import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../../clients/admin-web/src/domain/orderModel.ts", import.meta.url);
const uiSource = new URL("../../clients/admin-web/src/components/ui.tsx", import.meta.url);
const { module: model } = await runnerImport(fileURLToPath(source), { configFile: false });
const { module: ui } = await runnerImport(fileURLToPath(uiSource), { configFile: false });

test("terminal states take precedence over payment and shipment progress", () => {
  for (const [state, paymentState, shippedQuantity, expected, label] of [
    ["CANCELLED", "PAID", 3, "CLOSED", "已关闭"],
    ["CANCELLED", "UNPAID", 0, "CLOSED", "已关闭"],
    ["CANCELLED", "REFUNDED_EXCEPTION", 0, "CLOSED", "已关闭"],
    ["CLOSED", "UNPAID", 0, "CLOSED", "已关闭"],
    ["CLOSED", "PAID", 0, "COMPLETED", "已完成"],
    ["COMPLETED", "UNPAID", 0, "COMPLETED", "已完成"],
    ["COMPLETED", "PAID", 3, "COMPLETED", "已完成"],
    ["PAYMENT_EXCEPTION", "CAPTURED_EXCEPTION", 0, "PAYMENT_EXCEPTION", "付款异常"],
    ["PAYMENT_EXCEPTION", "UNPAID", 3, "PAYMENT_EXCEPTION", "付款异常"],
    ["CANCELLED", "CAPTURED_EXCEPTION", 0, "PAYMENT_EXCEPTION", "付款异常"],
    ["CLOSING", "UNPAID", 0, "CLOSING", "关单核实中"],
    ["PENDING_PAYMENT", "UNPAID", 0, "PENDING_PAYMENT", "待付款"],
    ["ACTIVE", "UNPAID", 3, "PENDING_PAYMENT", "待付款"],
    ["ACTIVE", "PAID", 0, "TO_SHIP", "待发货"],
    ["ACTIVE", "PAID", 1, "PARTIALLY_SHIPPED", "部分发货"],
    ["ACTIVE", "PAID", 3, "SHIPPED", "已发货"],
    ["ACTIVE", "PAID", 4, "SHIPPED", "已发货"],
  ]) {
    const code = model.deriveOrderStatusCode({ state, paymentState, shippedQuantity, totalQuantity: 3 });
    assert.equal(code, expected, `${state}/${paymentState}`);
    assert.equal(model.orderStatusLabel(code), label, `${state}/${paymentState}`);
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
    ["CLOSING", "关单核实中", false, false, false, true, "OTHER"],
    ["TO_SHIP", "待发货", true, true, true, false, "WAIT"],
    ["PARTIALLY_SHIPPED", "部分发货", true, true, true, false, "PARTIAL"],
    ["SHIPPED", "已发货", true, false, true, false, "OTHER"],
    ["IN_TRANSIT", "配送中", true, false, true, false, "OTHER"],
    ["PENDING_RECEIPT", "待收货", true, false, true, false, "OTHER"],
    ["COMPLETED", "已完成", true, false, false, false, "DONE"],
    ["CLOSED", "已关闭", false, false, false, true, "OTHER"],
    ["AFTER_SALES", "售后中", true, false, false, true, "OTHER"],
    ["PAYMENT_EXCEPTION", "付款异常", false, false, false, true, "OTHER"],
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
    [{ state: "CANCELLED", paymentState: "REFUNDED_EXCEPTION", status: "付款异常" }, "CLOSED"],
    [{ state: "PAYMENT_EXCEPTION", paymentState: "CAPTURED_EXCEPTION", status: "待发货" }, "PAYMENT_EXCEPTION"],
    [{ state: "PAYMENT_EXCEPTION", paymentState: "UNPAID", status: "待发货" }, "PAYMENT_EXCEPTION"],
    [{ paymentState: "CAPTURED_EXCEPTION", status: "待付款" }, "PAYMENT_EXCEPTION"],
    [{ state: "CLOSING", paymentState: "UNPAID", status: "待付款" }, "CLOSING"],
    [{ state: "CLOSING", status: "待发货" }, "CLOSING"],
    [{ status: "关闭核实中" }, "CLOSING"],
    [{ status: "关闭核对中" }, "CLOSING"],
    [{ ...paid, paymentState: "UNPAID", status: "售后中" }, "PENDING_PAYMENT"],
    [{ status: "unrecognized" }, "PENDING_PAYMENT"],
  ]) assert.equal(model.resolveOrderStatusCode(order), expected, JSON.stringify(order));

  for (const [status, expected] of [["配送中", "IN_TRANSIT"], ["待收货", "PENDING_RECEIPT"], ["售后中", "AFTER_SALES"]]) {
    const order = { ...paid, status, lines: [{ quantity: 2, shipped: 2 }] };
    assert.equal(model.resolveOrderStatusCode(order), expected);
  }
});

test("Issue #147: PAYMENT_EXCEPTION and CLOSING never leak into paid active fulfillment or shipping", () => {
  const latePaymentOrder = model.mapTradeOrder({
    id: "ord_late_147",
    state: "PAYMENT_EXCEPTION",
    paymentState: "CAPTURED_EXCEPTION",
    totalCents: 9900,
    lines: [{ lineId: "l1", title: "清仓货架", quantity: 2, goodsCents: 9900 }],
  });
  assert.equal(latePaymentOrder.statusCode, "PAYMENT_EXCEPTION");
  assert.equal(latePaymentOrder.status, "付款异常");
  assert.notEqual(latePaymentOrder.status, "发货异常");
  assert.equal(model.isOrderPaidActive(latePaymentOrder), false);
  assert.equal(model.isOrderAwaitingShipment(latePaymentOrder), false);
  assert.equal(model.isOrderInFulfillment(latePaymentOrder), false);
  assert.equal(model.isOrderClosedOrIssue(latePaymentOrder), true);
  assert.equal(model.getShippingBucket(latePaymentOrder), "OTHER");

  const closingOrder = model.mapTradeOrder({
    id: "ord_closing_147",
    state: "CLOSING",
    paymentState: "UNPAID",
    totalCents: 5000,
    lines: [{ lineId: "l1", title: "清仓灯具", quantity: 1, goodsCents: 5000 }],
  });
  assert.equal(closingOrder.statusCode, "CLOSING");
  assert.equal(closingOrder.status, "关单核实中");
  assert.equal(model.isOrderPendingPayment(closingOrder), false);
  assert.equal(model.isOrderPaidActive(closingOrder), false);
  assert.equal(model.isOrderClosedOrIssue(closingOrder), true);
  assert.equal(model.getShippingBucket(closingOrder), "OTHER");
});

test("Issue #147: platform OrdersPage tabs partition every OrderStatusCode completely without leaks or double-counting", () => {
  const allCodes = Object.keys(model.ORDER_STATUS_LABELS);
  const sampleOrders = allCodes.map((code, index) => ({
    id: `ord_${index}`,
    statusCode: code,
    status: model.orderStatusLabel(code),
  }));
  const nonAllTabs = model.PLATFORM_ORDER_TABS.filter((tab) => tab !== "ALL");
  assert.ok(nonAllTabs.includes("EXCEPTION"), "platform tabs must include EXCEPTION bucket");

  for (const order of sampleOrders) {
    const matched = nonAllTabs.filter((tab) => model.matchesPlatformOrderTab(order, tab));
    assert.equal(matched.length, 1, `Order ${order.statusCode} must match exactly one non-ALL tab, matched: ${matched.join(",")}`);
  }

  const counts = model.countPlatformOrderTabs(sampleOrders);
  const nonAllSum = nonAllTabs.reduce((sum, tab) => sum + counts[tab], 0);
  assert.equal(counts.ALL, sampleOrders.length);
  assert.equal(nonAllSum, sampleOrders.length);
  assert.equal(
    sampleOrders.filter(model.isOrderClosedOrIssue).length,
    counts.CLOSED + counts.EXCEPTION,
    "KPI '已关闭 / 异常' must reconcile identically with CLOSED + EXCEPTION tab counts",
  );

  // Exact regression counterexample from Issue #147 (14 orders: 3 CLOSED + 1 PAYMENT_EXCEPTION + 10 normal)
  const issue147Orders = [
    ...Array.from({ length: 2 }, (_, i) => ({ id: `p${i}`, statusCode: "PENDING_PAYMENT", status: "待付款" })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, statusCode: "TO_SHIP", status: "待发货" })),
    { id: "ps0", statusCode: "PARTIALLY_SHIPPED", status: "部分发货" },
    { id: "sh0", statusCode: "SHIPPED", status: "已发货" },
    { id: "it0", statusCode: "IN_TRANSIT", status: "配送中" },
    { id: "pr0", statusCode: "PENDING_RECEIPT", status: "待收货" },
    { id: "cm0", statusCode: "COMPLETED", status: "已完成" },
    ...Array.from({ length: 3 }, (_, i) => ({ id: `cl${i}`, statusCode: "CLOSED", status: "已关闭" })),
    { id: "pe0", state: "PAYMENT_EXCEPTION", paymentState: "CAPTURED_EXCEPTION", status: "付款异常" },
  ];
  const issueCounts = model.countPlatformOrderTabs(issue147Orders);
  assert.equal(issueCounts.ALL, 14);
  assert.equal(nonAllTabs.reduce((sum, tab) => sum + issueCounts[tab], 0), 14);
  assert.equal(issueCounts.EXCEPTION, 1);
  assert.equal(issueCounts.CLOSED, 3);
  assert.equal(issue147Orders.filter(model.isOrderClosedOrIssue).length, 4);
  assert.deepEqual(
    issue147Orders.filter((o) => model.matchesPlatformOrderTab(o, "EXCEPTION")).map((o) => o.id),
    ["pe0"],
  );
});

test("Issue #147: merchant dashboard pill tone and shared StatusBadge never render exception/closing/closed orders as green", () => {
  const expectedTones = [
    ["PAYMENT_EXCEPTION", "付款异常", "red"],
    ["SHIPPING_EXCEPTION", "发货异常", "red"],
    ["AFTER_SALES", "售后中", "red"],
    ["CLOSING", "关单核实中", "orange"],
    ["PENDING_PAYMENT", "待付款", "orange"],
    ["TO_SHIP", "待发货", "orange"],
    ["CLOSED", "已关闭", "gray"],
    ["PARTIALLY_SHIPPED", "部分发货", "blue"],
    ["SHIPPED", "已发货", "blue"],
    ["IN_TRANSIT", "配送中", "blue"],
    ["COMPLETED", "已完成", "green"],
  ];
  for (const [code, label, tone] of expectedTones) {
    assert.equal(model.getOrderStatusTone({ statusCode: code, status: label }), tone, `getOrderStatusTone(${code})`);
    assert.equal(ui.inferStatusBadgeTone(label), tone, `StatusBadge(${label})`);
    if (code !== "COMPLETED") {
      assert.notEqual(model.getOrderStatusTone({ statusCode: code, status: label }), "green", `${code} must never fall back to green`);
    }
  }
  assert.equal(model.getOrderStatusTone({ statusCode: "PENDING_RECEIPT", status: "待收货" }), "blue");
  assert.equal(ui.inferStatusBadgeTone("待收货"), "orange");
  // Raw backend exception/closing codes & compound labels must also infer non-green alert/attention tones
  assert.equal(ui.inferStatusBadgeTone("PAYMENT_EXCEPTION"), "red");
  assert.equal(ui.inferStatusBadgeTone("SHIPPING_EXCEPTION"), "red");
  assert.equal(ui.inferStatusBadgeTone("CAPTURED_EXCEPTION"), "red");
  assert.equal(ui.inferStatusBadgeTone("异常待退回"), "red");
  assert.equal(ui.inferStatusBadgeTone("微信异常(待线下收口)"), "red");
  assert.equal(ui.inferStatusBadgeTone("CLOSING"), "orange");
  assert.equal(ui.inferStatusBadgeTone("关闭核对中"), "orange");
  assert.equal(ui.inferStatusBadgeTone("异常已退回"), "green");
});

test("Issue #147: paymentState fallback label never claims 已支付 for PAYMENT_EXCEPTION, CLOSING, or CLOSED", () => {
  assert.equal(model.orderPaymentStateFallbackLabel({ statusCode: "PAYMENT_EXCEPTION", status: "付款异常" }), "异常待退回");
  assert.equal(model.orderPaymentStateFallbackLabel({ statusCode: "CLOSING", status: "关单核实中" }), "关单核实中");
  assert.equal(model.orderPaymentStateFallbackLabel({ statusCode: "CLOSED", status: "已关闭" }), "已关闭");
  assert.equal(model.orderPaymentStateFallbackLabel({ statusCode: "PENDING_PAYMENT", status: "待付款" }), "待支付");
  assert.equal(model.orderPaymentStateFallbackLabel({ statusCode: "TO_SHIP", status: "待发货" }), "已支付");
});

test("shipment updates synchronize the machine code and display label", () => {
  const order = { statusCode: "TO_SHIP", status: "待发货" };
  assert.deepEqual(model.shipmentStatusFields(order, 0, 0), order);
  for (const [shipped, statusCode, status] of [[0, "TO_SHIP", "待发货"], [1, "PARTIALLY_SHIPPED", "部分发货"], [2, "SHIPPED", "已发货"]]) {
    assert.deepEqual(model.shipmentStatusFields(order, shipped, 2), { statusCode, status });
  }
});

import "./fe-shipping-page.test.mjs";
