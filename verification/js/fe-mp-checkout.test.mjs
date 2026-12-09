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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("checkout race invariant: switching SHIP -> PICKUP while SHIP preview is in-flight always renders latest PICKUP quote", async () => {
  const calls = [];
  const dShip = createDeferred();
  const dPickup = createDeferred();
  const env = createTxApi({
    command: (name, body) => {
      if (name === "checkout.preview") {
        calls.push(JSON.parse(JSON.stringify(body)));
        return body.delivery.method === "SHIP" ? dShip.promise : dPickup.promise;
      }
      return Promise.resolve({});
    },
  });
  const page = harness.mockPage("checkout", env.api);
  page.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    deliveryMethods: ["SHIP", "PICKUP"],
    allowShip: true,
    allowPickup: true,
    method: "SHIP",
    receiver: "王采购",
    phone: "13800138000",
    address: "杭州市滨江区1号",
  });

  // 1. Start SHIP preview (in-flight, busy=true)
  const pShip = page.preview();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].delivery.method, "SHIP");
  assert.equal(page.data.busy, true);

  // 2. While SHIP preview is still in-flight, buyer switches to PICKUP
  const pPickup = page.pickMethod({ currentTarget: { dataset: { method: "PICKUP" } } });
  assert.equal(page.data.method, "PICKUP");
  assert.equal(calls.length, 2, "switching to PICKUP during in-flight SHIP preview must issue a fresh PICKUP preview");
  assert.equal(calls[1].delivery.method, "PICKUP");

  // 3. PICKUP preview resolves first, then stale SHIP preview resolves late
  dPickup.resolve(
    Object.assign(sampleQuote("q_pickup", 5000, 0), {
      delivery: { method: "PICKUP", receiver: "王采购", phone: "13800138000", address: "到店自提" },
    }),
  );
  await pPickup;
  dShip.resolve(
    Object.assign(sampleQuote("q_ship_stale", 5000, 1500), {
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800138000", address: "杭州市滨江区1号" },
    }),
  );
  await pShip;

  assert.equal(page.data.method, "PICKUP");
  assert.ok(page.data.quote, "latest PICKUP quote must be present");
  assert.equal(page.data.quote.id, "q_pickup", "stale SHIP quote must never overwrite latest PICKUP quote");
  assert.equal(page.data.quote.delivery.method, "PICKUP");
  assert.equal(page.data.quote.freightCents, 0);
  assert.equal(page.data.busy, false);

  // 4. Reverse resolution order: stale PICKUP resolves BEFORE new SHIP resolves -> busy stays true until SHIP resolves
  const dPickup2 = createDeferred();
  const dShip2 = createDeferred();
  let round2Calls = 0;
  const env2 = createTxApi({
    command: (name, body) => {
      if (name === "checkout.preview") {
        round2Calls += 1;
        return body.delivery.method === "PICKUP" ? dPickup2.promise : dShip2.promise;
      }
      return Promise.resolve({});
    },
  });
  const page2 = harness.mockPage("checkout", env2.api);
  page2.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    deliveryMethods: ["SHIP", "PICKUP"],
    method: "PICKUP",
    receiver: "王采购",
    phone: "13800138000",
    address: "杭州市滨江区1号",
  });
  const pOldPickup = page2.preview();
  const pNewShip = page2.pickMethod({ currentTarget: { dataset: { method: "SHIP" } } });
  assert.equal(round2Calls, 2);
  dPickup2.resolve(
    Object.assign(sampleQuote("q_pickup_stale", 5000, 0), {
      delivery: { method: "PICKUP", receiver: "王采购", phone: "13800138000", address: "到店自提" },
    }),
  );
  await pOldPickup;
  assert.equal(page2.data.quote, null, "stale PICKUP must not populate quote while newer SHIP is in-flight");
  assert.equal(page2.data.busy, true, "stale PICKUP finish must not release busy while newer SHIP is in-flight");
  dShip2.resolve(
    Object.assign(sampleQuote("q_ship_fresh", 5000, 1200), {
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800138000", address: "杭州市滨江区1号" },
    }),
  );
  await pNewShip;
  assert.equal(page2.data.quote.id, "q_ship_fresh");
  assert.equal(page2.data.quote.delivery.method, "SHIP");
  assert.equal(page2.data.busy, false);
});

test("checkout race invariant: switching pickup store or clearing address discards stale in-flight preview and stale errors", async () => {
  const calls = [];
  const d1 = createDeferred();
  const d2 = createDeferred();
  const d3 = createDeferred();
  const env = createTxApi({
    command: (name, body) => {
      if (name === "checkout.preview") {
        calls.push(JSON.parse(JSON.stringify(body)));
        if (calls.length === 1) return d1.promise;
        if (calls.length === 2) return d2.promise;
        return d3.promise;
      }
      return Promise.resolve({});
    },
  });
  const page = harness.mockPage("checkout", env.api);
  page.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    deliveryMethods: ["SHIP", "PICKUP"],
    method: "PICKUP",
    pickupPoints: [
      { id: "pp_1", name: "一店", selected: true },
      { id: "pp_2", name: "二店", selected: false },
    ],
    pickupPointId: "pp_1",
    receiver: "王采购",
    phone: "13800138000",
  });

  const p1 = page.preview();
  const p2 = page.selectPickupPoint({ currentTarget: { dataset: { id: "pp_2" } } });
  assert.equal(calls.length, 2, "switching pickup store must not be dropped while previous preview is busy");
  assert.equal(calls[1].pickupPointId, "pp_2");

  // Earlier pp_1 preview fails late while pp_2 is still in-flight -> must NOT clear busy or set error
  d1.reject(new Error("旧门店核价超时"));
  await p1;
  assert.equal(page.data.busy, true, "stale preview error must not clear busy while latest preview is still in-flight");
  assert.equal(page.data.error, "", "stale preview error must not pollute current UI error");

  d2.resolve(
    Object.assign(sampleQuote("q_pp2", 5000, 0), {
      delivery: { method: "PICKUP", pickupPointId: "pp_2", receiver: "王采购", phone: "13800138000", address: "" },
    }),
  );
  await p2;
  assert.equal(page.data.pickupPointId, "pp_2");
  assert.equal(page.data.quote.id, "q_pp2");
  assert.equal(page.data.busy, false);

  // Switch to SHIP, start preview #3, then clear address -> late resolve must NOT resurrect stale quote
  page.setData({ method: "SHIP", address: "滨江区1号", quote: null });
  const p3 = page.preview();
  page.input({ currentTarget: { dataset: { field: "address" } }, detail: { value: "" } });
  assert.equal(page.data.busy, false, "invalidating in-flight preview via input must release busy");
  d3.resolve(sampleQuote("q_cleared_stale", 5000, 800));
  await p3;
  assert.equal(page.data.quote, null, "stale preview must not resurrect after buyer cleared address");
  assert.equal(page.data.busy, false);
});

test("checkout race invariant: stale loadContext retry and post-unload responses do not overwrite fresh state", async () => {
  const req1 = createDeferred();
  const req2 = createDeferred();
  let callIdx = 0;
  const env = createTxApi({
    request: (url) => {
      if (url.startsWith("/api/catalog/")) {
        callIdx += 1;
        return callIdx === 1 ? req1.promise : req2.promise;
      }
      return Promise.resolve({ shopName: "最新店", sellerType: "SELF_OPERATED", pickupPoints: [] });
    },
  });
  const page = harness.mockPage("checkout", env.api);
  page.setData({ selections: [{ listingId: "lst_1", quantity: 5, quotationId: "" }] });

  const load1 = page.loadContext(page.data.selections);
  const load2 = page.retryLoadContext();
  req2.resolve({
    id: "lst_1",
    scene: "WHOLESALE",
    merchantId: "m1",
    merchantName: "最新店",
    sellerType: "SELF_OPERATED",
    title: "最新商品标题",
    unit: "箱",
    priceCents: 1000,
    deliveryMethods: ["SHIP"],
  });
  await load2;
  req1.resolve({
    id: "lst_1",
    scene: "WHOLESALE",
    merchantId: "m1",
    merchantName: "旧店",
    sellerType: "MERCHANT",
    title: "过期商品标题",
    unit: "箱",
    priceCents: 9999,
    deliveryMethods: ["SHIP"],
  });
  await load1;

  assert.equal(page.data.previewItems.length, 1);
  assert.equal(page.data.previewItems[0].title, "最新商品标题");
  assert.equal(page.data.shopName, "最新店");

  // Unload while preview is in-flight -> late preview response is ignored
  const dAfterUnload = createDeferred();
  const envUnload = createTxApi({
    command: () => dAfterUnload.promise,
  });
  const pUnload = harness.mockPage("checkout", envUnload.api);
  pUnload.setData({
    selections: [{ listingId: "lst_1", quantity: 5, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "货品", quantity: 5 }],
    receiver: "王",
    phone: "13800138000",
    address: "滨江1号",
  });
  const pInfl = pUnload.preview();
  pUnload.onUnload();
  dAfterUnload.resolve(sampleQuote("q_after_unload", 5000, 0));
  await pInfl;
  assert.equal(pUnload.data.quote, null, "unloaded page must ignore late preview response");
});

test("checkout race invariant: preview() CART_CHANGED_REPREVIEW reconciles cart and discards superseded cart sync", async () => {
  // 1. Triggering CART_CHANGED_REPREVIEW via page.preview() (not direct syncCartAndRePreview) must call /api/cart & re-preview
  let previewCalls = 0;
  let cartCalls = 0;
  const toasts1 = [];
  const env1 = createTxApi({
    request: async (url) => {
      if (url === "/api/cart") {
        cartCalls += 1;
        return {
          items: [{ listingId: "lst_1", quantity: 5, selected: true }],
          merchantGroups: [{ lines: [{ listingId: "lst_1", title: "商用打包带" }] }],
        };
      }
      return {};
    },
    command: async (name) => {
      if (name === "checkout.preview") {
        previewCalls += 1;
        if (previewCalls === 1) {
          const err = new Error("购物车已变化");
          err.code = "CART_CHANGED_REPREVIEW";
          throw err;
        }
        return sampleQuote("q_reconciled", 2500, 0);
      }
      return {};
    },
  });
  const p1 = harness.mockPage("checkout", env1.api, {
    showToast: (o) => toasts1.push(o.title),
  });
  p1.setData({
    fromCart: true,
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    lastShownQuote: { id: "q_prev", goodsCents: 5000, freightCents: 0, totalCents: 5000 },
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
  });
  await p1.preview();
  assert.equal(cartCalls, 1, "preview() must reach syncCartAndRePreview on CART_CHANGED_REPREVIEW");
  assert.equal(previewCalls, 2);
  assert.equal(p1.data.selections[0].quantity, 5);
  assert.equal(p1.data.quote.id, "q_reconciled");
  assert.equal(p1.data.cartChangeNotice.hasAmountDiff, true);
  assert.equal(p1.data.busy, false);
  assert.equal(toasts1.at(-1), "购物车已变更，请核对后提交");

  // 2. Buyer switches SHIP -> PICKUP while /api/cart is in-flight -> stale cart response must be discarded
  const dCart = createDeferred();
  const dPickup = createDeferred();
  let cmd2Count = 0;
  const env2 = createTxApi({
    request: (url) => (url === "/api/cart" ? dCart.promise : Promise.resolve({})),
    command: (name, body) => {
      if (name === "checkout.preview") {
        cmd2Count += 1;
        if (cmd2Count === 1) {
          const err = new Error("购物车已变化");
          err.code = "CART_CHANGED_REPREVIEW";
          return Promise.reject(err);
        }
        assert.equal(body.delivery.method, "PICKUP");
        return dPickup.promise;
      }
      return Promise.resolve({});
    },
  });
  const p2 = harness.mockPage("checkout", env2.api);
  p2.setData({
    fromCart: true,
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    deliveryMethods: ["SHIP", "PICKUP"],
    method: "SHIP",
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
  });
  const pSync = p2.preview();
  await Promise.resolve();
  await Promise.resolve();
  const pPick = p2.pickMethod({ currentTarget: { dataset: { method: "PICKUP" } } });
  dPickup.resolve(
    Object.assign(sampleQuote("q_pickup_fresh", 5000, 0), {
      delivery: { method: "PICKUP", receiver: "王", phone: "13800138000", address: "到店自提" },
    }),
  );
  await pPick;
  dCart.resolve({
    items: [{ listingId: "lst_1", quantity: 3, selected: true }],
    merchantGroups: [{ lines: [{ listingId: "lst_1", title: "商用打包带" }] }],
  });
  await pSync;
  assert.equal(p2.data.method, "PICKUP");
  assert.equal(p2.data.selections[0].quantity, 10, "superseded /api/cart must not overwrite current selections");
  assert.equal(p2.data.quote.id, "q_pickup_fresh");
  assert.equal(p2.data.cartChangeNotice, null);
  assert.equal(p2.data.busy, false);

  // 3. Buyer clears address during nested re-preview inside syncCartAndRePreview -> no stale quote or cartChangeNotice
  const dNested = createDeferred();
  const toasts3 = [];
  const env3 = createTxApi({
    request: async (url) =>
      url === "/api/cart"
        ? {
            items: [{ listingId: "lst_1", quantity: 6, selected: true }],
            merchantGroups: [{ lines: [{ listingId: "lst_1", title: "商用打包带" }] }],
          }
        : {},
    command: (name) => (name === "checkout.preview" ? dNested.promise : Promise.resolve({})),
  });
  const p3 = harness.mockPage("checkout", env3.api, {
    showToast: (o) => toasts3.push(o.title),
  });
  p3.setData({
    fromCart: true,
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    method: "SHIP",
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
  });
  const pRe = p3.syncCartAndRePreview(null, 0);
  await Promise.resolve();
  await Promise.resolve();
  p3.input({ currentTarget: { dataset: { field: "address" } }, detail: { value: "" } });
  dNested.resolve(sampleQuote("q_nested_stale", 3000, 0));
  await pRe;
  assert.equal(p3.data.quote, null);
  assert.equal(p3.data.cartChangeNotice, null);
  assert.equal(toasts3.length, 0);
  assert.equal(p3.data.busy, false);
});

test("checkout race invariant: submit() with quoteDirty never writes phantom pendingTx or auto-places after interrupt/unload/switch", async () => {
  // Counterexample A: refresh preview (#2) supersedes submit()'s preview (#1), then #1 rejects
  const dA1 = createDeferred();
  const dA2 = createDeferred();
  let placeA = 0;
  let previewA = 0;
  const envA = createTxApi({
    command: (name) => {
      if (name === "order.place") {
        placeA += 1;
        return Promise.resolve({ id: "ord_bad_a" });
      }
      previewA += 1;
      return previewA === 1 ? dA1.promise : dA2.promise;
    },
  });
  const pA = harness.mockPage("checkout", envA.api);
  pA.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
    quote: sampleQuote("q_dirty_a", 5000, 0),
    quoteDirty: true,
  });
  const subA = pA.submit();
  const refA = pA.preview();
  dA1.reject(new Error("旧核价超时"));
  await subA;
  assert.equal(placeA, 0, "interrupted submit() must not call order.place");
  assert.equal(envA.handles.size, 0, "interrupted submit() must not persist phantom pendingTx");
  assert.equal(pA.data.pendingTx, null);
  assert.equal(pA.data.busy, true, "refresh preview #2 still in-flight");
  dA2.resolve(sampleQuote("q_refreshed_a", 5000, 0));
  await refA;
  assert.equal(pA.data.busy, false);

  // Counterexample B: onUnload() fires while submit()'s preview is in-flight
  const dB = createDeferred();
  let placeB = 0;
  const envB = createTxApi({
    command: (name) => {
      if (name === "order.place") {
        placeB += 1;
        return Promise.resolve({ id: "ord_bad_b" });
      }
      return dB.promise;
    },
  });
  const pB = harness.mockPage("checkout", envB.api);
  pB.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
    quote: sampleQuote("q_dirty_b", 5000, 0),
    quoteDirty: true,
  });
  const subB = pB.submit();
  pB.onUnload();
  dB.reject(new Error("断网"));
  await subB;
  assert.equal(placeB, 0, "unloaded submit() must not call order.place");
  assert.equal(envB.handles.size, 0, "unloaded submit() must not persist phantom pendingTx");

  // Counterexample E: buyer switches SHIP -> PICKUP while submit()'s SHIP preview is in-flight and PICKUP quote arrives
  const dEShip = createDeferred();
  const dEPickup = createDeferred();
  let placeE = 0;
  const envE = createTxApi({
    command: (name, body) => {
      if (name === "order.place") {
        placeE += 1;
        return Promise.resolve({ id: "ord_bad_e" });
      }
      return body.delivery.method === "SHIP" ? dEShip.promise : dEPickup.promise;
    },
  });
  const pE = harness.mockPage("checkout", envE.api);
  pE.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "" }],
    previewItems: [{ listingId: "lst_1", title: "商用打包带", quantity: 10 }],
    deliveryMethods: ["SHIP", "PICKUP"],
    method: "SHIP",
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
    quote: sampleQuote("q_dirty_e", 5000, 800),
    quoteDirty: true,
  });
  const subE = pE.submit();
  const pickE = pE.pickMethod({ currentTarget: { dataset: { method: "PICKUP" } } });
  dEPickup.resolve(
    Object.assign(sampleQuote("q_pickup_new", 5000, 0), {
      delivery: { method: "PICKUP", receiver: "王", phone: "13800138000", address: "到店自提" },
    }),
  );
  await pickE;
  dEShip.reject(new Error("旧快递核价失败"));
  await subE;
  assert.equal(placeE, 0, "superseded submit() must NEVER auto-place newly switched PICKUP quote");
  assert.equal(envE.handles.size, 0, "superseded submit() must not save tx handle");
  assert.equal(pE.data.quote.id, "q_pickup_new");
});

test("checkout race invariant: _submitting locks edits, loadContext keeps late method choice, verifyPendingOrder cleans handle after unload", async () => {
  // 1. While order.place is in-flight, pickMethod / selectPickupPoint / fallbackToListingPrice / input are ignored
  const dPlace = createDeferred();
  const env1 = createTxApi({
    command: (name) => (name === "order.place" ? dPlace.promise : Promise.resolve({})),
  });
  const p1 = harness.mockPage("checkout", env1.api);
  p1.setData({
    selections: [{ listingId: "lst_1", quantity: 10, quotationId: "quo_1" }],
    previewItems: [{ listingId: "lst_1", title: "货品", quantity: 10, negotiated: true }],
    deliveryMethods: ["SHIP", "PICKUP"],
    pickupPoints: [
      { id: "pp_1", name: "一店", selected: true },
      { id: "pp_2", name: "二店", selected: false },
    ],
    pickupPointId: "pp_1",
    method: "SHIP",
    receiver: "王",
    phone: "13800138000",
    address: "杭州1号",
    quote: sampleQuote("q_submitting", 5000, 0),
  });
  const pSub = p1.submit();
  await p1.pickMethod({ currentTarget: { dataset: { method: "PICKUP" } } });
  await p1.selectPickupPoint({ currentTarget: { dataset: { id: "pp_2" } } });
  await p1.fallbackToListingPrice();
  p1.input({ currentTarget: { dataset: { field: "address" } }, detail: { value: "篡改地址" } });
  assert.equal(p1.data.method, "SHIP");
  assert.equal(p1.data.pickupPointId, "pp_1");
  assert.equal(p1.data.address, "杭州1号");
  assert.equal(p1.data.quote.id, "q_submitting");
  dPlace.resolve({ id: "ord_done_1" });
  await pSub;

  // 2. loadContext reads current method AFTER /api/shops/... resolves so buyer's in-flight switch is preserved
  const dShop = createDeferred();
  const env2 = createTxApi({
    request: (url) => {
      if (url.startsWith("/api/catalog/")) {
        return Promise.resolve({
          id: "lst_1",
          scene: "WHOLESALE",
          merchantId: "m1",
          merchantName: "好店",
          sellerType: "SELF_OPERATED",
          title: "货品",
          unit: "件",
          priceCents: 1000,
          deliveryMethods: ["SHIP", "PICKUP"],
        });
      }
      if (url.startsWith("/api/shops/")) {
        return dShop.promise;
      }
      return Promise.resolve({});
    },
  });
  const p2 = harness.mockPage("checkout", env2.api);
  p2.setData({ selections: [{ listingId: "lst_1", quantity: 2, quotationId: "" }], method: "SHIP" });
  const pLoad = p2.loadContext(p2.data.selections);
  await Promise.resolve();
  await Promise.resolve();
  p2.setData({ method: "PICKUP" });
  dShop.resolve({ shopName: "好店", sellerType: "SELF_OPERATED", pickupPoints: [] });
  await pLoad;
  assert.equal(p2.data.method, "PICKUP", "loadContext must preserve buyer method switched during shop fetch");

  // 3. verifyPendingOrder after onUnload still cleans COMMITTED handle & draft storage without navigating
  const dRec = createDeferred();
  const env3 = createTxApi({
    queryCommandReceipt: () => dRec.promise,
  });
  const saved3 = env3.api.saveTxHandle({
    userId: "usr_ck",
    command: "order.place",
    key: "k_unload_ok",
    quoteId: "q_unload_ok",
  });
  const p3 = harness.mockPage("checkout", env3.api);
  p3._storage.set("market.checkout.selections", [{ listingId: "lst_1", quantity: 1 }]);
  p3.setData({ pendingTx: saved3 });
  const pVer = p3.verifyPendingOrder();
  p3.onUnload();
  dRec.resolve({ status: "COMMITTED", resultId: "ord_unloaded" });
  await pVer;
  assert.equal(env3.handles.size, 0, "COMMITTED handle must still be removed after unload");
  assert.equal(p3._storage.has("market.checkout.selections"), false, "checkout draft must still be cleared");
  assert.equal(p3._navCalls.length, 0, "unloaded page must not navigate");
});

test("#408 & #413 checkout detects delivery conflict, skips preview, blocks submit, and enforces maxlength", async () => {
  const wxml = fs.readFileSync(
    path.join(miniRoot, "pages", "checkout", "index.wxml"),
    "utf8",
  );
  assert.match(wxml, /所选商品配送方式冲突（仅快递与仅自提不可合单），请返回进货单分批勾选结算/);
  assert.match(wxml, /data-field="receiver"[^>]*maxlength="80"/);
  assert.match(wxml, /data-field="phone"[^>]*maxlength="40"/);
  assert.match(wxml, /data-field="address"[^>]*maxlength="500"/);

  let previewCalls = 0;
  let placeCalls = 0;
  const page = harness.mockPage("checkout", {
    request: async (url) => {
      if (url === "/api/catalog/off_ship") {
        return {
          id: "off_ship",
          scene: "WHOLESALE",
          merchantId: "mer_1",
          merchantName: "同店商贸",
          title: "仅快递商品",
          priceCents: 1000,
          unit: "件",
          deliveryMethods: ["SHIP"],
        };
      }
      if (url === "/api/catalog/off_pickup") {
        return {
          id: "off_pickup",
          scene: "WHOLESALE",
          merchantId: "mer_1",
          merchantName: "同店商贸",
          title: "仅自提商品",
          priceCents: 2000,
          unit: "件",
          deliveryMethods: ["PICKUP"],
        };
      }
      if (url === "/api/shops/mer_1") {
        return { merchantId: "mer_1", shopName: "同店商贸", sellerType: "SELF_OPERATED" };
      }
      throw new Error("Unexpected url " + url);
    },
    command: async (name) => {
      if (name === "checkout.preview") previewCalls += 1;
      if (name === "order.place") placeCalls += 1;
      return sampleQuote();
    },
  });
  page._storage.set("market.checkout.fromCart", true);
  page._storage.set("market.checkout.selections", [
    { listingId: "off_ship", quantity: 2, quotationId: "" },
    { listingId: "off_pickup", quantity: 2, quotationId: "" },
  ]);
  page.setData({ receiver: "张三", phone: "13800138000", address: "杭州市西湖区" });

  await page.loadContext([
    { listingId: "off_ship", quantity: 2, quotationId: "" },
    { listingId: "off_pickup", quantity: 2, quotationId: "" },
  ]);

  assert.equal(page.data.deliveryConflict, true);
  assert.deepEqual(Array.from(page.data.deliveryMethods), []);
  assert.equal(page.data.allowShip, false);
  assert.equal(page.data.allowPickup, false);
  assert.equal(previewCalls, 0, "deliveryConflict must skip auto checkout.preview");

  await page.preview();
  await page.submit();
  assert.equal(previewCalls, 0, "explicit preview must stay blocked on deliveryConflict");
  assert.equal(placeCalls, 0, "submit must stay blocked on deliveryConflict");
});

