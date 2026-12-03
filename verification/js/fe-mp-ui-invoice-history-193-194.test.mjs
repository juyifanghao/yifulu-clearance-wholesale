import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../", import.meta.url));
const miniRoot = path.join(root, "clients", "mini-program");
const invoiceUtil = require(path.join(miniRoot, "utils", "invoice.js"));
const harness = require("./client-checks/harness.cjs");

function walkFiles(dir, suffix, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, suffix, out);
    } else if (entry.name.endsWith(suffix)) {
      out.push(full);
    }
  }
  return out;
}

test("#193 all mini-program .state-pill <text> tags are single-line without internal whitespace padding", () => {
  const wxmlFiles = [
    ...walkFiles(path.join(miniRoot, "pages"), ".wxml"),
    ...walkFiles(path.join(miniRoot, "components"), ".wxml"),
  ];
  assert.ok(wxmlFiles.length > 0, "expected mini-program WXML files");

  const pillRe = /<text\b[^>]*\bclass="[^"]*\bstate-pill\b[^"]*"[^>]*>([\s\S]*?)<\/text>/g;
  let totalPills = 0;
  const violations = [];

  for (const file of wxmlFiles) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(root, file).replace(/\\/g, "/");
    for (const match of content.matchAll(pillRe)) {
      totalPills += 1;
      const inner = match[1];
      if (/[\r\n]/.test(inner) || inner !== inner.trim()) {
        violations.push(`${rel}: ${JSON.stringify(match[0])}`);
      }
    }
  }

  assert.ok(totalPills >= 7, `expected at least 7 state-pill tags, found ${totalPills}`);
  assert.deepEqual(violations, [], `state-pill <text> tags must not contain newlines/padding:\n${violations.join("\n")}`);
});

test("#194 invoices WXML places historyOpen outside .row action container and both pages bind sanitized reasons", () => {
  const invoicesWxml = fs.readFileSync(
    path.join(miniRoot, "pages", "invoices", "index.wxml"),
    "utf8",
  );
  const invoicesWxss = fs.readFileSync(
    path.join(miniRoot, "pages", "invoices", "index.wxss"),
    "utf8",
  );
  const orderWxml = fs.readFileSync(
    path.join(miniRoot, "pages", "order", "index.wxml"),
    "utf8",
  );

  // Verify historyOpen exists and is NOT nested inside any <view class="row...">
  assert.match(invoicesWxml, /wx:if="\{\{item\.historyOpen\}\}"/);
  assert.match(invoicesWxml, /bindtap="closeHistory"/);

  const tagRe = /<\/?view\b[^>]*>/g;
  let rowDepth = 0;
  let historyInsideRow = false;
  for (const match of invoicesWxml.matchAll(tagRe)) {
    const tag = match[0];
    if (tag.startsWith("</view")) {
      if (rowDepth > 0) rowDepth -= 1;
      continue;
    }
    const isSelfClosing = tag.endsWith("/>");
    const isRow = /\bclass="[^"]*\brow\b[^"]*"/.test(tag);
    if (tag.includes("item.historyOpen") && rowDepth > 0) {
      historyInsideRow = true;
    }
    if (!isSelfClosing && (rowDepth > 0 || isRow)) {
      rowDepth += 1;
    }
  }
  assert.equal(historyInsideRow, false, "item.historyOpen block must not be inside a .row container");

  // Both buyer invoice pages must render sanitized reason text fields rather than raw reason fields
  assert.match(invoicesWxml, /item\.rejectReasonText/);
  assert.match(invoicesWxml, /item\.redFlushReasonText/);
  assert.doesNotMatch(invoicesWxml, /item\.rejectReason\b/);
  assert.doesNotMatch(invoicesWxml, /item\.redFlushReason\b/);
  assert.match(invoicesWxml, /item\.redFlushInvoiceNo/);

  assert.match(orderWxml, /invoice\.rejectReasonText/);
  assert.match(orderWxml, /invoice\.redFlushReasonText/);
  assert.doesNotMatch(orderWxml, /invoice\.rejectReason\b/);
  assert.doesNotMatch(orderWxml, /invoice\.redFlushReason\b/);
  assert.match(orderWxml, /invoice\.redFlushInvoiceNo/);

  // Action bar buttons should stay single-line without flex-squeezing
  assert.match(invoicesWxss, /\.row\.invoice-actions\s*>\s*button[\s\S]*flex:\s*0\s+0\s+auto/);
  assert.match(invoicesWxss, /\.row\.invoice-actions\s*>\s*button[\s\S]*white-space:\s*nowrap/);
});

test("#194 sanitizeBuyerInvoiceReason strips internal refund IDs while preserving normal finance reasons", () => {
  const { sanitizeBuyerInvoiceReason } = invoiceUtil;
  assert.equal(typeof sanitizeBuyerInvoiceReason, "function");

  const cases = [
    ["订单退款触发待红冲:refund_as_12345", "订单退款触发待红冲"],
    ["订单发生退款，原开票申请已自动退回:refund_as_999", "订单发生退款，原开票申请已自动退回"],
    ["订单退款触发待红冲： refund_as_abc-01_2", "订单退款触发待红冲"],
    ["订单退款触发待红冲:refund_888", "订单退款触发待红冲"],
    ["refund_as_12345", "订单发生退款"],
    [":refund_999", "订单发生退款"],
    ["订单退款触发待红冲（refund_as_12345）", "订单退款触发待红冲"],
    ["订单退款触发待红冲(refund_as_12345)", "订单退款触发待红冲"],
    ["订单退款触发待红冲:refund_as_12345，财务已完成红冲", "订单退款触发待红冲，财务已完成红冲"],
    ["抬头税号填写有误，请核对后重新提交", "抬头税号填写有误，请核对后重新提交"],
    ["财务人工红冲：原蓝票金额有误", "财务人工红冲：原蓝票金额有误"],
    ["已红冲，红字发票号 24332000000999999999", "已红冲，红字发票号 24332000000999999999"],
    ["", ""],
    ["   ", ""],
    [null, ""],
    [undefined, ""],
  ];

  for (const [input, expected] of cases) {
    const actual = sanitizeBuyerInvoiceReason(input);
    assert.equal(actual, expected, `input=${JSON.stringify(input)}`);
    assert.doesNotMatch(actual, /refund_as_/i);
  }
});

test("#194 pages/invoices and pages/order both expose sanitized invoice reasons and support history open/close", async () => {
  const rawInvoice = {
    id: "inv_194",
    orderId: "ord_194",
    state: "ISSUED",
    amountCents: 12800,
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "测试采购有限公司",
    taxId: "91330100MA2ABCDE12",
    invoiceNo: "24332000000222222222",
    evidenceId: "ev_blue_2",
    redFlushReason: "订单退款触发待红冲:refund_as_12345",
    redFlushInvoiceNo: "24332000000999999999",
    redFlushEvidenceId: "ev_red_1",
    rejectReason: "订单发生退款，原开票申请已自动退回:refund_as_999",
    updatedAt: "2026-12-01T10:00:00Z",
    history: [],
  };

  const invoicesPage = harness.mockPage("invoices", {
    requireLogin: () => true,
    all: async (view) => (view === "invoices" ? [rawInvoice] : []),
    request: async (url) => {
      if (url === "/api/resources/invoices/inv_194") {
        return {
          ...rawInvoice,
          history: [
            { number: "24332000000111111111", blueInvoiceNo: "24332000000111111111", evidenceId: "ev_blue_1" },
            { number: "24332000000999999999", blueInvoiceNo: "24332000000111111111", evidenceId: "ev_red_1" },
          ],
        };
      }
      return {};
    },
  });

  await invoicesPage.load();
  assert.equal(invoicesPage.data.records.length, 1);
  assert.equal(invoicesPage.data.records[0].redFlushReasonText, "订单退款触发待红冲");
  assert.equal(invoicesPage.data.records[0].rejectReasonText, "订单发生退款，原开票申请已自动退回");
  assert.equal(invoicesPage.data.records[0].redFlushInvoiceNo, "24332000000999999999");

  await invoicesPage.openHistory({ currentTarget: { dataset: { id: "inv_194" } } });
  assert.equal(invoicesPage.data.records[0].historyOpen, true);
  assert.equal(invoicesPage.data.records[0].history.length, 2);
  assert.equal(invoicesPage.data.records[0].redFlushReasonText, "订单退款触发待红冲");
  assert.equal(invoicesPage.data.records[0].rejectReasonText, "订单发生退款，原开票申请已自动退回");

  invoicesPage.closeHistory({ currentTarget: { dataset: { id: "inv_194" } } });
  assert.equal(invoicesPage.data.records[0].historyOpen, false);

  // Hidden sibling page: pages/order/index.js
  const orderPage = harness.mockPage("order", {
    requireLogin: () => true,
    request: async (url) => {
      if (url === "/api/health") return { bankTransfer: false, liveMode: false };
      if (url === "/api/resources/orders/ord_194") {
        return {
          id: "ord_194",
          state: "ACTIVE",
          paymentState: "PAID",
          totalCents: 12800,
          goodsCents: 12800,
          freightCents: 0,
          lines: [],
          delivery: { method: "SHIP" },
          refundBudget: { refunded: 0, held: 0 },
        };
      }
      return {};
    },
    all: async (view) => {
      if (view === "invoices") {
        return [{
          ...rawInvoice,
          redFlushReason: "订单退款触发待红冲:refund_as_54321",
          rejectReason: "抬头税号填写有误，请核对后重新提交",
        }];
      }
      return [];
    },
  });

  orderPage.onLoad({ id: "ord_194" });
  await orderPage.load();
  assert.ok(orderPage.data.invoice, "order page should load invoice");
  assert.equal(orderPage.data.invoice.redFlushReasonText, "订单退款触发待红冲");
  assert.equal(orderPage.data.invoice.rejectReasonText, "抬头税号填写有误，请核对后重新提交");
  assert.equal(orderPage.data.invoice.redFlushInvoiceNo, "24332000000999999999");
});
