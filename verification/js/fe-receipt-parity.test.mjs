import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const mini = createRequire(new URL("../../clients/mini-program/config.js", import.meta.url));
const { receiptQuantities: miniReceipt } = mini("./utils/receipt");
const invoice = mini("./utils/invoice");
const view = mini("./utils/orderView");

const parcel = { id: "one", quantities: { a: 10 } };
const partial = { ...parcel, received: { a: 4 } };
const attributed = { ...partial, inTransitRefunded: { a: 2 } };
const other = { id: "two", quantities: { a: 3 } };
const mixed = { ...parcel, quantities: { a: 2, b: 3, c: 4 }, received: { c: 4 } };
const history = shipped => ({ shipped: { a: shipped }, refundBudget: { inTransitRefundedQty: { a: 5 } } });
const freeze = a => ({ refundBudget: { frozenByShipment: { one: { a } } } });

test("web and mini-program cumulative receipt quantities", async t => {
  const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
  const source = fileURLToPath(new URL("../../clients/admin-web/src/domain/receiptQuantities.ts", import.meta.url));
  const { module: { receiptQuantities: webReceipt } } = await runnerImport(source, { configFile: false });
  const cases = [
    ["unreceived", {}, [parcel], parcel, { a: 10 }, []],
    ["partially received", {}, [partial], partial, { a: 10 }, []],
    ["fully received", {}, [], { ...parcel, received: { a: 10 } }, {}, []],
    ["parcel-attributed refund", {}, [attributed], attributed, { a: 8 }, []],
    ["deduct only the unassigned part", history(13), [attributed, { ...other, received: { a: 3 } }], attributed, { a: 5 }, []],
    ["other parcel accounts for remaining history", history(13), [attributed, { ...other, inTransitRefunded: { a: 3 } }], attributed, { a: 8 }, []],
    ["ambiguous history", history(13), [partial, other], partial, {}, ["a"]],
    ["incomplete shipment totals", history(11), [partial], partial, {}, ["a"]],
    ["partial freeze", freeze(3), [partial], partial, { a: 7 }, ["a"]],
    ["freeze covers remaining quantity", freeze(6), [partial], partial, {}, ["a"]],
    ["mixed lines", freeze(2), [mixed], mixed, { b: 3 }, ["a"]],
    ["no inputs", undefined, undefined, undefined, {}, []],
    ["null inputs", null, null, null, {}, []],
    ["missing quantities", {}, [], { id: "one" }, {}, []],
    ["null quantities", {}, [], { ...parcel, quantities: null }, {}, []],
    ["missing order and collection", null, null, parcel, { a: 10 }, []],
    ["missing collection with history", history(10), undefined, parcel, {}, ["a"]],
    ["invalid collection with history", history(10), {}, parcel, {}, ["a"]],
  ];
  for (const [name, order, parcels, current, cumulative, blocked] of cases) {
    await t.test(name, () => {
      const webOut = webReceipt(order, parcels, current);
      const mpOut = miniReceipt(order, parcels, current);
      assert.deepEqual(webOut, mpOut);
      assert.deepEqual(webOut, { cumulative, blocked });
    });
  }
});

test("invoice header validation preserves field requirements and messages", () => {
  const normal = { ...invoice.emptyInvoiceForm(), title: "企业", taxId: "1A".repeat(8) };
  const personal = { ...normal, buyerKind: "PERSONAL", taxId: "" };
  const special = { ...normal, invoiceType: "SPECIAL", bankName: "银行", bankAccount: "123",
    registerAddress: "地址", registerPhone: "123456" };
  const taxError = "纳税人识别号须为 15-20 位数字或字母";
  for (const [form, expected] of [
    [normal, ""], [personal, ""], [special, ""], [{ ...normal, title: "  " }, "请填写发票抬头名称"],
    [{ ...personal, invoiceType: "SPECIAL" }, "增值税专用发票仅支持企业抬头申请"],
    [{ ...personal, taxId: "invalid" }, taxError], [{ ...normal, taxId: "" }, taxError],
    [{ ...normal, taxId: "1".repeat(21) }, taxError], [{ ...normal, email: "x@y" }, "请填写有效的收票电子邮箱"],
    [{ ...normal, email: " x@y.com " }, ""],
    ...["bankName", "bankAccount", "registerAddress", "registerPhone"].map(field =>
      [{ ...special, [field]: " " }, "增值税专用发票须完整填写开户行、银行账号、注册地址和注册电话"]),
  ]) assert.equal(invoice.validateInvoiceHeader(form), expected);
});

test("list and order invoice decoration preserve distinct resubmission rules", () => {
  const record = { state: "RED_FLUSHED", orderId: "ord_abc", updatedAt: "2026-01-01", amountCents: 300 };
  const order = { totalCents: 500, refundBudget: { refunded: 200 } };
  const list = invoice.decorateInvoiceRecord(record);
  assert.equal(list.orderShortNo, "#ABC");
  assert.equal(list.updatedText, invoice.decorateProfile(record).updatedText);
  assert.equal(list.stateClass, "tag-gray");
  assert.equal(list.canResubmit, false);
  assert.equal(invoice.decorateInvoiceRecord({ state: "REJECTED" }).canResubmit, true);
  const eligible = invoice.decorateOrderInvoice(record, order);
  assert.equal(eligible.stateClass, "tag-orange");
  assert.equal(eligible.isRedFlushedResubmit, true);
  assert.equal(eligible.canResubmit, true);
  assert.equal(eligible.netPaidText, "3.00");
  assert.equal(eligible.refundedText, "2.00");
  assert.equal(Object.hasOwn(eligible, "orderShortNo"), false);
  assert.equal(invoice.decorateOrderInvoice(null, order), null);
  for (const budget of [{ refunded: 500 }, { held: 1 }]) {
    const result = invoice.decorateOrderInvoice(record, { ...order, refundBudget: budget });
    assert.equal(result.canResubmit, false);
    assert.equal(result.stateClass, "tag-gray");
  }
  const pending = invoice.decorateOrderInvoice({ ...record, redAmountVerificationRequired: true }, order);
  assert.equal(pending.stateText, "红冲金额待核");
  assert.equal(pending.canResubmit, false);
});

test("budget totals take precedence, with line and freight fallbacks", () => {
  const refundBudget = { paidCents: { a: 21, b: 4 }, freightPaid: 10, heldCents: { c: 7 }, freightHeld: 3 };
  assert.equal(view.calcOrderRefundedCents({ refundBudget }), 35);
  assert.equal(view.calcOrderHeldRefundCents({ refundBudget }), 10);
  assert.equal(view.calcOrderRefundedCents({ refundBudget: { ...refundBudget, refunded: 0 } }), 0);
  assert.equal(view.calcOrderHeldRefundCents({ refundBudget: { ...refundBudget, held: 0 } }), 0);
});

test("shipment and progress steps preserve pickup and terminal states", () => {
  const shipment = view.decorateShipment({ method: "PICKUP", state: "READY", trackingCorrectionCount: 1 });
  assert.equal(shipment.stateText, "已备妥待自提");
  assert.equal(shipment.isPickup, true);
  assert.equal(shipment.hasCorrectedTracking, true);
  const paid = { paymentState: "PAID", delivery: { method: "PICKUP" } };
  assert.deepEqual(view.buildProgressSteps({ state: "CLOSING" }, [shipment]), []);
  assert.deepEqual(view.buildProgressSteps(paid, [])[2], { label: "门店备货", status: "current" });
  assert.deepEqual(view.buildProgressSteps(paid, [shipment]).map(step => step.status), ["done", "done", "done", "current"]);
});

test("snapshot fields and parse errors reach the order history handler", () => {
  assert.throws(() => view.buildSnapshotView({ disclosureSnapshot: "{" }), SyntaxError);
  assert.deepEqual(view.buildSnapshotView({ title: "货品", disclosureSnapshot: '{"skuCode":"ABC","images":["img"]}' }), {
    title: "货品", fields: [{ label: "商品货号", value: "ABC" }], assets: [], text: "商品货号：ABC", images: ["img"],
  });
});

test("mini-program utility requires are acyclic", () => {
  const dir = path.dirname(mini.resolve("./utils/ui"));
  const visited = new Set();
  function visit(file, chain) {
    assert.ok(!chain.includes(file), [...chain, file].join(" -> "));
    if (visited.has(file)) return;
    const source = fs.readFileSync(file, "utf8");
    const resolve = createRequire(file).resolve;
    for (const [, specifier] of source.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
      assert.match(specifier, /^\.\.?\//);
      visit(resolve(specifier), [...chain, file]);
    }
    visited.add(file);
  }
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".js"))) visit(path.join(dir, file), []);
});
