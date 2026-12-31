import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadPage(relPath) {
  const fullPath = path.join(MP_ROOT, relPath);
  const origPage = globalThis.Page;
  let captured = null;
  globalThis.Page = (def) => {
    captured = def;
  };
  delete require.cache[fullPath];
  try {
    require(fullPath);
  } finally {
    if (origPage === undefined) delete globalThis.Page;
    else globalThis.Page = origPage;
  }
  const setDataCalls = [];
  const instance = {
    ...captured,
    data: structuredClone(captured.data),
    setData(patch) {
      setDataCalls.push(patch);
      Object.assign(this.data, patch);
    },
  };
  return { instance, setDataCalls, cleanup: () => delete require.cache[fullPath] };
}

test("M1: app.json preloadRule maps tabBar pages to valid subpackages", () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(MP_ROOT, "app.json"), "utf8"));
  const validTargets = new Set(appJson.subpackages.flatMap((s) => [s.name, s.root]));
  assert.deepEqual(appJson.preloadRule["pages/home/index"].packages, ["catalog"]);
  assert.deepEqual(appJson.preloadRule["pages/category/index"].packages, ["catalog"]);
  assert.deepEqual(appJson.preloadRule["pages/cart/index"].packages, ["trade"]);
  assert.deepEqual(appJson.preloadRule["pages/orders/index"].packages, ["trade"]);
  assert.deepEqual(appJson.preloadRule["pages/mine/index"].packages, ["service"]);
  for (const [page, rule] of Object.entries(appJson.preloadRule)) {
    assert.ok(appJson.pages.includes(page), `preload source missing: ${page}`);
    for (const pkg of rule.packages) {
      assert.ok(validTargets.has(pkg), `unknown preload package: ${pkg}`);
    }
  }
});

test("M2: detail page clears loading before /api/shops resolves and ignores stale listing", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const origRequest = api.request;
  const origSession = api.session;
  const origWx = globalThis.wx;
  let resolveShop;
  const shopDeferred = new Promise((r) => {
    resolveShop = r;
  });
  globalThis.wx = {
    getStorageSync: () => undefined,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    setNavigationBarTitle: () => {},
  };
  const { instance, setDataCalls, cleanup } = loadPage("subpackages/catalog/pages/detail/index.js");
  try {
    api.session = () => null;
    api.request = async (p) => {
      if (p === "/api/categories") return [];
      if (p === "/api/catalog/lst_1") {
        return {
          id: "lst_1",
          scene: "WHOLESALE",
          title: "测试胶带",
          merchantId: "m_1",
          availability: "AVAILABLE",
          available: 50,
          minOrderQty: 1,
          purchaseStep: 1,
          priceCents: 1200,
          unit: "卷",
          tiers: [{ threshold: 1, unitPriceCents: 1200 }],
        };
      }
      if (p === "/api/shops/m_1") return shopDeferred;
      return {};
    };
    instance.setData({ id: "lst_1" });
    setDataCalls.length = 0;
    const loadPromise = instance.loadDetail("lst_1");
    await new Promise((r) => setTimeout(r, 15));
    // Skeleton already cleared BEFORE shop request resolved
    assert.equal(instance.data.loading, false);
    assert.equal(instance.data.taxPolicySummary, "");
    resolveShop({
      taxPolicy: {
        priceTaxInclusive: true,
        supportedInvoiceTypes: ["NORMAL"],
        freightInvoicable: true,
        issueLeadDays: 3,
      },
    });
    await loadPromise;
    assert.ok(instance.data.taxPolicySummary.includes("增值税普票"));
  } finally {
    api.request = origRequest;
    api.session = origSession;
    globalThis.wx = origWx;
    cleanup();
  }
});

test("M3: api.js deduplicates concurrent public GETs, caches by TTL, and honors forceRefresh/clearSession", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const mpConfig = require(path.join(MP_ROOT, "config.js"));
  const origBase = mpConfig.apiBase;
  const origWx = globalThis.wx;
  const origDateNow = Date.now;
  let now = 1_700_000_000_000;
  let calls = 0;
  let pendingSuccess = [];
  Date.now = () => now;
  mpConfig.apiBase = "https://example.test";
  globalThis.wx = {
    getStorageSync: () => null,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    request(opts) {
      calls += 1;
      pendingSuccess.push(() => opts.success({ statusCode: 200, data: { data: { call: calls } } }));
    },
  };
  try {
    api.clearSession();
    const p1 = api.portalHome();
    const p2 = api.portalHome();
    assert.equal(calls, 1, "concurrent portalHome should share 1 request");
    pendingSuccess.shift()();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepEqual(r1, r2);
    // Within 30s TTL: cache hit
    const rCached = await api.portalHome();
    assert.equal(calls, 1, "settled portalHome within TTL should hit cache");
    assert.deepEqual(rCached, r1);
    // forceRefresh bypasses TTL cache
    const pForce = api.portalHome({ forceRefresh: true });
    assert.equal(calls, 2, "forceRefresh must bypass cache");
    pendingSuccess.shift()();
    const rForce = await pForce;
    assert.deepEqual(rForce, { call: 2 });
    // clearSession invalidates cache
    api.clearSession();
    const pAfterClear = api.portalHome();
    assert.equal(calls, 3, "clearSession must invalidate cache");
    pendingSuccess.shift()();
    await pAfterClear;
    // Past 30s TTL: expires and fetches fresh
    now += 31_000;
    const pExpired = api.portalHome();
    assert.equal(calls, 4, "expired TTL must trigger fresh request");
    pendingSuccess.shift()();
    await pExpired;
  } finally {
    Date.now = origDateNow;
    mpConfig.apiBase = origBase;
    globalThis.wx = origWx;
  }
});

test("M3: home onShow batches state into single setData; category launches meta & catalog in parallel", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const origRequest = api.request;
  const origPortalHome = api.portalHome;
  const origSession = api.session;
  const origWx = globalThis.wx;
  globalThis.wx = {
    getStorageSync: () => undefined,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    removeTabBarBadge: () => {},
    setTabBarBadge: () => {},
  };
  const home = loadPage("pages/home/index.js");
  const cat = loadPage("pages/category/index.js");
  try {
    api.session = () => null;
    home.instance._flashEndsAtEpochMs = Date.now() + 60000;
    home.setDataCalls.length = 0;
    home.instance.onShow();
    assert.equal(home.setDataCalls.length, 1);
    assert.ok(home.setDataCalls[0].flashRemainMs > 0);

    const started = [];
    let releaseMeta;
    api.portalHome = () => {
      started.push("portalHome");
      return new Promise((r) => {
        releaseMeta = r;
      });
    };
    api.request = async (p) => {
      started.push(p);
      return { items: [], nextCursor: "" };
    };
    const metaPromise = cat.instance.loadMetaAndCatalog("", "");
    assert.ok(started.includes("portalHome"));
    assert.ok(started.some((x) => x.startsWith("/api/catalog?")));
    releaseMeta({ kingkongCategories: [] });
    await metaPromise;
  } finally {
    api.request = origRequest;
    api.portalHome = origPortalHome;
    api.session = origSession;
    globalThis.wx = origWx;
    home.cleanup();
    cat.cleanup();
  }
});

test("M4: orders page omits duplicate orders key and cart uses path-level setData on image error", () => {
  const orders = loadPage("pages/orders/index.js");
  const cart = loadPage("pages/cart/index.js");
  try {
    assert.equal("orders" in orders.instance.data, false);
    assert.ok(Array.isArray(orders.instance.data.items));
    const ordersWxml = fs.readFileSync(path.join(MP_ROOT, "pages/orders/index.wxml"), "utf8");
    assert.ok(!ordersWxml.includes("orders.length"));
    assert.ok(!ordersWxml.includes('wx:for="{{orders}}"'));

    cart.instance.data.groups = [
      {
        merchantId: "m1",
        lines: [{ listingId: "lst_bad", thumb: "https://broken.img/1.png", fallbackThumb: "/assets/fb.png" }],
      },
    ];
    cart.instance.data.invalidLines = [];
    cart.setDataCalls.length = 0;
    cart.instance.onLineImgError({ currentTarget: { dataset: { id: "lst_bad" } } });
    assert.deepEqual(cart.setDataCalls, [{ "groups[0].lines[0].thumb": "/assets/fb.png" }]);
  } finally {
    orders.cleanup();
    cart.cleanup();
  }
});

test("M5: long-list product thumbnail images enable lazy-load", () => {
  const files = [
    "pages/orders/index.wxml",
    "pages/cart/index.wxml",
    "pages/mine/index.wxml",
    "subpackages/catalog/pages/clearance/index.wxml",
    "subpackages/service/pages/aftersales/index.wxml",
    "subpackages/trade/pages/checkout/index.wxml",
    "subpackages/trade/pages/order/index.wxml",
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(MP_ROOT, rel), "utf8");
    assert.ok(content.includes('lazy-load="true"'), `missing lazy-load in ${rel}`);
  }
});

test("M3 race guard: slow initial catalog & late portalHome never overwrite user category switch and re-decorate categoryText", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const origRequest = api.request;
  const origPortalHome = api.portalHome;
  const origSession = api.session;
  const origWx = globalThis.wx;
  globalThis.wx = {
    getStorageSync: () => undefined,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    removeTabBarBadge: () => {},
    setTabBarBadge: () => {},
  };
  const cat = loadPage("pages/category/index.js");
  try {
    api.session = () => null;
    let releaseMeta;
    let releaseSlowAll;
    let releaseFastOffice;
    api.portalHome = () =>
      new Promise((r) => {
        releaseMeta = r;
      });
    api.request = (url) => {
      if (url.includes("category=OFFICE")) {
        return new Promise((r) => {
          releaseFastOffice = r;
        });
      }
      return new Promise((r) => {
        releaseSlowAll = r;
      });
    };

    const metaRun = cat.instance.loadMetaAndCatalog("", "");
    // User switches to OFFICE before initial requests settle
    const officeRun = cat.instance.onPickCategory({
      currentTarget: {
        dataset: { code: "OFFICE", name: "办公文具", domId: "cat_side_OFFICE" },
      },
    });

    // OFFICE catalog returns FIRST with empty names
    releaseFastOffice({
      items: [
        {
          id: "lst_office_1",
          scene: "WHOLESALE",
          title: "A4 打印纸",
          category: "CUSTOM_PAPER",
          priceCents: 2200,
          minOrderQty: 1,
          available: 100,
          availability: "AVAILABLE",
        },
      ],
      nextCursor: "",
    });
    await officeRun;
    assert.equal(cat.instance.data.items.length, 1);
    assert.equal(cat.instance.data.items[0].id, "lst_office_1");

    // Stale initial catalog returns LATER — must be ignored!
    releaseSlowAll({
      items: [
        {
          id: "lst_stale_all",
          scene: "WHOLESALE",
          title: "陈旧全量商品",
          category: "GENERAL",
          priceCents: 900,
          minOrderQty: 1,
          available: 10,
          availability: "AVAILABLE",
        },
      ],
      nextCursor: "",
    });

    // Late portalHome resolves with Chinese name for CUSTOM_PAPER — must NOT reset activeCategoryCode,
    // and MUST re-decorate existing items' categoryText
    releaseMeta({
      kingkongCategories: [
        { code: "OFFICE", name: "办公文具", listingCount: 1 },
        { code: "CUSTOM_PAPER", name: "复印用纸", listingCount: 1 },
      ],
    });
    await metaRun;

    assert.equal(cat.instance.data.activeCategoryCode, "OFFICE");
    assert.equal(cat.instance.data.items.length, 1);
    assert.equal(cat.instance.data.items[0].id, "lst_office_1");
    assert.equal(cat.instance.data.items[0].categoryText, "复印用纸");
  } finally {
    api.request = origRequest;
    api.portalHome = origPortalHome;
    api.session = origSession;
    globalThis.wx = origWx;
    cat.cleanup();
  }
});

test("PR-C2: jf-icon caches SVG data URI and avoids duplicate setData on attach", () => {
  const fullPath = path.join(MP_ROOT, "components/jf-icon/index.js");
  const origComponent = globalThis.Component;
  let compDef = null;
  globalThis.Component = (def) => {
    compDef = def;
  };
  delete require.cache[fullPath];
  try {
    require(fullPath);
  } finally {
    if (origComponent === undefined) delete globalThis.Component;
    else globalThis.Component = origComponent;
  }
  const calls = [];
  const ctx = {
    data: { name: "cart", size: "32rpx", color: "#F35B14", src: "", sizeStyle: "" },
    setData(patch) {
      calls.push(patch);
      Object.assign(this.data, patch);
    },
  };
  compDef.observers["name, color, size"].call(ctx, "cart", "#F35B14", "32rpx");
  assert.equal(calls.length, 1);
  const firstSrc = ctx.data.src;
  assert.ok(firstSrc.startsWith("data:image/svg+xml;base64,"));
  // Repeating observer with identical values is a no-op
  compDef.observers["name, color, size"].call(ctx, "cart", "#F35B14", "32rpx");
  assert.equal(calls.length, 1);
  // attached() skips setData when src is already populated by observer
  compDef.lifetimes.attached.call(ctx);
  assert.equal(calls.length, 1);
  // Second instance gets exact cached string reference
  const ctx2 = {
    data: { name: "cart", size: "32rpx", color: "#F35B14", src: "", sizeStyle: "" },
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  compDef.lifetimes.attached.call(ctx2);
  assert.equal(ctx2.data.src, firstSrc);
  const srcCode = fs.readFileSync(fullPath, "utf8");
  assert.ok(srcCode.includes("ICON_SRC_CACHE"));
  assert.ok(srcCode.includes("ICON_SRC_CACHE_MAX = 200"));
  delete require.cache[fullPath];
});

test("PR-C2: prefetchOrderMedia limits concurrent downloads to 5", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const format = require(path.join(MP_ROOT, "utils/format.js"));
  const origDownload = api.downloadOrderMedia;
  let active = 0;
  let maxActive = 0;
  api.downloadOrderMedia = async (orderId, evidenceId) => {
    active += 1;
    if (active > maxActive) maxActive = active;
    await new Promise((r) => setTimeout(r, 10));
    active -= 1;
    return `wxfile://tmp/${orderId}_${evidenceId}.jpg`;
  };
  try {
    const entries = Array.from({ length: 12 }, (_, i) => ({
      orderId: "ord_pool",
      evidenceId: `ev_${i}`,
    }));
    const res = await format.prefetchOrderMedia(entries);
    assert.equal(Object.keys(res).length, 12);
    assert.ok(maxActive <= 5, `expected concurrency <= 5, got ${maxActive}`);
    assert.ok(maxActive >= 2, `expected parallel worker pool, got ${maxActive}`);
  } finally {
    api.downloadOrderMedia = origDownload;
  }
});

test("PR-C2: order detail fetches in parallel and skips vouchers for non-BANK payments", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const origRequest = api.request;
  const origAll = api.all;
  const origSession = api.session;
  const origWx = globalThis.wx;
  const started = [];
  const allViews = [];
  let releaseOrder;
  const orderGate = new Promise((r) => {
    releaseOrder = r;
  });
  globalThis.wx = {
    getStorageSync: () => undefined,
    setStorageSync: () => {},
    removeStorageSync: () => {},
  };
  const orderPage = loadPage("subpackages/trade/pages/order/index.js");
  try {
    api.session = () => ({ token: "tok_1", userId: "usr_1" });
    api.request = (p) => {
      started.push(p);
      if (p === "/api/resources/orders/ord_wx") return orderGate;
      return Promise.resolve({});
    };
    api.all = async (view) => {
      allViews.push(view);
      if (view === "payments") return [{ id: "pay_1", orderId: "ord_wx", channel: "WECHAT" }];
      return [];
    };
    orderPage.instance.setData({ orderId: "ord_wx" });
    const p = orderPage.instance.loadOrder();
    assert.ok(started.includes("/api/resources/orders/ord_wx"));
    assert.ok(allViews.includes("shipments"), "shipments must start in parallel with order");
    assert.ok(allViews.includes("payments"), "payments must start in parallel with order");
    releaseOrder({
      id: "ord_wx",
      state: "ACTIVE",
      paymentState: "PAID",
      scene: "WHOLESALE",
      totalCents: 5000,
      lines: [],
    });
    await p;
    assert.equal(allViews.includes("vouchers"), false, "non-BANK order must skip vouchers query");

    allViews.length = 0;
    api.request = async (p) => {
      if (p === "/api/resources/orders/ord_bank") {
        return { id: "ord_bank", state: "PENDING_PAYMENT", scene: "WHOLESALE", totalCents: 300000, lines: [] };
      }
      return {};
    };
    api.all = async (view) => {
      allViews.push(view);
      if (view === "payments") return [{ id: "pay_2", orderId: "ord_bank", channel: "BANK" }];
      return [];
    };
    orderPage.instance.setData({ orderId: "ord_bank" });
    await orderPage.instance.loadOrder();
    assert.equal(allViews.includes("vouchers"), true, "BANK order must load vouchers");
  } finally {
    orderPage.instance.clearCountdownTimer();
    api.request = origRequest;
    api.all = origAll;
    api.session = origSession;
    globalThis.wx = origWx;
    orderPage.cleanup();
  }
});

test("PR-C2: home pauses flashCountDown onHide and resumes onShow", () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const origSession = api.session;
  const origWx = globalThis.wx;
  const events = [];
  globalThis.wx = {
    getStorageSync: () => undefined,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    removeTabBarBadge: () => {},
    setTabBarBadge: () => {},
  };
  const home = loadPage("pages/home/index.js");
  try {
    api.session = () => null;
    home.instance.selectComponent = (sel) =>
      sel === "#flashCountDown"
        ? {
            pause: () => events.push("pause"),
            start: () => events.push("start"),
          }
        : null;
    home.instance._flashEndsAtEpochMs = Date.now() + 60000;
    home.instance.onHide();
    assert.deepEqual(events, ["pause"]);
    home.instance.onShow();
    assert.deepEqual(events, ["pause", "start"]);
    const wxml = fs.readFileSync(path.join(MP_ROOT, "pages/home/index.wxml"), "utf8");
    assert.ok(wxml.includes('id="flashCountDown"'));
  } finally {
    api.session = origSession;
    globalThis.wx = origWx;
    home.cleanup();
  }
});

test("PR-C2 regression: forceRefresh prevents slow stale inflight GET from overwriting cache", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const mpConfig = require(path.join(MP_ROOT, "config.js"));
  const origBase = mpConfig.apiBase;
  const origWx = globalThis.wx;
  const origDateNow = Date.now;
  let now = 1_700_000_100_000;
  const callbacks = [];
  Date.now = () => now;
  mpConfig.apiBase = "https://example.test";
  globalThis.wx = {
    getStorageSync: () => null,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    request(opts) {
      callbacks.push(opts);
    },
  };
  try {
    api.clearSession();
    // R1 starts normally (version 0)
    const r1 = api.portalHome();
    assert.equal(callbacks.length, 1);
    // R2 starts with forceRefresh (version 1) while R1 is still in flight
    const r2 = api.portalHome({ forceRefresh: true });
    assert.equal(callbacks.length, 2, "forceRefresh must bypass inflight R1");
    // R3 normal call during R2 should coalesce onto R2, not R1
    const r3 = api.portalHome();
    assert.equal(callbacks.length, 2, "concurrent normal call must share forceRefresh R2");
    // R2 resolves first with fresh v2
    callbacks[1].success({ statusCode: 200, data: { data: { v: 2 } } });
    assert.deepEqual(await r2, { v: 2 });
    assert.deepEqual(await r3, { v: 2 });
    // Slower R1 resolves later with stale v1 and must NOT overwrite cache
    callbacks[0].success({ statusCode: 200, data: { data: { v: 1 } } });
    assert.deepEqual(await r1, { v: 1 });
    // Subsequent TTL read must still return fresh v2
    const cached = await api.portalHome();
    assert.deepEqual(cached, { v: 2 });
    assert.equal(callbacks.length, 2);
  } finally {
    Date.now = origDateNow;
    mpConfig.apiBase = origBase;
    globalThis.wx = origWx;
  }
});

test("PR-C2 regression: HTTP 503 degraded /api/health resolves without entering TTL cache", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const mpConfig = require(path.join(MP_ROOT, "config.js"));
  const origBase = mpConfig.apiBase;
  const origWx = globalThis.wx;
  const origDateNow = Date.now;
  let now = 1_700_000_200_000;
  let calls = 0;
  Date.now = () => now;
  mpConfig.apiBase = "https://example.test";
  globalThis.wx = {
    getStorageSync: () => null,
    setStorageSync: () => {},
    removeStorageSync: () => {},
    request(opts) {
      calls += 1;
      if (calls === 1) {
        opts.success({
          statusCode: 503,
          data: { data: { status: "DOWN", enabledScenes: ["WHOLESALE"] } },
        });
      } else {
        opts.success({
          statusCode: 200,
          data: { data: { status: "UP", enabledScenes: ["WHOLESALE", "CLEARANCE"] } },
        });
      }
    },
  };
  try {
    api.clearSession();
    const first = await api.request("/api/health");
    assert.equal(first.status, "DOWN");
    assert.equal(calls, 1);
    // Still inside 60s TTL, but 503 must NOT have been cached
    const second = await api.request("/api/health");
    assert.equal(second.status, "UP");
    assert.equal(calls, 2);
    // 200 response SHOULD be cached inside TTL
    const third = await api.request("/api/health");
    assert.equal(third.status, "UP");
    assert.equal(calls, 2);
  } finally {
    Date.now = origDateNow;
    mpConfig.apiBase = origBase;
    globalThis.wx = origWx;
  }
});

test("PR-C2 regression: mine refreshHealthAndData discards private data on logout/401 race and refilters disabled frequentScene", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const origRequest = api.request;
  const origDashboard = api.buyerDashboard;
  const origSession = api.session;
  const origWx = globalThis.wx;
  const storage = new Map();
  globalThis.wx = {
    getStorageSync: (k) => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: (k) => storage.delete(k),
    removeTabBarBadge: () => {},
    setTabBarBadge: () => {},
    showToast: () => {},
  };
  const mine = loadPage("pages/mine/index.js");
  try {
    // Case 1: logout while requests are in flight must not write back private data
    let currentSession = { token: "tok_a", userId: "usr_a" };
    api.session = () => currentSession;
    let releaseMe;
    let releaseFav;
    api.request = (p) => {
      if (p === "/api/health") return Promise.resolve({ enabledScenes: ["WHOLESALE", "CLEARANCE"] });
      if (p === "/api/me") return new Promise((r) => { releaseMe = r; });
      if (p === "/api/frequent-items?limit=20") {
        return Promise.resolve({ items: [{ listingId: "lst_w1", title: "批发纸", scene: "WHOLESALE", available: 10 }] });
      }
      if (p === "/api/buyer/favorites") return new Promise((r) => { releaseFav = r; });
      return Promise.resolve({});
    };
    api.buyerDashboard = async () => ({ pendingPay: 7 });

    mine.instance.onLoad();
    const runLogout = mine.instance.refreshHealthAndData();
    // Simulate user logout mid-flight
    currentSession = null;
    mine.instance.syncSessionSnapshot();
    releaseMe({ id: "usr_a", login: "secret_user", phone: "13800001111" });
    releaseFav({ items: [{ listingId: "fav_1", title: "收藏品" }], staleListingIds: [] });
    await runLogout;

    assert.equal(mine.instance.data.loggedIn, false);
    assert.equal(mine.instance.data.loading, false);
    assert.equal(mine.instance.data.frequentLoading, false);
    assert.equal(mine.instance.data.favoriteLoading, false);
    assert.equal(mine.instance.data.rawLogin, "");
    assert.equal(mine.instance.data.phone, "");
    assert.equal(mine.instance.data.dashboard.pendingPay, 0);
    assert.equal(mine.instance.data.frequentItems.length, 0);
    assert.equal(mine.instance.data.favoriteItems.length, 0);
    assert.equal(mine.instance._allFrequentItems.length, 0);

    // Case 2: 401 session expiry on another request still applies health capability patch and clears private state
    currentSession = { token: "tok_b", userId: "usr_b" };
    mine.instance.setData({ loggedIn: true, frequentScene: "CLEARANCE", clearanceEnabled: true });
    api.request = (p) => {
      if (p === "/api/health") {
        return Promise.resolve({ enabledScenes: ["WHOLESALE"] });
      }
      if (p === "/api/me") {
        return Promise.resolve({ id: "usr_b", login: "buyer_b", phone: "13900002222" });
      }
      if (p === "/api/frequent-items?limit=20") {
        currentSession = null; // simulate maybeClearSessionOn401
        return Promise.reject(Object.assign(new Error("unauth"), { loginRequired: true }));
      }
      if (p === "/api/buyer/favorites") {
        return Promise.resolve({ items: [{ listingId: "fav_b", title: "不应回写" }], staleListingIds: [] });
      }
      return Promise.resolve({});
    };
    api.buyerDashboard = async () => ({ pendingPay: 3 });
    await mine.instance.refreshHealthAndData();

    assert.equal(mine.instance.data.loggedIn, false);
    assert.equal(mine.instance.data.loading, false);
    assert.equal(mine.instance.data.frequentLoading, false);
    assert.equal(mine.instance.data.favoriteLoading, false);
    assert.equal(mine.instance.data.clearanceEnabled, false, "health capability patch must not be dropped on expiry");
    assert.equal(mine.instance.data.frequentScene, "");
    assert.equal(mine.instance.data.rawLogin, "");
    assert.equal(mine.instance.data.phone, "");
    assert.equal(mine.instance.data.maskedPhone, "");
    assert.equal(mine.instance.data.dashboard.pendingPay, 0);
    assert.equal(mine.instance.data.frequentItems.length, 0);
    assert.equal(mine.instance.data.favoriteItems.length, 0);
    assert.equal(mine.instance._allFrequentItems.length, 0);

    // Case 3: clearanceEnabled flips false during active batch while frequentScene is CLEARANCE
    currentSession = { token: "tok_c", userId: "usr_c" };
    mine.instance.setData({ loggedIn: true, frequentScene: "CLEARANCE", clearanceEnabled: true });
    api.request = (p) => {
      if (p === "/api/health") {
        return Promise.resolve({ enabledScenes: ["WHOLESALE"] });
      }
      if (p === "/api/me") return Promise.resolve({ id: "usr_c", login: "buyer_c", phone: "" });
      if (p === "/api/frequent-items?limit=20") {
        return Promise.resolve({
          items: [
            { listingId: "lst_w", title: "批发件", scene: "WHOLESALE", available: 10 },
            { listingId: "lst_c", title: "清仓件", scene: "CLEARANCE", available: 5 },
          ],
        });
      }
      if (p === "/api/buyer/favorites") return Promise.resolve({ items: [], staleListingIds: [] });
      return Promise.resolve({});
    };
    api.buyerDashboard = async () => ({ pendingPay: 1 });
    await mine.instance.refreshHealthAndData();

    assert.equal(mine.instance.data.clearanceEnabled, false);
    assert.equal(mine.instance.data.frequentScene, "");
    assert.equal(mine.instance.data.frequentItems.length, 2, "must refilter frequentItems using final frequentScene");
    assert.equal(mine.instance.data.frequentPreviewItems.length, 2);

    // Case 4: 401 loginRequired on /api/me while local session is NOT cleared must clear private data and set loggedIn: false
    currentSession = { token: "tok_d", userId: "usr_d" };
    mine.instance._sessionToken = "tok_d";
    mine.instance.setData({
      loggedIn: true,
      clearanceEnabled: true,
      rawLogin: "buyer_d",
      accountDisplayName: "Buyer D",
      phone: "13600004444",
      maskedPhone: "136****4444",
      pwdLogin: "buyer_d",
      accountLogin: "buyer_d",
      dashboard: { pendingPay: 9, pendingReceivePickup: 2, pendingQuotesAppts: 1, invoiceCount: 4 },
      frequentItems: [{ listingId: "old_f" }],
      frequentPreviewItems: [{ listingId: "old_f" }],
      favoriteItems: [{ listingId: "old_fav" }],
    });
    api.request = (p) => {
      if (p === "/api/health") return Promise.resolve({ enabledScenes: ["WHOLESALE"] });
      if (p === "/api/me") return Promise.reject(Object.assign(new Error("expired"), { loginRequired: true }));
      if (p === "/api/frequent-items?limit=20") return Promise.resolve({ items: [{ listingId: "lst_d", title: "D", scene: "WHOLESALE", available: 5 }] });
      if (p === "/api/buyer/favorites") return Promise.resolve({ items: [{ listingId: "fav_d", title: "D" }], staleListingIds: [] });
      return Promise.resolve({});
    };
    api.buyerDashboard = async () => ({ pendingPay: 5 });
    await mine.instance.refreshHealthAndData();

    assert.equal(mine.instance.data.loggedIn, false);
    assert.equal(mine.instance.data.clearanceEnabled, false);
    assert.equal(mine.instance.data.loading, false);
    assert.equal(mine.instance.data.frequentLoading, false);
    assert.equal(mine.instance.data.favoriteLoading, false);
    assert.equal(mine.instance.data.rawLogin, "");
    assert.equal(mine.instance.data.accountDisplayName, "企业采购会员");
    assert.equal(mine.instance.data.phone, "");
    assert.equal(mine.instance.data.maskedPhone, "");
    assert.equal(mine.instance.data.pwdLogin, "");
    assert.equal(mine.instance.data.accountLogin, "");
    assert.equal(mine.instance.data.dashboard.pendingPay, 0);
    assert.equal(mine.instance.data.frequentItems.length, 0);
    assert.equal(mine.instance.data.frequentPreviewItems.length, 0);
    assert.equal(mine.instance.data.favoriteItems.length, 0);
    assert.equal(mine.instance._sessionToken, "");

    // Case 5: cross-account switch mid-flight (without prior syncSessionSnapshot) clears old account private fields
    currentSession = { token: "tok_acc1", userId: "usr_acc1" };
    mine.instance._sessionToken = "tok_acc1";
    mine.instance.setData({
      loggedIn: true,
      rawLogin: "account_one",
      accountDisplayName: "Account One",
      phone: "13500001111",
      maskedPhone: "135****1111",
      dashboard: { pendingPay: 6, pendingReceivePickup: 0, pendingQuotesAppts: 0, invoiceCount: 0 },
      frequentItems: [{ listingId: "acc1_freq" }],
      frequentPreviewItems: [{ listingId: "acc1_freq" }],
      favoriteItems: [{ listingId: "acc1_fav" }],
    });
    api.request = (p) => {
      if (p === "/api/health") return Promise.resolve({ enabledScenes: ["WHOLESALE", "CLEARANCE"] });
      if (p === "/api/me") {
        currentSession = { token: "tok_acc2", userId: "usr_acc2" };
        return Promise.resolve({ id: "usr_acc1", login: "account_one", phone: "13500001111" });
      }
      if (p === "/api/frequent-items?limit=20") return Promise.resolve({ items: [] });
      if (p === "/api/buyer/favorites") return Promise.resolve({ items: [], staleListingIds: [] });
      return Promise.resolve({});
    };
    api.buyerDashboard = async () => ({ pendingPay: 2 });
    await mine.instance.refreshHealthAndData();

    assert.equal(mine.instance.data.loggedIn, true);
    assert.equal(mine.instance._sessionToken, "tok_acc2");
    assert.equal(mine.instance.data.loading, false);
    assert.equal(mine.instance.data.frequentLoading, false);
    assert.equal(mine.instance.data.favoriteLoading, false);
    assert.equal(mine.instance.data.rawLogin, "");
    assert.equal(mine.instance.data.phone, "");
    assert.equal(mine.instance.data.maskedPhone, "");
    assert.equal(mine.instance.data.dashboard.pendingPay, 0);
    assert.equal(mine.instance.data.frequentItems.length, 0);
    assert.equal(mine.instance.data.favoriteItems.length, 0);

    // syncSessionSnapshot() direct account switch clears private fields as well
    mine.instance.setData({
      rawLogin: "account_two",
      phone: "13700002222",
      maskedPhone: "137****2222",
      favoriteItems: [{ listingId: "acc2_fav" }],
      loading: true,
      frequentLoading: true,
      favoriteLoading: true,
    });
    currentSession = { token: "tok_acc3", userId: "usr_acc3" };
    mine.instance.syncSessionSnapshot();
    assert.equal(mine.instance._sessionToken, "tok_acc3");
    assert.equal(mine.instance.data.loggedIn, true);
    assert.equal(mine.instance.data.rawLogin, "");
    assert.equal(mine.instance.data.phone, "");
    assert.equal(mine.instance.data.maskedPhone, "");
    assert.equal(mine.instance.data.favoriteItems.length, 0);
    assert.equal(mine.instance.data.loading, false);
    assert.equal(mine.instance.data.frequentLoading, false);
    assert.equal(mine.instance.data.favoriteLoading, false);

    // Case 6: concurrent frequentScene switch during active batch must not be overwritten by stale unfiltered list
    mine.instance.setData({ frequentScene: "", clearanceEnabled: true });
    let releaseBatchFav;
    api.request = (p) => {
      if (p === "/api/health") return Promise.resolve({ enabledScenes: ["WHOLESALE", "CLEARANCE"] });
      if (p === "/api/me") return Promise.resolve({ id: "usr_acc3", login: "account_three", phone: "" });
      if (p === "/api/frequent-items?limit=20") {
        return Promise.resolve({
          items: [
            { listingId: "lst_w", title: "批发件", scene: "WHOLESALE", available: 10 },
            { listingId: "lst_c", title: "清仓件", scene: "CLEARANCE", available: 5 },
          ],
        });
      }
      if (p === "/api/buyer/favorites") return new Promise((r) => { releaseBatchFav = r; });
      return Promise.resolve({});
    };
    api.buyerDashboard = async () => ({ pendingPay: 0 });
    const batchRun = mine.instance.refreshHealthAndData();
    // Wait a microtask turn so frequent-items finishes before user taps WHOLESALE
    await Promise.resolve();
    await Promise.resolve();
    mine.instance.onFrequentSceneTap({ currentTarget: { dataset: { scene: "WHOLESALE" } } });
    releaseBatchFav({ items: [], staleListingIds: [] });
    await batchRun;

    assert.equal(mine.instance.data.frequentScene, "WHOLESALE");
    assert.equal(mine.instance.data.frequentItems.length, 1);
    assert.equal(mine.instance.data.frequentItems[0].scene, "WHOLESALE");
    assert.equal(mine.instance.data.frequentPreviewItems.length, 1);
    assert.equal(mine.instance.data.loading, false);
    assert.equal(mine.instance.data.frequentLoading, false);
    assert.equal(mine.instance.data.favoriteLoading, false);
  } finally {
    api.request = origRequest;
    api.buyerDashboard = origDashboard;
    api.session = origSession;
    globalThis.wx = origWx;
    mine.cleanup();
  }
});

test("PR-C2 P2 regressions: forceRefresh on detail/orders, Infinity tier guard, and cartBadge session guard", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const cartBadgePath = path.join(MP_ROOT, "utils/cartBadge.js");
  delete require.cache[cartBadgePath];
  const cartBadge = require(cartBadgePath);
  const origRequest = api.request;
  const origSession = api.session;
  const origWx = globalThis.wx;
  const storage = new Map();
  let badgeCalls = [];
  globalThis.wx = {
    getStorageSync: (k) => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: (k) => storage.delete(k),
    setTabBarBadge: (args) => badgeCalls.push({ op: "set", ...args }),
    removeTabBarBadge: (args) => badgeCalls.push({ op: "remove", ...args }),
    stopPullDownRefresh: () => {},
  };
  const detail = loadPage("subpackages/catalog/pages/detail/index.js");
  const orders = loadPage("pages/orders/index.js");
  try {
    // 1. detail pull-down refresh passes forceRefresh to /api/categories and guards Infinity tier
    const detailCatOpts = [];
    api.request = (p, _m, _d, _h, opts) => {
      if (p === "/api/categories") {
        detailCatOpts.push(opts);
        return Promise.resolve([]);
      }
      if (p.startsWith("/api/catalog/")) {
        return Promise.resolve({
          id: "lst_inf",
          scene: "WHOLESALE",
          title: "测试商品",
          status: "PUBLISHED",
          priceCents: 1000,
          available: 100,
          minOrderQty: 1,
          purchaseStep: 1,
          tiers: [
            { threshold: Infinity, unitPriceCents: Infinity },
            { threshold: 10, unitPriceCents: 800 },
          ],
        });
      }
      return Promise.resolve({});
    };
    detail.instance.setData({ id: "lst_inf" });
    detail.instance.onPullDownRefresh();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(detailCatOpts, [{ forceRefresh: true }]);
    assert.equal(detail.instance.data.tierList[0].threshold, 1);
    assert.equal(detail.instance.data.tierList[0].unitPriceCents, 0);
    assert.equal(detail.instance.data.tierList[1].threshold, 10);
    assert.equal(detail.instance.data.tierList[1].unitPriceCents, 800);

    // 2. orders syncCapabilities(true) passes forceRefresh to /api/health
    const ordersHealthOpts = [];
    api.request = (p, _m, _d, _h, opts) => {
      if (p === "/api/health") {
        ordersHealthOpts.push(opts);
        return Promise.resolve({ enabledScenes: ["WHOLESALE"] });
      }
      return Promise.resolve({});
    };
    await orders.instance.syncCapabilities(true);
    assert.deepEqual(ordersHealthOpts, [{ forceRefresh: true }]);

    // 3. cartBadge refreshCartBadge ignores stale /api/cart after logout or account switch
    let activeSess = { token: "tok_cart_a", userId: "usr_cart_a" };
    api.session = () => activeSess;
    let releaseCart;
    api.request = (p) => {
      if (p === "/api/cart") return new Promise((r) => { releaseCart = r; });
      return Promise.resolve({});
    };
    storage.clear();
    badgeCalls = [];
    const initial = cartBadge.refreshCartBadge();
    assert.equal(initial, 0);
    await Promise.resolve();
    activeSess = { token: "tok_cart_b", userId: "usr_cart_b" };
    releaseCart({ items: [{ listingId: "old_1" }, { listingId: "old_2" }] });
    await new Promise((r) => setImmediate(r));
    assert.equal(storage.has("market.cart.badge"), false, "stale cart response must not pollute storage after account switch");
    assert.equal(badgeCalls.length, 0, "stale cart response must not update TabBar badge after account switch");
  } finally {
    api.request = origRequest;
    api.session = origSession;
    globalThis.wx = origWx;
    detail.cleanup();
    orders.cleanup();
    delete require.cache[cartBadgePath];
  }
});
