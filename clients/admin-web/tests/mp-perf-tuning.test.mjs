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

test("M3: api.js deduplicates concurrent public GETs and releases after settlement", async () => {
  const api = require(path.join(MP_ROOT, "utils/api.js"));
  const mpConfig = require(path.join(MP_ROOT, "config.js"));
  const origBase = mpConfig.apiBase;
  const origWx = globalThis.wx;
  let calls = 0;
  let pendingSuccess = [];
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
    // After settlement, a fresh call must hit the network again (no cross-test stale cache)
    const p3 = api.portalHome();
    assert.equal(calls, 2, "settled portalHome should not stay cached");
    pendingSuccess.shift()();
    await p3;
  } finally {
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
