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
      id: "ord_mp3_1",
      merchantId: "mer_self",
      sellerType: "SELF_OPERATED",
      scene: "WHOLESALE",
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
      goodsCents: 12000,
      freightCents: 800,
      totalCents: 12800,
      createdAt: "2026-12-01T08:00:00Z",
      expiresAt: "2026-12-02T08:00:00Z",
      lines: [
        {
          lineId: "ln_1",
          listingId: "lst_1",
          title: "商用打包带",
          quantity: 4,
          goodsCents: 12000,
          disclosureSnapshot: JSON.stringify({
            specs: { 颜色: "白" },
            skuCode: "BAND-1",
            images: ["img_snap_1"],
          }),
        },
      ],
      delivery: {
        method: "SHIP",
        receiver: "李采买",
        phone: "13800001111",
        address: "杭州市萧山区测试路 10 号",
      },
      shipped: {},
      received: {},
      refundBudget: { held: 0, refunded: 0 },
    },
    overrides,
  );
}

test("order WXML bindings and initial Page data keys remain intact", () => {
  const wxml = fs.readFileSync(
    path.join(miniRoot, "pages", "order", "index.wxml"),
    "utf8",
  );
  const page = harness.mockPage("order", {});
  const handlers = new Set();
  for (const m of wxml.matchAll(/\b(?:bind|catch)(?:tap|input|error|change)="([^"]+)"/g)) {
    handlers.add(m[1]);
  }
  assert.ok(handlers.size >= 20, "expected order WXML event handlers");
  for (const h of handlers) {
    assert.equal(typeof page[h], "function", `missing WXML handler on order Page: ${h}`);
  }
  for (const key of [
    "id",
    "order",
    "payment",
    "latestVoucher",
    "bankPayee",
    "shipments",
    "refunds",
    "invoice",
    "invoiceProfiles",
    "invoiceLoadError",
    "merchantSellerType",
    "shopServicePhone",
    "invoiceFormOpen",
    "canChooseInvoiceTitle",
    "selectedProfileId",
    "invoiceForm",
    "trackingByShipment",
    "logisticsTrackingConfigured",
    "liveMode",
    "historyView",
    "busy",
    "error",
    "errorRef",
    "authState",
    "bank",
    "wechat",
    "simulator",
    "pickup",
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(page.data, key), true, `missing data.${key}`);
  }
});

test("order load locks setData sequence, bankPayee live vs sandbox guard, voucher priority, and invoice error isolation", async () => {
  let liveMode = false;
  let sellerType = "SELF_OPERATED";
  let rejectInvoices = true;
  const page = harness.mockPage("order", {
    request: async (url) => {
      if (url === "/api/resources/orders/ord_mp3_1") {
        return sampleOrder({ sellerType: "" });
      }
      if (url === "/api/health") {
        return {
          bankTransfer: true,
          wechatPayments: true,
          wechatPaySimulator: true,
          wechatPayMode: "SIMULATOR",
          logisticsTrackingConfigured: true,
          liveMode,
        };
      }
      if (url === "/api/shops/mer_self") {
        return { merchantId: "mer_self", sellerType, servicePhone: "400-111-2222" };
      }
      throw new Error("Unexpected url " + url);
    },
    all: async (view) => {
      if (view === "payments") {
        return [{ id: "pay_1", orderId: "ord_mp3_1", channel: "BANK", state: "PENDING" }];
      }
      if (view === "vouchers") {
        return [
          {
            id: "voc_sub",
            paymentId: "pay_1",
            state: "SUBMITTED",
            version: 0,
            submittedAt: "2026-12-01T10:00:00Z",
          },
          {
            id: "voc_rej",
            paymentId: "pay_1",
            state: "REJECTED",
            version: 1,
            bankReference: "REJECT: 金额不符",
            submittedAt: "2026-12-01T09:00:00Z",
          },
        ];
      }
      if (view === "aftersales") {
        return [
          {
            id: "as_1",
            orderId: "ord_mp3_1",
            type: "REFUND_ONLY",
            state: "APPLIED",
            amountCents: 3000,
            reason: "少发1件",
          },
        ];
      }
      if (view === "invoices" && rejectInvoices) {
        throw new Error("发票服务超时");
      }
      if (view === "invoiceProfiles") {
        return [
          { id: "p_active", state: "ACTIVE", title: "测试公司", invoiceType: "NORMAL", buyerKind: "ENTERPRISE" },
          { id: "p_deleted", state: "DELETED", title: "旧抬头", invoiceType: "NORMAL", buyerKind: "ENTERPRISE" },
        ];
      }
      return [];
    },
  });

  const trace = attachSetDataTrace(page);
  page.onLoad({ id: "ord_mp3_1" });
  await page.load();

  assert.deepEqual(trace[0], ["canChooseInvoiceTitle", "id"]);
  assert.deepEqual(trace[1], ["pickup"]);
  assert.deepEqual(trace[2], ["authState", "busy", "error", "errorRef"]);
  assert.ok(trace[3].includes("order") && trace[3].includes("bankPayee") && trace[3].includes("latestVoucher"));
  assert.deepEqual(trace[4], ["busy"]);

  // Sandbox bankPayee populated when liveMode=false and bankTransfer=true
  assert.equal(page.data.bank, true);
  assert.equal(page.data.simulator, true);
  assert.equal(page.data.wechat, false);
  assert.equal(page.data.bankPayee.simulated, true);
  assert.equal(page.data.latestVoucher.id, "voc_sub");
  assert.equal(page.data.latestVoucher.state, "SUBMITTED");
  assert.equal(page.data.invoiceLoadError, "发票服务超时");
  assert.equal(page.data.invoiceProfiles.length, 1);
  assert.equal(page.data.invoiceProfiles[0].id, "p_active");
  assert.equal(page.data.refunds.length, 1);
  assert.equal(page.data.refunds[0].amountText, "30.00");
  assert.equal(page.data.shopServicePhone, "400-111-2222");

  // liveMode=true with no configured bankPayee MUST NEVER fabricate sandbox payee
  liveMode = true;
  rejectInvoices = false;
  await page.load();
  assert.equal(page.data.bank, true);
  assert.equal(page.data.bankPayee, null);
  assert.equal(page.data.invoiceLoadError, "");

  // Third-party merchant without existing BANK payment disables bank transfer
  sellerType = "MERCHANT";
  const merPage = harness.mockPage("order", {
    request: async (url) => {
      if (url === "/api/resources/orders/ord_mer") return sampleOrder({ id: "ord_mer", sellerType: "MERCHANT" });
      if (url === "/api/health") return { bankTransfer: true, liveMode: false, wechatPayments: true };
      return {};
    },
    all: async () => [],
  });
  merPage.onLoad({ id: "ord_mer" });
  await merPage.load();
  assert.equal(merPage.data.bank, false);
  assert.equal(merPage.data.bankPayee, null);
  assert.equal(merPage.data.wechat, true);
});

test("order tracking handles loading, SIMULATOR response, unconfigured code and fallback errors", async () => {
  let mode = "SIM";
  const page = harness.mockPage("order", {
    shipmentTracking: async () => {
      if (mode === "SIM") {
        return {
          provider: "SIMULATOR",
          state: "IN_TRANSIT",
          fetchedAt: "2026-12-01T12:00:00Z",
          events: [
            { time: "2026-12-01T10:00:00Z", status: "COLLECTED", description: "已揽收", location: "杭州市" },
          ],
        };
      }
      if (mode === "UNCONF") {
        const err = new Error("raw");
        err.code = "LOGISTICS_TRACKING_NOT_CONFIGURED";
        throw err;
      }
      throw new Error("轨迹接口繁忙");
    },
  });

  await page.loadTracking({ currentTarget: { dataset: { id: "shp_1" } } });
  assert.equal(page.data.trackingByShipment.shp_1.loading, false);
  assert.equal(page.data.trackingByShipment.shp_1.isSimulator, true);
  assert.equal(page.data.trackingByShipment.shp_1.stateText, "运输中");
  assert.equal(page.data.trackingByShipment.shp_1.events.length, 1);
  assert.equal(page.data.trackingByShipment.shp_1.events[0].timeText, "2026-12-01 18:00");

  mode = "UNCONF";
  await page.loadTracking({ currentTarget: { dataset: { id: "shp_1" } } });
  assert.match(page.data.trackingByShipment.shp_1.error, /暂未开通实时物流轨迹查询/);

  mode = "ERR";
  await page.loadTracking({ currentTarget: { dataset: { id: "shp_1" } } });
  assert.equal(page.data.trackingByShipment.shp_1.error, "轨迹接口繁忙");
});

test("order invoice drawer locks WeChat title import, SPECIAL enterprise lock, validation and submit payloads", async () => {
  const cmds = [];
  const openedPdfs = [];
  const toasts = [];
  let loadCount = 0;
  const page = harness.mockPage(
    "order",
    {
      command: async (name, body, scope) => {
        cmds.push([name, plain(body), scope]);
        return { id: "inv_1" };
      },
      openEvidencePdf: async (evId) => {
        openedPdfs.push(evId);
      },
    },
    {
      showToast: (o) => toasts.push(o),
      chooseInvoiceTitle: ({ success }) =>
        success({
          type: "0",
          title: "杭州易富路测试有限公司",
          taxNumber: "91330100MA2ABCDEF1",
          bankName: "招行萧山支行",
          bankAccount: "571900001234",
          companyAddress: "萧山区建设一路",
          telephone: "0571-88888888",
        }),
    },
  );
  page.load = async () => {
    loadCount += 1;
  };
  page.setData({
    id: "ord_inv_1",
    invoiceProfiles: [{ id: "prof_1", title: "常用公司" }],
    invoice: { evidenceId: "ev_blue", redFlushEvidenceId: "ev_red" },
  });

  // Open form defaults to first active profile
  page.openInvoiceForm();
  assert.equal(page.data.invoiceFormOpen, true);
  assert.equal(page.data.selectedProfileId, "prof_1");

  // Submit with saved profile uses deterministic idempotency scope inv.req.<orderId>
  await page.submitInvoiceRequest();
  assert.deepEqual(cmds[0], [
    "invoice.request",
    { orderId: "ord_inv_1", profileId: "prof_1" },
    "inv.req.ord_inv_1",
  ]);
  assert.equal(page.data.invoiceFormOpen, false);
  assert.equal(loadCount, 1);
  assert.equal(toasts.at(-1).title, "开票申请已提交，待财务开具");

  // Inline SPECIAL invoice locks buyerKind=ENTERPRISE and validates required fields
  page.openInvoiceForm();
  page.pickInvoiceProfile({ currentTarget: { dataset: { id: "__INLINE__" } } });
  page.pickInvoiceType({ currentTarget: { dataset: { value: "SPECIAL" } } });
  assert.equal(page.data.invoiceForm.buyerKind, "ENTERPRISE");
  page.pickBuyerKind({ currentTarget: { dataset: { value: "PERSONAL" } } });
  assert.equal(page.data.invoiceForm.buyerKind, "ENTERPRISE");

  // Empty title fails client validation before command
  await page.submitInvoiceRequest();
  assert.equal(cmds.length, 1);
  assert.match(page.data.error, /发票抬头/);

  // WeChat invoice import populates fields and keeps SPECIAL for enterprise title
  page.importWechatInvoice();
  assert.equal(page.data.invoiceForm.invoiceType, "SPECIAL");
  assert.equal(page.data.invoiceForm.title, "杭州易富路测试有限公司");
  page.onInvoiceField({ currentTarget: { dataset: { field: "email" } }, detail: { value: " fin@test.cn " } });
  await page.submitInvoiceRequest();
  assert.equal(cmds.length, 2);
  assert.equal(cmds[1][1].invoiceType, "SPECIAL");
  assert.equal(cmds[1][1].email, "fin@test.cn");
  assert.equal(cmds[1][1].profileId, "");

  // PDF open & profile management navigation
  await page.openInvoicePdf();
  await page.openRedFlushPdf();
  assert.deepEqual(openedPdfs, ["ev_blue", "ev_red"]);
  page.manageInvoiceProfiles();
  assert.equal(page._navCalls.at(-1).url, "/pages/invoices/index?tab=profiles");
});

test("order pay cancel, queryPay, voucher channel guard, cancel modal, pickup expiry guard and navigation", async () => {
  const steps = [];
  const toasts = [];
  let modalConfirm = false;
  let loadCalls = 0;
  const page = harness.mockPage(
    "order",
    {
      command: async (name, body) => {
        steps.push(["cmd", name, plain(body)]);
        return { id: "pay_wx", channel: "WECHAT", state: "PENDING" };
      },
      request: async (url, method, body) => {
        steps.push(["req", method || "GET", url, body ? plain(body) : null]);
        if (url === "/api/wechat/prepay") {
          return { timeStamp: "1", nonceStr: "n", packageValue: "p=1", signType: "RSA", paySign: "s" };
        }
        if (url === "/api/wechat/query") return { id: "pay_wx", channel: "WECHAT", state: "PENDING" };
        if (url === "/api/pickup-code/shp_ok") return { code: "12345678" };
        return {};
      },
    },
    {
      requestPayment: ({ fail }) => fail({ errMsg: "requestPayment:fail cancel" }),
      showToast: (o) => toasts.push(o),
      showModal: ({ success }) => success({ confirm: modalConfirm }),
      makePhoneCall: (o) => steps.push(["phone", o.phoneNumber]),
      setClipboardData: ({ data, success }) => {
        steps.push(["clip", data]);
        success();
      },
    },
  );
  page.load = async () => {
    loadCalls += 1;
  };
  page.setData({ id: "ord_act_1" });

  // pay() cancel still runs /api/wechat/query in finally, shows cancel toast, reloads
  await page.pay();
  assert.equal(steps.some((s) => s[2] === "/api/wechat/query"), true);
  assert.equal(toasts.at(-1).title, "已取消支付");
  assert.equal(loadCalls, 1);

  // voucher() rejects switching channel when WECHAT payment already exists
  await page.voucher();
  assert.equal(page.data.error, "当前订单已使用其他付款方式，无法上传转账凭证");

  // queryPay() calls /api/wechat/query and reloads
  steps.length = 0;
  await page.queryPay();
  assert.deepEqual(steps[0], ["req", "POST", "/api/wechat/query", { paymentId: "pay_wx" }]);

  // cancel() aborts on modal cancel and submits on modal confirm
  steps.length = 0;
  modalConfirm = false;
  await page.cancel();
  assert.equal(steps.length, 0);
  modalConfirm = true;
  await page.cancel();
  assert.deepEqual(steps[0], ["cmd", "order.cancel", { orderId: "ord_act_1" }]);

  // code() skips expired pickup parcel and fetches valid READY pickup
  page.setData({
    shipments: [
      { id: "shp_exp", pickupQty: 2, pickupExpired: true, shortNo: "#EXP" },
      { id: "shp_ok", pickupQty: 2, pickupExpired: false, shortNo: "#OK" },
    ],
  });
  await page.code({ currentTarget: { dataset: { id: "shp_exp" } } });
  assert.equal(page.data.pickup, "");
  await page.code({ currentTarget: { dataset: { id: "shp_ok" } } });
  assert.equal(page.data.pickup, "12345678");
  assert.equal(page.data.pickupParcel, "#OK");

  // Navigation & clipboard/phone utilities
  page.setData({ order: sampleOrder({ id: "ord_act_1" }) });
  page.history({ currentTarget: { dataset: { id: "ln_1" } } });
  assert.equal(page.data.historyView.title, "商用打包带");
  page.closeHistory();
  assert.equal(page.data.historyView, null);
  page.aftersales();
  assert.equal(page._navCalls.at(-1).url, "/pages/aftersales/index?orderId=ord_act_1");
  page.openAf({ currentTarget: { dataset: { id: "as_9" } } });
  assert.equal(page._navCalls.at(-1).url, "/pages/aftersales/index?id=as_9");
  page.copyOrderNo();
  page.copyTrackingNo({ currentTarget: { dataset: { no: "SF999" } } });
  page.copyPickupCode();
  page.copyText({ currentTarget: { dataset: { text: "TAX123", label: "税号已复制" } } });
  page.callPhone({ currentTarget: { dataset: { phone: "0571-0000" } } });
  assert.equal(steps.filter((s) => s[0] === "clip").length, 4);
  assert.deepEqual(steps.at(-1), ["phone", "0571-0000"]);
});

test("order latestVoucher picks newest REJECTED/SUBMITTED voucher regardless of list order or equal version", async () => {
  const newestRejectedFirst = [
    {
      id: "voc_new",
      paymentId: "pay_1",
      state: "REJECTED",
      version: 1,
      bankReference: "REJECT: 第二次回单收款账号错误",
      submittedAt: "2026-12-01T11:00:00Z",
    },
    {
      id: "voc_old",
      paymentId: "pay_1",
      state: "REJECTED",
      version: 1,
      bankReference: "REJECT: 第一次回单图片模糊",
      submittedAt: "2026-12-01T09:00:00Z",
    },
  ];
  const oldestSubmittedFirst = [
    {
      id: "voc_sub_old",
      paymentId: "pay_1",
      state: "SUBMITTED",
      version: 0,
      submittedAt: "2026-12-01T08:00:00Z",
    },
    {
      id: "voc_sub_new",
      paymentId: "pay_1",
      state: "SUBMITTED",
      version: 0,
      submittedAt: "2026-12-01T12:00:00Z",
    },
  ];
  let vouchersFixture = newestRejectedFirst;
  const page = harness.mockPage("order", {
    request: async (url) => {
      if (url === "/api/resources/orders/ord_voc") return sampleOrder({ id: "ord_voc" });
      if (url === "/api/health") return { bankTransfer: true, liveMode: false };
      return {};
    },
    all: async (view) => {
      if (view === "payments") return [{ id: "pay_1", orderId: "ord_voc", channel: "BANK", state: "PENDING" }];
      if (view === "vouchers") return vouchersFixture;
      return [];
    },
  });
  page.onLoad({ id: "ord_voc" });
  await page.load();
  assert.equal(page.data.latestVoucher.id, "voc_new");
  assert.equal(page.data.latestVoucher.rejectReason, "第二次回单收款账号错误");

  vouchersFixture = oldestSubmittedFirst;
  await page.load();
  assert.equal(page.data.latestVoucher.id, "voc_sub_new");
});

test("order pay() trusts authoritative /api/wechat/query SUCCEEDED over client cancel or fail and reloads server state", async () => {
  const toasts = [];
  let clientBehavior = "cancel";
  let queryBehavior = "SUCCEEDED";
  let loadCalls = 0;
  const page = harness.mockPage(
    "order",
    {
      command: async () => ({ id: "pay_wx_1", channel: "WECHAT", state: "PENDING" }),
      request: async (url) => {
        if (url === "/api/wechat/prepay") {
          return { timeStamp: "1", nonceStr: "n", packageValue: "p=1", signType: "RSA", paySign: "s" };
        }
        if (url === "/api/wechat/query") {
          if (queryBehavior === "THROW") throw new Error("查单网络超时");
          return { id: "pay_wx_1", channel: "WECHAT", state: queryBehavior };
        }
        return {};
      },
    },
    {
      requestPayment: ({ success, fail }) => {
        if (clientBehavior === "success") return success();
        if (clientBehavior === "cancel") return fail({ errMsg: "requestPayment:fail cancel" });
        return fail({ errMsg: "requestPayment:fail system error" });
      },
      showToast: (o) => toasts.push(o),
    },
  );
  page.load = async () => {
    loadCalls += 1;
  };
  page.setData({ id: "ord_pay_1" });

  // 1. Client cancel raced with server SUCCEEDED -> must NOT show cancel toast, must reload
  await page.pay();
  assert.equal(toasts.length, 0, "must not toast '已取消支付' when server confirms SUCCEEDED");
  assert.equal(page.data.error, "");
  assert.equal(page.data.payment.state, "SUCCEEDED");
  assert.equal(page.data.order, null, "must never fabricate order PAID locally before load()");
  assert.equal(loadCalls, 1);

  // 2. Client fail + server SUCCEEDED -> must recover cleanly via load() instead of staying stuck on UNPAID error
  page.setData({ payment: null, error: "" });
  clientBehavior = "fail";
  queryBehavior = "SUCCEEDED";
  await page.pay();
  assert.equal(page.data.error, "");
  assert.equal(page.data.payment.state, "SUCCEEDED");
  assert.equal(loadCalls, 2);

  // 3. Client fail + server PENDING -> must preserve original client error and NOT wipe it with load()
  page.setData({ payment: null, error: "" });
  clientBehavior = "fail";
  queryBehavior = "PENDING";
  await page.pay();
  assert.equal(page.data.error, "requestPayment:fail system error");
  assert.equal(loadCalls, 2);

  // 4. Client fail + query throws -> must preserve original client error without masking it
  page.setData({ payment: null, error: "" });
  clientBehavior = "fail";
  queryBehavior = "THROW";
  await page.pay();
  assert.equal(page.data.error, "requestPayment:fail system error");
  assert.equal(loadCalls, 2);

  // 5. Client success + query throws -> must surface query error and NOT call load()
  page.setData({ payment: null, error: "" });
  clientBehavior = "success";
  queryBehavior = "THROW";
  await page.pay();
  assert.equal(page.data.error, "查单网络超时");
  assert.equal(loadCalls, 2);

  // 6. Client cancel + query throws -> must surface query error instead of misleading cancel toast
  page.setData({ payment: null, error: "" });
  clientBehavior = "cancel";
  queryBehavior = "THROW";
  await page.pay();
  assert.equal(page.data.error, "查单网络超时");
  assert.equal(toasts.length, 0);
  assert.equal(loadCalls, 2);

  // 7. Existing SUCCEEDED payment short-circuits prepay/query and reloads authoritative order
  let extraRequests = 0;
  const settledPage = harness.mockPage("order", {
    request: async () => {
      extraRequests += 1;
      return {};
    },
  });
  let settledLoads = 0;
  settledPage.load = async () => {
    settledLoads += 1;
  };
  settledPage.setData({
    id: "ord_pay_2",
    payment: { id: "pay_wx_done", channel: "WECHAT", state: "SUCCEEDED" },
  });
  await settledPage.pay();
  assert.equal(extraRequests, 0);
  assert.equal(settledPage.data.error, "");
  assert.equal(settledLoads, 1);
});

test("#409 & #410 order voucher pre-validates note and image before payment.create and blocks expired orders", async () => {
  const wxml = fs.readFileSync(
    path.join(miniRoot, "pages", "order", "index.wxml"),
    "utf8",
  );
  assert.match(wxml, /bindinput="onPayerNote"[^>]*maxlength="500"/);
  assert.match(wxml, /订单支付时效已截止，请重新下单/);
  assert.match(wxml, /bindtap="pay"[^>]*disabled="\{\{busy \|\| order\.payExpired\}\}"/);
  assert.match(wxml, /bindtap="voucher"[^>]*disabled="\{\{busy \|\| order\.payExpired\}\}"/);

  const trace = [];
  let pickBehavior = "CANCEL";
  let failVoucher = false;
  let loadCount = 0;
  const page = harness.mockPage(
    "order",
    {
      pickImage: async () => {
        trace.push("pickImage");
        if (pickBehavior === "CANCEL") {
          throw { errMsg: "chooseMedia:fail cancel" };
        }
        if (pickBehavior === "TOO_LARGE") {
          throw new Error("单张图片不能超过 2MB，请压缩后上传");
        }
        return { mediaType: "image/png", base64: "iVBORw==", tempFilePath: "/tmp/v.png" };
      },
      command: async (name, body) => {
        trace.push(["cmd", name, plain(body)]);
        if (name === "payment.create") {
          return { id: "pay_bank_1", channel: "BANK", state: "PENDING" };
        }
        if (name === "payment.voucher" && failVoucher) {
          throw new Error("voucher failed");
        }
        return { id: "voc_1" };
      },
      upload: async (purpose, prepared) => {
        trace.push(["upload", purpose, Boolean(prepared), page.data.payment && page.data.payment.channel]);
        return { id: "ev_1" };
      },
    },
    { showToast: (o) => trace.push(["toast", o.title]) },
  );
  page.load = async () => {
    loadCount += 1;
  };
  page.setData({
    id: "ord_bank_1",
    order: sampleOrder({
      id: "ord_bank_1",
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
      expiresAt: "2099-12-31T23:59:59Z",
    }),
  });

  // 1. Payer note > 500 blocks before pickImage & payment.create
  page.onPayerNote({ detail: { value: "注".repeat(501) } });
  await page.voucher();
  assert.equal(page.data.error, "付款户名与转账备注不能超过 500 个字符");
  assert.equal(trace.length, 0);
  assert.equal(page.data.payment, null);

  // 2. Cancelling image picker does not lock BANK channel or trigger reload
  page.onPayerNote({ detail: { value: "对公转账备注" } });
  pickBehavior = "CANCEL";
  await page.voucher();
  assert.deepEqual(trace, ["pickImage"]);
  assert.equal(page.data.payment, null);
  assert.equal(loadCount, 0);

  // 3. Invalid image fails before payment.create("BANK")
  trace.length = 0;
  pickBehavior = "TOO_LARGE";
  await page.voucher();
  assert.deepEqual(trace, ["pickImage"]);
  assert.equal(page.data.payment, null);
  assert.match(page.data.error, /2MB/);

  // 4. Valid note + valid image: pickImage -> payment.create (synced immediately!) -> upload -> voucher
  trace.length = 0;
  pickBehavior = "OK";
  failVoucher = true;
  await page.voucher();
  assert.equal(trace[0], "pickImage");
  assert.equal(trace[1][0], "cmd");
  assert.equal(trace[1][1], "payment.create");
  assert.deepEqual(trace[2], ["upload", "PAYMENT", true, "BANK"]);
  assert.equal(page.data.payment.channel, "BANK", "payment must remain synced even if voucher step fails");
  assert.equal(page.data.error, "voucher failed");

  // 5. Expired PENDING_PAYMENT order blocks pay(), simulatePay(), and voucher()
  trace.length = 0;
  page.setData({
    payment: null,
    simulator: true,
    order: sampleOrder({
      id: "ord_exp_1",
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
      expiresAt: "2020-01-01T00:00:00Z",
    }),
  });
  await page.pay();
  assert.equal(page.data.error, "订单支付时效已截止，请重新下单");
  assert.equal(page.data.order.payExpired, true);
  await page.simulatePay();
  await page.voucher();
  assert.equal(trace.length, 0, "expired order must never invoke payment commands or pickImage");
});
