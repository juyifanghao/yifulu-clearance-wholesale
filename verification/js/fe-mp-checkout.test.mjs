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

function createTxApi(overrides = {}) {
  const handles = new Map();
  const calls = [];
  let seq = 0;
  const api = Object.assign(
    {
      session: () => ({ token: "tok_ck", userId: "usr_ck" }),
      requireLogin: () => true,
      uid: () => "tx_key_" + ++seq,
      classifyCommandOutcome: (err) =>
        err && err.txOutcome === "REJECTED" ? "REJECTED" : "UNKNOWN",
      saveTxHandle: (input) => {
        const saved = Object.assign({ v: 2, createdAt: 1000 }, input);
        handles.set(saved.userId + ":" + saved.key, saved);
        return saved;
      },
      removeTxHandle: (userId, key) => {
        handles.delete(userId + ":" + key);
      },
      listTxHandles: (userId, command) =>
        Array.from(handles.values()).filter(
          (h) => h.userId === userId && (!command || h.command === command),
        ),
      queryCommandReceipt: async (cmd, key, quoteId) => {
        calls.push(["receipt", cmd, key, quoteId]);
        return { status: "UNKNOWN" };
      },
      request: async (url) => {
        calls.push(["request", url]);
        return {};
      },
      command: async (name, body, scope, explicitKey) => {
        calls.push(["command", name, JSON.parse(JSON.stringify(body)), scope, explicitKey]);
        return { id: "ord_ok" };
      },
    },
    overrides,
  );
  return { api, handles, calls };
}

function sampleQuote(id, goodsCents, freightCents = 0) {
  return {
    id,
    goodsCents,
    freightCents,
    totalCents: goodsCents + freightCents,
    expiresAt: "2027-02-01T12:00:00Z",
    lines: [
      {
        lineId: "lst_1",
        listingId: "lst_1",
        title: "商用打包带",
        quantity: 10,
        goodsCents,
      },
    ],
    pricingBreakdown: [
      { lineId: "lst_1", unitPriceCents: Math.floor(goodsCents / 10), explain: "阶梯价" },
    ],
  };
}

test("checkout WXML bindings and initial Page data keys remain intact", () => {
  const wxml = fs.readFileSync(
    path.join(miniRoot, "pages", "checkout", "index.wxml"),
    "utf8",
  );
  const page = harness.mockPage("checkout", {});
  const handlers = new Set();
  for (const m of wxml.matchAll(/\bbind(?:tap|input|blur|change)="([^"]+)"/g)) {
    handlers.add(m[1]);
  }
  assert.ok(handlers.size >= 10, "expected checkout WXML event handlers");
  for (const h of handlers) {
    assert.equal(typeof page[h], "function", `missing WXML handler on checkout Page: ${h}`);
  }
  for (const key of [
    "selections",
    "fromCart",
    "previewItems",
    "estGoodsText",
    "hasNegotiated",
    "negotiatedQuoteFailed",
    "disclosureView",
    "listingUnavailable",
    "contextLoading",
    "contextLoadFailed",
    "pickupPoints",
    "pickupPointId",
    "deliveryMethods",
    "method",
    "receiver",
    "phone",
    "address",
    "quote",
    "lastShownQuote",
    "quoteDirty",
    "priceDiffNotice",
    "cartChangeNotice",
    "busy",
    "verifyingPending",
    "pendingTx",
    "canReplayPending",
    "error",
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(page.data, key), true, `missing data.${key}`);
  }
});

test("checkout submit blocks on pendingTx, retains handle on UNKNOWN, and cleans handle on REJECTED", async () => {
  // 1. Existing pendingTx blocks submit without calling order.place
  const env1 = createTxApi();
  env1.api.saveTxHandle({
    userId: "usr_ck",
    command: "order.place",
    key: "k_existing",
    quoteId: "q_old",
  });
  const p1 = harness.mockPage("checkout", env1.api);
  p1.setData({ quote: sampleQuote("q_new", 5000), previewItems: [{ listingId: "lst_1" }] });
  await p1.submit();
  assert.equal(env1.calls.length, 0, "blocking pendingTx must prevent order.place");
  assert.match(p1.data.error, /核对提交结果/);

  // 2. Network / UNKNOWN error retains saved handle & sets pendingTx
  const env2 = createTxApi({
    command: async () => {
      const err = new Error("网络超时");
      err.network = true;
      err.txOutcome = "UNKNOWN";
      throw err;
    },
  });
  const p2 = harness.mockPage("checkout", env2.api);
  p2.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    quote: sampleQuote("q_unk", 5000),
  });
  await p2.submit();
  assert.equal(env2.handles.size, 1, "UNKNOWN failure must retain pending tx handle");
  assert.equal(p2.data.pendingTx.key, "tx_key_1");
  assert.equal(p2.data.canReplayPending, false);
  assert.equal(p2.data.error, "网络超时");

  // 3. Server REJECTED removes handle and re-previews on CHECKOUT_QUOTE_EXPIRED
  let cmdSeq = 0;
  const toasts = [];
  const env3 = createTxApi({
    command: async (name) => {
      cmdSeq++;
      if (name === "order.place") {
        const err = new Error("结算单已过期");
        err.code = "CHECKOUT_QUOTE_EXPIRED";
        err.txOutcome = "REJECTED";
        throw err;
      }
      if (name === "checkout.preview") {
        return sampleQuote("q_refreshed", 6200, 300);
      }
      return {};
    },
  });
  const p3 = harness.mockPage("checkout", env3.api, {
    showToast: (o) => toasts.push(o.title),
  });
  p3.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    receiver: "王采购",
    phone: "13800138000",
    address: "杭州市滨江区1号",
    quote: sampleQuote("q_exp", 5000, 0),
    lastShownQuote: { id: "q_exp", goodsCents: 5000, freightCents: 0, totalCents: 5000 },
  });
  await p3.submit();
  assert.equal(cmdSeq, 2);
  assert.equal(env3.handles.size, 0, "REJECTED must remove pending tx handle");
  assert.equal(p3.data.quote.id, "q_refreshed");
  assert.equal(p3.data.priceDiffNotice.prevTotalText, "50.00");
  assert.equal(p3.data.priceDiffNotice.nextTotalText, "65.00");
  assert.equal(toasts.at(-1), "价格已变动，请确认后提交");
});

test("checkout verifyPendingOrder covers all 5 receipt states and retryPendingOrder preserves key", async () => {
  const cases = [
    {
      name: "COMMITTED",
      receipt: { status: "COMMITTED", resultId: "ord_77" },
      expectHandleCount: 0,
      expectPending: null,
      expectNav: { type: "redirectTo", url: "/pages/order/index?id=ord_77" },
      expectClearedDraft: true,
    },
    {
      name: "EXPIRED_UNCLAIMED",
      receipt: { status: "NOT_FOUND", quoteStatus: "EXPIRED_UNCLAIMED" },
      expectHandleCount: 0,
      expectPending: null,
      expectErrRe: /已解除锁定/,
    },
    {
      name: "CLAIMED",
      receipt: { status: "NOT_FOUND", quoteStatus: "CLAIMED" },
      expectHandleCount: 0,
      expectPending: null,
      expectNav: { type: "switchTab", url: "/pages/orders/index" },
    },
    {
      name: "ACTIVE",
      receipt: { status: "NOT_FOUND", quoteStatus: "ACTIVE" },
      expectHandleCount: 1,
      expectCanReplay: true,
      expectErrRe: /按原结算单重试/,
    },
    {
      name: "UNKNOWN",
      receipt: { status: "NOT_FOUND", quoteStatus: "SOMETHING_ELSE" },
      expectHandleCount: 1,
      expectCanReplay: false,
      expectErrRe: /请勿重复下单/,
    },
  ];

  for (const tc of cases) {
    const env = createTxApi({
      queryCommandReceipt: async () => tc.receipt,
    });
    const saved = env.api.saveTxHandle({
      userId: "usr_ck",
      command: "order.place",
      key: "k_" + tc.name,
      quoteId: "q_" + tc.name,
    });
    const page = harness.mockPage("checkout", env.api);
    page._storage.set("market.checkout.selections", [{ listingId: "lst_1", quantity: 1 }]);
    page._storage.set("market.checkout.fromCart", true);
    page.setData({ pendingTx: saved, canReplayPending: false });
    await page.verifyPendingOrder();
    assert.equal(page.data.verifyingPending, false, tc.name);
    assert.equal(env.handles.size, tc.expectHandleCount, tc.name);
    if (tc.expectPending === null) assert.equal(page.data.pendingTx, null, tc.name);
    if (tc.expectCanReplay !== undefined) {
      assert.equal(page.data.canReplayPending, tc.expectCanReplay, tc.name);
    }
    if (tc.expectErrRe) assert.match(page.data.error, tc.expectErrRe, tc.name);
    if (tc.expectNav) assert.deepEqual(page._navCalls.at(-1), tc.expectNav, tc.name);
    if (tc.expectClearedDraft) {
      assert.equal(page._storage.has("market.checkout.selections"), false);
      assert.equal(page._storage.has("market.checkout.fromCart"), false);
    }
  }

  // retryPendingOrder reuses exact pending.key, handles UNKNOWN then success
  let attempt = 0;
  const envRetry = createTxApi({
    command: async (name, body, scope, explicitKey) => {
      attempt++;
      assert.equal(name, "order.place");
      assert.equal(body.checkoutQuoteId, "q_replay");
      assert.equal(explicitKey, "k_replay_fixed");
      if (attempt === 1) {
        const err = new Error("短暂超时");
        err.txOutcome = "UNKNOWN";
        throw err;
      }
      return { id: "ord_replayed" };
    },
  });
  const savedReplay = envRetry.api.saveTxHandle({
    userId: "usr_ck",
    command: "order.place",
    key: "k_replay_fixed",
    quoteId: "q_replay",
  });
  const pageRetry = harness.mockPage("checkout", envRetry.api);
  pageRetry.setData({ pendingTx: savedReplay, canReplayPending: true });
  await pageRetry.retryPendingOrder();
  assert.equal(envRetry.handles.size, 1, "UNKNOWN retry failure keeps handle");
  assert.equal(pageRetry.data.canReplayPending, false);
  await pageRetry.retryPendingOrder();
  assert.equal(envRetry.handles.size, 0, "committed retry removes handle");
  assert.equal(pageRetry.data.pendingTx, null);
  assert.deepEqual(pageRetry._navCalls.at(-1), {
    type: "redirectTo",
    url: "/pages/order/index?id=ord_replayed",
  });
});

test("checkout cart reconciliation handles partial qty change and empty cart return", async () => {
  // Partial reduction: 10 -> 5 triggers re-preview and populates cartChangeNotice
  const envPartial = createTxApi({
    request: async (url) => {
      if (url === "/api/cart") {
        return {
          items: [{ listingId: "lst_1", quantity: 5, selected: true }],
          merchantGroups: [{ lines: [{ listingId: "lst_1", title: "商用打包带" }] }],
        };
      }
      return {};
    },
    command: async (name) => {
      if (name === "checkout.preview") {
        return sampleQuote("q_after_sync", 2500, 0);
      }
      return {};
    },
  });
  const pPartial = harness.mockPage("checkout", envPartial.api);
  pPartial.setData({
    fromCart: true,
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
  });
  await pPartial.syncCartAndRePreview(
    { id: "q_old", goodsCents: 5000, freightCents: 0, totalCents: 5000 },
    0,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(pPartial.data.selections)), [
    { listingId: "lst_1", quantity: 5, quotationId: "" },
  ]);
  assert.equal(pPartial.data.cartChangeNotice.hasAmountDiff, true);
  assert.equal(pPartial.data.cartChangeNotice.prevTotalText, "50.00");
  assert.equal(pPartial.data.cartChangeNotice.nextTotalText, "25.00");
  assert.match(pPartial.data.cartChangeNotice.changeText, /10 → 5/);

  // Empty cart after reconciliation clears draft storage and returns to cart
  const envEmpty = createTxApi({
    request: async (url) => (url === "/api/cart" ? { items: [], merchantGroups: [] } : {}),
  });
  const pEmpty = harness.mockPage("checkout", envEmpty.api);
  pEmpty._storage.set("market.checkout.selections", [{ listingId: "lst_1", quantity: 10 }]);
  pEmpty._storage.set("market.checkout.fromCart", true);
  pEmpty.setData({
    fromCart: true,
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
  });
  await pEmpty.syncCartAndRePreview(null, 0);
  assert.equal(pEmpty.data.selections.length, 0);
  assert.equal(pEmpty._storage.has("market.checkout.selections"), false);
  assert.deepEqual(pEmpty._navCalls.at(-1), { type: "switchTab", url: "/pages/cart/index" });
});

test("checkout negotiated quote expiry fallback, WeChat address import, and onUnload timer cleanup", async () => {
  const previewPayloads = [];
  const env = createTxApi({
    command: async (name, body) => {
      if (name === "checkout.preview") {
        previewPayloads.push(JSON.parse(JSON.stringify(body)));
        if (body.selections[0].quotationId) {
          const err = new Error("议价已失效");
          err.code = "QUOTE_EXPIRED_OR_UNAVAILABLE";
          throw err;
        }
        return sampleQuote("q_plain", 4000, 0);
      }
      return {};
    },
  });
  const page = harness.mockPage("checkout", env.api, {
    chooseAddress: ({ success }) =>
      success({
        userName: "赵收货",
        telNumber: "13900139000",
        provinceName: "浙江省",
        cityName: "杭州市",
        countyName: "滨江区",
        detailInfo: "网商路99号",
      }),
  });
  page.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "quo_expired" }],
    previewItems: [{ listingId: "lst_1", title: "清仓批次", quantity: 10, negotiated: true }],
    hasNegotiated: true,
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
  });
  await page.preview();
  assert.equal(page.data.negotiatedQuoteFailed, true);
  assert.equal(page.data.quote, null);

  await page.fallbackToListingPrice();
  assert.equal(page.data.negotiatedQuoteFailed, false);
  assert.equal(page.data.hasNegotiated, false);
  assert.equal(page.data.selections[0].quotationId, "");
  assert.equal(page.data.quote.id, "q_plain");

  // WeChat address import updates contact draft and auto-previews
  page.importWechatAddress();
  assert.equal(page.data.receiver, "赵收货");
  assert.equal(page.data.phone, "13900139000");
  assert.equal(page.data.address, "浙江省杭州市滨江区网商路99号");
  assert.deepEqual(
    JSON.parse(JSON.stringify(page._storage.get("market.checkout.contact.usr_ck"))),
    { receiver: "赵收货", phone: "13900139000", address: "浙江省杭州市滨江区网商路99号" },
  );

  // onUnload clears pending preview timer so flushed timers do not fire preview
  const beforeCount = previewPayloads.length;
  page.input({ currentTarget: { dataset: { field: "address" } }, detail: { value: "新地址88号" } });
  assert.equal(typeof page._previewTimer, "number");
  page.onUnload();
  assert.equal(page._previewTimer, null);
  page._timers.flushTimers();
  assert.equal(previewPayloads.length, beforeCount, "unloaded page must not fire scheduled preview");
});
