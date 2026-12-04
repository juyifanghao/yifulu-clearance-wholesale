import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const miniRoot = path.join(root, "clients", "mini-program");
const harness = require("./client-checks/harness.cjs");
const plain = (value) => JSON.parse(JSON.stringify(value));

function attachSetDataTrace(page) {
  const patches = [];
  const orig = page.setData.bind(page);
  page.setData = (patch) => {
    patches.push(Object.keys(patch).sort());
    return orig(patch);
  };
  return patches;
}

function sampleOrder(overrides = {}) {
  return Object.assign(
    {
      id: "ord_af_1",
      paymentState: "PAID",
      delivery: { method: "SHIP" },
      freightCents: 1200,
      shipped: { l1: 6 },
      received: { l1: 3 },
      refundBudget: { heldQty: { l1: 1 }, paidQty: {}, freightHeld: 0, freightPaid: 0 },
      lines: [
        {
          lineId: "l1",
          listingId: "lst_1",
          title: "商用周转箱",
          quantity: 10,
          disclosureSnapshot: JSON.stringify({ images: ["ev_img_1"] }),
        },
      ],
    },
    overrides,
  );
}

function samplePools() {
  return {
    orderId: "ord_af_1",
    lines: {
      l1: {
        wholeRemaining: 9,
        received: 3,
        postReceiptAvailable: 2,
        postReceiptOccupied: 1,
        unshippedAvailable: 4,
        inTransitByShipment: { shp_t1: 3 },
        preReceiptAutoAvailable: 7,
        requiresPoolSelection: true,
        requiresShipmentSelection: false,
        preReceiptHistoricalBlocked: false,
        blockedCode: "",
      },
    },
  };
}

function sampleShipments() {
  return [
    {
      id: "shp_done",
      orderId: "ord_af_1",
      method: "SHIP",
      carrier: "顺丰速运",
      trackingNo: "SF100",
      quantities: { l1: 3 },
      received: { l1: 3 },
      inTransitRefunded: {},
    },
    {
      id: "shp_t1",
      orderId: "ord_af_1",
      method: "SHIP",
      carrier: "中通快递",
      trackingNo: "ZT200",
      quantities: { l1: 3 },
      received: {},
      inTransitRefunded: {},
    },
  ];
}

test("aftersales WXML bindings and initial Page data keys remain intact", () => {
  const wxml = fs.readFileSync(
    path.join(miniRoot, "pages", "aftersales", "index.wxml"),
    "utf8",
  );
  const page = harness.mockPage("aftersales", {});
  const handlers = new Set();
  for (const m of wxml.matchAll(/\b(?:bind|catch)(?:tap|input|error|change)="([^"]+)"/g)) {
    handlers.add(m[1]);
  }
  assert.ok(handlers.size >= 15, "expected aftersales WXML event handlers");
  for (const h of handlers) {
    assert.equal(typeof page[h], "function", `missing WXML handler on aftersales Page: ${h}`);
  }
  for (const key of [
    "id",
    "orderId",
    "cases",
    "order",
    "item",
    "types",
    "type",
    "canReturnRefund",
    "canRefundFreight",
    "refundTargets",
    "refundTargetIndex",
    "pools",
    "shipmentsById",
    "rows",
    "reasonPills",
    "carrierPills",
    "reason",
    "evidenceIds",
    "evidenceItems",
    "includeFreight",
    "carrier",
    "trackingNo",
    "loaded",
    "busy",
    "error",
    "errorRef",
    "authState",
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(page.data, key), true, `missing data.${key}`);
  }
});

test("aftersales detail & list modes lock timeline reversal, note masking, withdrawal tone and navigation", async () => {
  const wxCalls = [];
  const rawCase = {
    id: "as_detail_1",
    orderId: "ord_af_1",
    type: "RETURN_REFUND",
    state: "CLOSED",
    reason: "规格不符",
    allocation: { cents: { l1: 6000 }, freightCents: 1200, quantities: { l1: 2 } },
    evidenceIds: ["ev_1"],
    createdAt: "2026-12-01T08:00:00Z",
    timeline: [
      { actorRole: "BUYER", action: "OPENED", targetState: "APPLIED", note: "规格不符", occurredAt: "2026-12-01T08:00:00Z" },
      { actorRole: "BUYER", action: "RETURN_SHIPPED", targetState: "RETURN_IN_TRANSIT", note: "顺丰速运:SF999", occurredAt: "2026-12-01T09:00:00Z" },
      { actorRole: "FINANCE", action: "REFUND_REQUESTED", targetState: "REFUNDING", note: "refund_as_999", occurredAt: "2026-12-01T10:00:00Z" },
      { actorRole: "BUYER", action: "BUYER_WITHDREW", targetState: "CLOSED", note: "", occurredAt: "2026-12-01T11:00:00Z" },
    ],
  };
  const page = harness.mockPage(
    "aftersales",
    {
      request: async (url) => {
        if (url === "/api/resources/aftersales/as_detail_1") return rawCase;
        throw new Error("Unexpected url " + url);
      },
      all: async (view) => {
        if (view === "aftersales") {
          return [
            rawCase,
            {
              id: "as_disputed",
              orderId: "ord_af_2",
              type: "REFUND_ONLY",
              state: "DISPUTED",
              amountCents: 4500,
              reason: "破损",
              timeline: [],
            },
          ];
        }
        return [];
      },
    },
    {
      setClipboardData: ({ data, success }) => {
        wxCalls.push(["clip", data]);
        success();
      },
      downloadFile: ({ url, success }) => {
        wxCalls.push(["download", url]);
        success({ statusCode: 200, tempFilePath: "wxfile://tmp/ev_1.png" });
      },
      previewImage: (opts) => wxCalls.push(["preview", opts]),
    },
  );
  const trace = attachSetDataTrace(page);
  page.onLoad({ id: "as_detail_1" });
  await page.load();

  assert.deepEqual(trace[0], ["id", "orderId"]);
  assert.deepEqual(trace[1], ["authState", "busy", "error", "errorRef"]);
  assert.deepEqual(trace[2], ["item", "loaded", "orderId"]);
  assert.deepEqual(trace[3], ["busy"]);

  const item = page.data.item;
  assert.equal(item.stateText, "已撤回");
  assert.equal(item.stateTone, "muted");
  assert.equal(item.amountText, "72.00");
  assert.equal(item.freightText, "12.00");
  assert.equal(item.totalPieces, 2);
  assert.equal(item.canWithdraw, false);
  // Timeline is reversed: newest first
  assert.equal(item.timelineView.length, 4);
  assert.equal(item.timelineView[0].latest, true);
  assert.equal(item.timelineView[0].actionText, "买家撤回申请");
  assert.equal(item.timelineView[1].noteText, "已发起原路退款");
  assert.equal(item.timelineView[2].noteText, "退货物流：顺丰速运 SF999");

  page.copyCaseNo();
  assert.deepEqual(plain(wxCalls[0]), ["clip", "as_detail_1"]);
  await page.previewRemoteEvidence({ currentTarget: { dataset: { id: "ev_1" } } });
  assert.equal(wxCalls.at(-1)[0], "preview");
  page.openOrder({ currentTarget: { dataset: { orderId: "ord_af_1" } } });
  assert.equal(page._navCalls.at(-1).url, "/pages/order/index?id=ord_af_1");

  // Mode 3: list mode
  page.onLoad({});
  await page.load();
  assert.equal(page.data.cases.length, 2);
  assert.equal(page.data.cases[1].decisionLabel, "介入说明");
  assert.equal(page.data.cases[1].canWithdraw, true);
  page.openCase({ currentTarget: { dataset: { id: "as_disputed" } } });
  assert.equal(page._navCalls.at(-1).url, "/pages/aftersales/index?id=as_disputed");
});

test("aftersales order form locks pools, targets, qty clamping, evidence cap, submit payloads and actions", async () => {
  const cmds = [];
  const toasts = [];
  let modalConfirm = false;
  let uploadSeq = 0;
  let unshippedMode = false;
  const page = harness.mockPage(
    "aftersales",
    {
      request: async (url) => {
        if (url === "/api/resources/orders/ord_af_1") {
          return unshippedMode
            ? sampleOrder({ shipped: {}, received: {}, refundBudget: { heldQty: {}, paidQty: {} } })
            : sampleOrder();
        }
        if (url === "/api/orders/ord_af_1/aftersales-pools") {
          return unshippedMode ? null : samplePools();
        }
        if (url === "/api/resources/aftersales/as_created") {
          return { id: "as_created", orderId: "ord_af_1", state: "APPLIED", type: "REFUND_ONLY", timeline: [] };
        }
        throw new Error("Unexpected url " + url);
      },
      all: async (view) => (view === "shipments" ? sampleShipments() : []),
      upload: async (purpose) => {
        assert.equal(purpose, "AFTERSALES");
        uploadSeq += 1;
        return { id: "ev_" + uploadSeq, tempFilePath: "wxfile://tmp/" + uploadSeq + ".jpg" };
      },
      command: async (name, body) => {
        cmds.push([name, plain(body)]);
        return { id: "as_created" };
      },
      downloadOrderMedia: async () => "wxfile://tmp/thumb_fallback.png",
    },
    {
      showToast: (o) => toasts.push(o),
      showModal: ({ success }) => success({ confirm: modalConfirm }),
    },
  );

  page.onLoad({ orderId: "ord_af_1" });
  await page.load();

  assert.equal(page.data.canReturnRefund, true);
  assert.equal(page.data.canRefundFreight, false);
  assert.equal(page.data.refundTargets.length, 4);
  assert.equal(page.data.refundTargets[3].value, "shp_t1");
  assert.match(page.data.refundTargets[3].label, /ZT200.*3 件/);

  // Step & manual qty clamp
  page.pickRefundTarget({ detail: { value: 2 } }); // POST_RECEIPT (cap 2)
  assert.equal(page.data.rows[0].currentMax, 2);
  assert.equal(page.data.rows[0].quantity, 2);
  page.stepRowQty({ currentTarget: { dataset: { id: "l1", delta: -1 } } });
  assert.equal(page.data.rows[0].quantity, 1);
  page.qty({ currentTarget: { dataset: { id: "l1" } }, detail: { value: "99" } });
  assert.equal(page.data.rows[0].quantity, 2);

  // Thumb fallback updates row once
  await page.onThumbError({
    currentTarget: { dataset: { orderId: "ord_af_1", evidenceId: "ev_img_1", lineId: "l1" } },
  });
  assert.equal(page.data.rows[0].thumb, "wxfile://tmp/thumb_fallback.png");

  // Upload cap at 8 photos + remove
  for (let i = 0; i < 8; i++) await page.upload();
  assert.equal(page.data.evidenceIds.length, 8);
  await page.upload();
  assert.equal(page.data.error, "最多上传 8 张照片");
  page.removeEvidence({ currentTarget: { dataset: { id: "ev_8" } } });
  assert.equal(page.data.evidenceIds.length, 7);

  // Submit validation guards: empty reason -> blocks
  page.setData({ reason: "   " });
  await page.submit();
  assert.equal(page.data.error, "请填写申请原因");
  assert.equal(cmds.length, 0);

  // Valid submit sends aftersales.open with POST_RECEIPT refundPool and switches to detail mode
  page.pickReason({ currentTarget: { dataset: { reason: "包装破损" } } });
  await page.submit();
  assert.equal(cmds[0][0], "aftersales.open");
  assert.equal(cmds[0][1].refundPool, "POST_RECEIPT");
  assert.deepEqual(cmds[0][1].quantities, { l1: 2 });
  assert.equal(page.data.id, "as_created");
  assert.equal(page.data.item.id, "as_created");

  // Dispute, sendBack, withdraw guards & commands
  page.setData({ reason: "" });
  await page.dispute();
  assert.equal(page.data.error, "请填写争议说明");
  page.setData({ reason: "请平台仲裁" });
  await page.dispute();
  assert.equal(cmds[1][0], "aftersales.dispute");

  await page.sendBack();
  assert.equal(page.data.error, "请填写快递公司");
  page.pickCarrier({ currentTarget: { dataset: { carrier: "顺丰速运" } } });
  await page.sendBack();
  assert.equal(page.data.error, "请填写退货运单号");
  page.setData({ trackingNo: "SF8888" });
  await page.sendBack();
  assert.deepEqual(cmds[2], [
    "aftersales.return",
    { afterSalesId: "as_created", carrier: "顺丰速运", trackingNo: "SF8888" },
  ]);

  modalConfirm = false;
  await page.withdraw();
  assert.equal(cmds.length, 3);
  modalConfirm = true;
  await page.withdraw();
  assert.equal(cmds[3][0], "aftersales.withdraw");

  // Unshipped order enables canRefundFreight and disables RETURN_REFUND with toast
  unshippedMode = true;
  page.onLoad({ orderId: "ord_af_1" });
  await page.load();
  assert.equal(page.data.canRefundFreight, true);
  assert.equal(page.data.canReturnRefund, false);
  page.freight({ detail: { value: true } });
  assert.equal(page.data.includeFreight, true);
  page.pickType({ currentTarget: { dataset: { type: "RETURN_REFUND" } } });
  assert.equal(page.data.type, "REFUND_ONLY");
  assert.equal(toasts.at(-1).title, "收货后可申请退货退款");
});
