import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../mini-program",
);

function flushPromises(rounds = 8) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i++) {
    chain = chain.then(() => new Promise((r) => setImmediate(r)));
  }
  return chain;
}

function loadPageModule(relPath, wxOverrides) {
  const fullPath = path.join(mpRoot, relPath);
  const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
  const prevPage = Object.getOwnPropertyDescriptor(globalThis, "Page");
  const storage = new Map();
  let capturedDef = null;

  const baseWx = {
    getStorageSync(key) {
      return storage.has(key) ? storage.get(key) : "";
    },
    setStorageSync(key, value) {
      storage.set(key, value);
    },
    removeStorageSync(key) {
      storage.delete(key);
    },
    stopPullDownRefresh() {},
    setNavigationBarTitle() {},
    showToast() {},
    showModal(opts) {
      if (opts && typeof opts.success === "function") {
        opts.success({ confirm: true, cancel: false });
      }
    },
    setTabBarBadge() {},
    removeTabBarBadge() {},
    request(opts) {
      if (opts && typeof opts.fail === "function") {
        opts.fail({ errMsg: "unmocked wx.request: " + opts.url });
      }
    },
    downloadFile(opts) {
      if (opts && typeof opts.fail === "function") {
        opts.fail({ errMsg: "unmocked wx.downloadFile: " + opts.url });
      }
    },
  };

  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: Object.assign(baseWx, wxOverrides || {}),
  });
  Object.defineProperty(globalThis, "Page", {
    configurable: true,
    writable: true,
    value(def) {
      capturedDef = def;
    },
  });

  // Clear cached page module so Page(...) registers freshly
  delete require.cache[fullPath];
  require(fullPath);

  assert.ok(capturedDef, `Page definition should be registered for ${relPath}`);

  const applyPatchKey = (target, key, value) => {
    if (!key.includes(".") && !key.includes("[")) {
      target[key] = value;
      return;
    }
    const tokens = key.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
    let cur = target;
    for (let i = 0; i < tokens.length - 1; i++) {
      const tk = tokens[i];
      const nextTk = tokens[i + 1];
      if (cur[tk] === undefined || cur[tk] === null) {
        cur[tk] = /^\d+$/.test(nextTk) ? [] : {};
      }
      cur = cur[tk];
    }
    cur[tokens[tokens.length - 1]] = value;
  };

  const instance = Object.assign({}, capturedDef, {
    data: structuredClone(capturedDef.data || {}),
    setData(patch) {
      for (const [k, v] of Object.entries(patch || {})) {
        applyPatchKey(this.data, k, v);
      }
    },
  });

  const restore = () => {
    delete require.cache[fullPath];
    if (prevWx) {
      Object.defineProperty(globalThis, "wx", prevWx);
    } else {
      delete globalThis.wx;
    }
    if (prevPage) {
      Object.defineProperty(globalThis, "Page", prevPage);
    } else {
      delete globalThis.Page;
    }
  };

  return { page: instance, storage, restore };
}

test("#588: sortPickupPoints sorts Chinese 1..99, Arabic 1..999, and integrates with detailModel & checkoutContext", () => {
  const { sortPickupPoints } = require(path.join(mpRoot, "utils/format.js"));
  const { buildDetailViewState } = require(
    path.join(mpRoot, "utils/detailModel.js"),
  );
  const { normalizePickupPoints } = require(
    path.join(mpRoot, "utils/checkoutContext.js"),
  );

  const rawPoints = [
    { id: "pp_uuid_a", name: "二号自提点", enabled: true },
    { id: "pp_uuid_b", name: "十号自提点", enabled: true },
    { id: "pp_uuid_c", name: "一号自提点", enabled: true },
    { id: "pp_uuid_d", name: "二十号自提点", enabled: true },
    { id: "pp_uuid_e", name: "十一号自提点", enabled: true },
    { id: "pp_uuid_f", name: "九十九号自提点", enabled: true },
  ];

  const sorted = sortPickupPoints(rawPoints);
  assert.deepEqual(
    sorted.map((p) => p.name),
    [
      "一号自提点",
      "二号自提点",
      "十号自提点",
      "十一号自提点",
      "二十号自提点",
      "九十九号自提点",
    ],
  );

  // Arabic numbers & district prefix with Chinese numbers not followed by unit
  const arabicPoints = [
    { id: "a3", name: "三里屯10号仓" },
    { id: "a1", name: "三里屯2号仓" },
    { id: "a2", name: "三里屯1号仓" },
    { id: "a4", name: "萧山总仓" },
  ];
  assert.deepEqual(
    sortPickupPoints(arabicPoints).map((p) => p.name),
    ["三里屯1号仓", "三里屯2号仓", "三里屯10号仓", "萧山总仓"],
  );

  // detailModel sorts enabled pickupPoints and excludes disabled ones
  const detailView = buildDetailViewState(
    {
      id: "lst_1",
      scene: "WHOLESALE",
      title: "测试商品",
      priceCents: 1000,
      available: 50,
      deliveryMethods: ["PICKUP"],
      pickupPoints: [
        { id: "p_disabled", name: "零号停用点", enabled: false },
        ...rawPoints,
      ],
    },
    {},
    0,
  );
  assert.deepEqual(
    detailView.patch.pickupPoints.map((p) => p.name),
    [
      "一号自提点",
      "二号自提点",
      "十号自提点",
      "十一号自提点",
      "二十号自提点",
      "九十九号自提点",
    ],
  );

  // checkoutContext defaults chosenId to the naturally first pickup point ("一号自提点")
  const checkoutNormalized = normalizePickupPoints(rawPoints, "");
  assert.equal(checkoutNormalized.chosenId, "pp_uuid_c");
  assert.equal(checkoutNormalized.selected.name, "一号自提点");
  assert.equal(checkoutNormalized.list[0].name, "一号自提点");
});

test("#604: snapshotThumb never leaks /api/media/ on cache miss and returns cached/direct URLs", async () => {
  const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
  const storage = new Map();
  storage.set("market.session.v2", { token: "tok_test_604", userId: "usr_b1" });
  const downloads = [];

  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: {
      getStorageSync(key) {
        return storage.has(key) ? storage.get(key) : "";
      },
      setStorageSync(key, value) {
        storage.set(key, value);
      },
      removeStorageSync(key) {
        storage.delete(key);
      },
      downloadFile(opts) {
        downloads.push(opts);
        opts.success({
          statusCode: 200,
          tempFilePath: "wxfile://tmp/ord_604_ev_99.png",
        });
      },
    },
  });

  const mpConfig = require(path.join(mpRoot, "config.js"));
  const prevApiBase = mpConfig.apiBase;
  try {
    mpConfig.apiBase = "https://mock.yifulu.test";
    const api = require(path.join(mpRoot, "utils/api.js"));
    const format = require(path.join(mpRoot, "utils/format.js"));
    api.clearSession();
    api.setSession({ token: "tok_test_604", userId: "usr_b1" });

    // Direct HTTPS public URL is returned directly
    const directLine = {
      listingId: "lst_direct",
      disclosureSnapshot: JSON.stringify({
        disclosure: { images: ["https://cdn.example.com/public/direct.png"] },
      }),
    };
    assert.equal(
      format.snapshotThumb(directLine, "ord_604"),
      "https://cdn.example.com/public/direct.png",
    );

    // Internal evidenceId on cache miss returns "" (NEVER /api/media/)
    const internalLine = {
      listingId: "lst_delisted",
      disclosureSnapshot: JSON.stringify({
        disclosure: { images: ["ev_99"] },
      }),
    };
    const missThumb = format.snapshotThumb(internalLine, "ord_604");
    assert.equal(missThumb, "");
    assert.ok(!missThumb.includes("/api/media/"));

    // After authenticated downloadOrderMedia, cache hits and snapshotThumb returns local path
    const downloadedPath = await api.downloadOrderMedia("ord_604", "ev_99");
    assert.equal(downloadedPath, "wxfile://tmp/ord_604_ev_99.png");
    assert.equal(downloads.length, 1);
    assert.ok(downloads[0].url.includes("/api/order-media/ord_604/ev_99"));
    assert.equal(
      format.snapshotThumb(internalLine, "ord_604"),
      "wxfile://tmp/ord_604_ev_99.png",
    );
  } finally {
    mpConfig.apiBase = prevApiBase;
    if (prevWx) {
      Object.defineProperty(globalThis, "wx", prevWx);
    } else {
      delete globalThis.wx;
    }
  }
});

test("#604: orders, order, and aftersales prefetch authenticated order media and backfill thumbs; account skips /api/media/ for unpurchasable frequent items", async () => {
  const downloadedUrls = [];
  const api = require(path.join(mpRoot, "utils/api.js"));
  const origRequest = api.request;
  const origAll = api.all;
  const origDownload = api.downloadOrderMedia;

  const { page: ordersPage, restore: restoreOrders } = loadPageModule(
    "pages/orders/index.js",
  );
  try {
    api.clearSession();
    api.setSession({ token: "tok_b1", userId: "usr_b1" });
    api.downloadOrderMedia = async (orderId, evidenceId) => {
      downloadedUrls.push(`/api/order-media/${orderId}/${evidenceId}`);
      return `wxfile://tmp/${orderId}_${evidenceId}.jpg`;
    };
    api.request = async (reqPath) => {
      if (reqPath.startsWith("/api/query?")) {
        return {
          items: [
            {
              id: "ord_list_1",
              state: "ACTIVE",
              paymentState: "PAID",
              scene: "WHOLESALE",
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "SHIP" },
              lines: [
                {
                  lineId: "ln_1",
                  listingId: "lst_removed",
                  title: "已下架商品",
                  quantity: 2,
                  goodsCents: 1000,
                  disclosureSnapshot: JSON.stringify({ images: ["ev_ord_1"] }),
                },
              ],
            },
          ],
          nextCursor: "",
        };
      }
      return {};
    };

    await ordersPage.load(false);
    await flushPromises();
    assert.equal(ordersPage.data.items.length, 1);
    assert.equal(
      ordersPage.data.items[0].previewLines[0].thumb,
      "wxfile://tmp/ord_list_1_ev_ord_1.jpg",
    );
    assert.ok(downloadedUrls.includes("/api/order-media/ord_list_1/ev_ord_1"));
  } finally {
    api.request = origRequest;
    api.all = origAll;
    api.downloadOrderMedia = origDownload;
    restoreOrders();
  }

  // Test pages/order/index.js prefetch backfill
  const { page: orderPage, restore: restoreOrder } = loadPageModule(
    "subpackages/trade/pages/order/index.js",
  );
  try {
    api.clearSession();
    api.setSession({ token: "tok_b1", userId: "usr_b1" });
    api.downloadOrderMedia = async (orderId, evidenceId) => {
      downloadedUrls.push(`/api/order-media/${orderId}/${evidenceId}`);
      return `wxfile://tmp/${orderId}_${evidenceId}.jpg`;
    };
    api.request = async (reqPath) => {
      if (reqPath === "/api/resources/orders/ord_detail_1") {
        return {
          id: "ord_detail_1",
          state: "ACTIVE",
          paymentState: "PAID",
          scene: "WHOLESALE",
          goodsCents: 2000,
          freightCents: 0,
          totalCents: 2000,
          delivery: { method: "SHIP" },
          lines: [
            {
              lineId: "ln_d1",
              listingId: "lst_old",
              title: "历史快照货源",
              quantity: 1,
              goodsCents: 2000,
              disclosureSnapshot: JSON.stringify({ images: ["ev_detail_1"] }),
            },
          ],
        };
      }
      return {};
    };
    api.all = async () => [];

    orderPage.onLoad({ id: "ord_detail_1" });
    await orderPage.load();
    await flushPromises();
    assert.equal(
      orderPage.data.order.lines[0].thumb,
      "wxfile://tmp/ord_detail_1_ev_detail_1.jpg",
    );
    assert.ok(
      downloadedUrls.includes("/api/order-media/ord_detail_1/ev_detail_1"),
    );
  } finally {
    orderPage.clearExpiryTimer();
    api.request = origRequest;
    api.all = origAll;
    api.downloadOrderMedia = origDownload;
    restoreOrder();
  }

  // Test pages/aftersales/index.js prefetch backfill
  const { page: afPage, restore: restoreAf } = loadPageModule(
    "subpackages/service/pages/aftersales/index.js",
  );
  try {
    api.clearSession();
    api.setSession({ token: "tok_b1", userId: "usr_b1" });
    api.downloadOrderMedia = async (orderId, evidenceId) => {
      downloadedUrls.push(`/api/order-media/${orderId}/${evidenceId}`);
      return `wxfile://tmp/${orderId}_${evidenceId}.jpg`;
    };
    api.request = async (reqPath) => {
      if (reqPath === "/api/resources/orders/ord_af_1") {
        return {
          id: "ord_af_1",
          state: "ACTIVE",
          paymentState: "PAID",
          freightCents: 0,
          delivery: { method: "SHIP" },
          lines: [
            {
              lineId: "ln_af_1",
              listingId: "lst_removed",
              title: "售后商品",
              quantity: 3,
              goodsCents: 3000,
              disclosureSnapshot: JSON.stringify({ images: ["ev_af_1"] }),
            },
          ],
        };
      }
      return null;
    };
    api.all = async () => [];

    afPage.onLoad({ orderId: "ord_af_1" });
    await afPage.load();
    await flushPromises();
    assert.equal(
      afPage.data.rows[0].thumb,
      "wxfile://tmp/ord_af_1_ev_af_1.jpg",
    );
    assert.ok(downloadedUrls.includes("/api/order-media/ord_af_1/ev_af_1"));
  } finally {
    api.request = origRequest;
    api.all = origAll;
    api.downloadOrderMedia = origDownload;
    restoreAf();
  }

  // Test pages/account/index.js frequent item purchasable=false omits /api/media/
  const { page: accountPage, restore: restoreAccount } = loadPageModule(
    "pages/mine/index.js",
  );
  try {
    api.clearSession();
    api.setSession({ token: "tok_b1", userId: "usr_b1" });
    api.request = async (reqPath) => {
      if (reqPath.startsWith("/api/frequent-items")) {
        return {
          items: [
            {
              listingId: "lst_off",
              title: "已下架常购商品",
              scene: "WHOLESALE",
              image: "ev_off_1",
              purchasable: false,
              currentPriceCents: 500,
              lastUnitPriceCents: 500,
              minOrderQty: 1,
            },
            {
              listingId: "lst_on",
              title: "在售常购商品",
              scene: "WHOLESALE",
              image: "ev_on_1",
              purchasable: true,
              currentPriceCents: 600,
              lastUnitPriceCents: 600,
              minOrderQty: 2,
            },
          ],
        };
      }
      return {};
    };

    await accountPage.loadFrequentItems();
    assert.equal(accountPage.data.frequentItems[0].imageSrc, "");
    assert.ok(
      accountPage.data.frequentItems[1].imageSrc.includes(
        "/api/media/lst_on/ev_on_1",
      ),
    );
  } finally {
    api.request = origRequest;
    api.all = origAll;
    api.downloadOrderMedia = origDownload;
    restoreAccount();
  }
});

test("#584 & #585: catalog.js and shop page never expose raw English codes; pull-to-refresh re-fetches /api/categories", async () => {
  const catalog = require(path.join(mpRoot, "utils/catalog.js"));
  const api = require(path.join(mpRoot, "utils/api.js"));
  const origRequest = api.request;

  // catalog.js ACL
  assert.equal(
    catalog.resolveCategoryText("HARDWARE", { HARDWARE: "五金机电" }),
    "五金机电",
  );
  assert.equal(catalog.resolveCategoryText("DISABLED_CAT", {}), "");
  assert.equal(
    catalog.resolveCategoryText("HARDWARE", { PACKAGING: "包装耗材" }),
    "",
  );
  const decoratedMissing = catalog.decorateListing(
    { id: "lst_1", scene: "WHOLESALE", category: "HARDWARE", priceCents: 100 },
    {},
  );
  assert.equal(decoratedMissing.categoryText, "");

  // shop category mapping ACL
  assert.deepEqual(
    catalog.resolveShopCategories(["HARDWARE", "DISABLED_CAT", "PACKAGING"], {
      HARDWARE: "五金机电",
      PACKAGING: "包装耗材",
    }),
    ["五金机电", "包装耗材"],
  );
  assert.deepEqual(
    catalog.resolveShopCategories(["HARDWARE", "DISABLED_CAT"], {}),
    [],
  );

  // Shop page integration (categories failure + pickup point natural sort)
  const { page: shopPage, restore: restoreShop } = loadPageModule(
    "subpackages/catalog/pages/shop/index.js",
  );
  try {
    api.request = async (reqPath) => {
      if (reqPath.startsWith("/api/shops/")) {
        return {
          merchantId: "mer_1",
          shopName: "测试自营店",
          categories: ["HARDWARE", "DISABLED_CAT"],
          pickupPoints: [
            { id: "p2", name: "十号仓", enabled: true },
            { id: "p1", name: "二号仓", enabled: true },
            { id: "p3", name: "一号仓", enabled: true },
          ],
        };
      }
      if (reqPath === "/api/categories") {
        throw new Error("categories temporarily unavailable");
      }
      if (reqPath.startsWith("/api/catalog?")) {
        return { items: [], nextCursor: "" };
      }
      return {};
    };
    shopPage.onLoad({ merchantId: "mer_1" });
    await flushPromises();
    assert.deepEqual(shopPage.data.shopCategories, []);
    assert.deepEqual(
      shopPage.data.pickupPoints.map((p) => p.name),
      ["一号仓", "二号仓", "十号仓"],
    );
  } finally {
    api.request = origRequest;
    restoreShop();
  }

  // Pull-to-refresh re-fetches /api/categories on home, wholesale, clearance
  for (const spec of [
    { rel: "pages/home/index.js", expectedPath: "/api/categories" },
    {
      rel: "pages/category/index.js",
      expectedPath: "/api/categories",
    },
    {
      rel: "subpackages/catalog/pages/clearance/index.js",
      expectedPath: "/api/categories?scene=CLEARANCE",
    },
  ]) {
    const { page, restore } = loadPageModule(spec.rel);
    let catFetches = 0;
    try {
      api.request = async (reqPath) => {
        if (reqPath === "/api/health") {
          return {
            enabledScenes: ["WHOLESALE", "CLEARANCE"],
            allowedSellerTypes: ["SELF_OPERATED", "FACTORY"],
          };
        }
        if (reqPath === spec.expectedPath) {
          catFetches += 1;
          return catFetches === 1
            ? [
                { code: "HARDWARE", name: "五金机电" },
                { code: "OLD_CAT", name: "旧类目" },
              ]
            : [
                { code: "HARDWARE", name: "五金机电" },
                { code: "NEW_CAT", name: "新增冷链" },
              ];
        }
        if (reqPath.startsWith("/api/catalog?")) {
          return { items: [], nextCursor: "" };
        }
        return {};
      };

      page.onLoad({});
      await flushPromises();
      assert.equal(catFetches, 1);
      const isCategorySidebar = spec.rel === "pages/category/index.js";
      if (isCategorySidebar) {
        page.setData({
          activeCategoryCode: "OLD_CAT",
          activeCategoryName: "旧类目",
          activeSideScrollId: "cat_side_OLD_CAT",
        });
      } else {
        page.setData({ category: "OLD_CAT" });
      }

      await page.onPullDownRefresh();
      await flushPromises();
      assert.equal(catFetches, 2, `${spec.rel} should refresh categories on pull-down`);
      if (isCategorySidebar) {
        const codes = page.data.categories.map((c) => c.code);
        assert.ok(codes.includes("HARDWARE") && codes.includes("NEW_CAT"));
        assert.ok(!codes.includes("OLD_CAT"));
        assert.ok(
          page.data.categories.every((c) => typeof c.domId === "string" && c.domId.length > 0),
          "category sidebar items must retain domId for WXML wx:key",
        );
        assert.equal(
          page.data.activeCategoryCode,
          "",
          `${spec.rel} should reset removed selected category on refresh`,
        );
        assert.equal(page.data.activeCategoryName, "全部好货");
        assert.equal(page.data.activeSideScrollId, "cat_side_ALL");
      } else {
        assert.deepEqual(
          page.data.categories.map((c) => c.code),
          ["HARDWARE", "NEW_CAT"],
        );
        assert.equal(
          page.data.category,
          "",
          `${spec.rel} should reset removed selected category on refresh`,
        );
      }
    } finally {
      api.request = origRequest;
      restore();
    }
  }
});

test("#586: deployment capability pruning for pure-wholesale and self-operated-only deployments", async () => {
  const { resolveDeploymentCapabilities } = require(
    path.join(mpRoot, "utils/capabilities.js"),
  );
  const api = require(path.join(mpRoot, "utils/api.js"));
  const origRequest = api.request;

  const fullCaps = resolveDeploymentCapabilities({
    enabledScenes: ["WHOLESALE", "CLEARANCE"],
    allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
  });
  assert.equal(fullCaps.wholesaleEnabled, true);
  assert.equal(fullCaps.clearanceEnabled, true);
  assert.equal(fullCaps.factorySellerEnabled, true);
  assert.equal(fullCaps.homeWholesalePill, "工厂直供·阶梯价");

  const restrictedCaps = resolveDeploymentCapabilities({
    enabledScenes: ["WHOLESALE"],
    allowedSellerTypes: ["SELF_OPERATED"],
  });
  assert.equal(restrictedCaps.wholesaleEnabled, true);
  assert.equal(restrictedCaps.clearanceEnabled, false);
  assert.equal(restrictedCaps.factorySellerEnabled, false);
  assert.equal(restrictedCaps.homeWholesalePill, "自营严选·阶梯价");
  assert.ok(!restrictedCaps.accountGuestDesc.includes("议价"));
  assert.ok(!restrictedCaps.accountGuestDesc.includes("清仓"));

  // Home page applies factorySellerEnabled=false & clearanceEnabled=false
  const { page: homePage, restore: restoreHome } = loadPageModule(
    "pages/home/index.js",
  );
  try {
    api.request = async (reqPath) => {
      if (reqPath === "/api/health") {
        return {
          enabledScenes: ["WHOLESALE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        };
      }
      if (reqPath === "/api/categories") return [];
      if (reqPath.startsWith("/api/catalog?")) return { items: [], nextCursor: "" };
      return {};
    };
    homePage.onLoad();
    await flushPromises();
    assert.equal(homePage.data.wholesaleEnabled, true);
    assert.equal(homePage.data.clearanceEnabled, false);
    assert.equal(homePage.data.factorySellerEnabled, false);
    assert.equal(homePage.data.homeWholesalePill, "自营严选·阶梯价");
  } finally {
    api.request = origRequest;
    restoreHome();
  }

  // Account page hides clearance features and resets frequentScene=CLEARANCE
  const { page: accountPage, restore: restoreAccount } = loadPageModule(
    "pages/mine/index.js",
  );
  try {
    api.clearSession();
    api.request = async (reqPath) => {
      if (reqPath === "/api/health") {
        return {
          enabledScenes: ["WHOLESALE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        };
      }
      return {};
    };
    accountPage.setData({ frequentScene: "CLEARANCE" });
    accountPage.onShow();
    await flushPromises();
    assert.equal(accountPage.data.clearanceEnabled, false);
    assert.equal(accountPage.data.factorySellerEnabled, false);
    assert.equal(accountPage.data.frequentScene, "");
    assert.ok(!accountPage.data.accountGuestDesc.includes("议价"));
    assert.ok(!accountPage.data.accountGuestDesc.includes("清仓"));
  } finally {
    api.request = origRequest;
    restoreAccount();
  }

  // Verify WXML bindings match capability flags
  const homeWxml = fs.readFileSync(
    path.join(mpRoot, "pages/home/index.wxml"),
    "utf8",
  );
  assert.ok(homeWxml.includes("{{homeWholesalePill}}"));
  assert.ok(homeWxml.includes('wx:if="{{wholesaleEnabled}}"'));
  assert.ok(homeWxml.includes('wx:if="{{clearanceEnabled}}"'));

  const accountWxml = fs.readFileSync(
    path.join(mpRoot, "pages/mine/index.wxml"),
    "utf8",
  );
  assert.ok(
    /wx:if="\{\{clearanceEnabled\}\}"[^>]*url="\/subpackages\/service\/pages\/quotes\/index"/.test(
      accountWxml,
    ),
  );
  assert.ok(
    /wx:if="\{\{clearanceEnabled\}\}"[\s\S]*?class="frequent-tab/.test(
      accountWxml,
    ),
  );
  assert.ok(accountWxml.includes("欢迎来到{{brandName}}"));
});

test("#597: orders list suppresses highlighted pickup code shortcut when after-sales refund is held", async () => {
  const api = require(path.join(mpRoot, "utils/api.js"));
  const origRequest = api.request;
  const origDownload = api.downloadOrderMedia;
  const { page: ordersPage, restore } = loadPageModule("pages/orders/index.js");

  try {
    api.clearSession();
    api.setSession({ token: "tok_597", userId: "usr_597" });
    api.downloadOrderMedia = async () => "";
    api.request = async (reqPath) => {
      if (reqPath.startsWith("/api/query?")) {
        return {
          items: [
            {
              id: "ord_pickup_ready",
              state: "ACTIVE",
              paymentState: "PAID",
              scene: "WHOLESALE",
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "PICKUP", pickupPointName: "一号仓" },
              lines: [{ lineId: "l1", title: "商品A", quantity: 2, goodsCents: 1000 }],
              shipped: { l1: 2 },
              received: { l1: 0 },
              refundBudget: { held: 0 },
            },
            {
              id: "ord_pickup_held_budget",
              state: "ACTIVE",
              paymentState: "PAID",
              scene: "WHOLESALE",
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "PICKUP", pickupPointName: "一号仓" },
              lines: [{ lineId: "l1", title: "商品B", quantity: 2, goodsCents: 1000 }],
              shipped: { l1: 2 },
              received: { l1: 0 },
              refundBudget: { held: 500 },
            },
            {
              id: "ord_pickup_held_field",
              state: "ACTIVE",
              paymentState: "PAID",
              scene: "WHOLESALE",
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "PICKUP", pickupPointName: "一号仓" },
              lines: [{ lineId: "l1", title: "商品C", quantity: 2, goodsCents: 1000 }],
              shipped: { l1: 2 },
              received: { l1: 0 },
              refundHeldCents: 300,
            },
          ],
          nextCursor: "",
        };
      }
      return {};
    };

    await ordersPage.load(false);
    const [readyOrd, heldBudgetOrd, heldFieldOrd] = ordersPage.data.items;

    assert.equal(readyOrd.primaryAction, "查看提货码");
    assert.equal(readyOrd.isPrimaryHighlight, true);

    assert.equal(heldBudgetOrd.primaryAction, "查看详情");
    assert.equal(heldBudgetOrd.isPrimaryHighlight, false);

    assert.equal(heldFieldOrd.primaryAction, "查看详情");
    assert.equal(heldFieldOrd.isPrimaryHighlight, false);
  } finally {
    api.request = origRequest;
    api.downloadOrderMedia = origDownload;
    restore();
  }
});

test("#611: nextExpiryDelayMs multi-hop cap and order/quotes expiry clocks recompute state and clean up on hide/unload", async () => {
  const { nextExpiryDelayMs } = require(
    path.join(mpRoot, "utils/clearanceValidity.js"),
  );
  const now = Date.parse("2026-12-14T10:00:00.000Z");

  // 10s away -> 10_250ms
  assert.equal(
    nextExpiryDelayMs(["2026-12-14T10:00:10.000Z"], now),
    10250,
  );
  // 65 minutes away -> capped at 1 hour (3_600_000ms), NOT null!
  assert.equal(
    nextExpiryDelayMs(["2026-12-14T11:05:00.000Z"], now),
    60 * 60 * 1000,
  );
  // Past timestamps -> null
  assert.equal(
    nextExpiryDelayMs(["2026-12-14T09:59:59.000Z"], now),
    null,
  );

  // Verify pages/order/index.js schedules expiry timer, updates view on boundary, and clears on hide/unload
  const api = require(path.join(mpRoot, "utils/api.js"));
  const origRequest = api.request;
  const origAll = api.all;
  const { page: orderPage, restore: restoreOrder } = loadPageModule(
    "subpackages/trade/pages/order/index.js",
  );
  try {
    api.clearSession();
    api.setSession({ token: "tok_611", userId: "usr_611" });
    const futurePayIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const futurePickupIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    api.request = async (reqPath) => {
      if (reqPath === "/api/resources/orders/ord_clock_1") {
        return {
          id: "ord_clock_1",
          state: "PENDING_PAYMENT",
          paymentState: "UNPAID",
          payDeadline: futurePayIso,
          goodsCents: 1000,
          freightCents: 0,
          totalCents: 1000,
          delivery: { method: "PICKUP" },
          lines: [],
        };
      }
      return {};
    };
    api.all = async (view) => {
      if (view === "shipments") {
        return [
          {
            id: "shp_clock_1",
            orderId: "ord_clock_1",
            method: "PICKUP",
            state: "READY",
            pickupExpiresAt: futurePickupIso,
            quantities: {},
            received: {},
          },
        ];
      }
      return [];
    };

    orderPage.onLoad({ id: "ord_clock_1" });
    await orderPage.load();
    assert.ok(orderPage._expiryTimer !== null, "order page should schedule expiry timer");
    assert.equal(orderPage.data.order.payExpired, false);
    assert.equal(orderPage.data.shipments[0].pickupExpired, false);

    // Crossing both deadlines flips payExpired & pickupExpired and clears pickup code
    orderPage.setData({ pickup: "888666", pickupParcel: orderPage.data.shipments[0].shortNo });
    orderPage.refreshExpiryView(Date.parse(futurePickupIso) + 1000);
    assert.equal(orderPage.data.order.payExpired, true);
    assert.equal(orderPage.data.shipments[0].pickupExpired, true);
    assert.equal(orderPage.data.shipments[0].stateText, "自提已过期");
    assert.equal(orderPage.data.pickup, "");

    // Re-schedule and verify onHide / onUnload strictly clear timer
    orderPage.scheduleExpiryRefresh(Date.now());
    orderPage.onHide();
    assert.equal(orderPage._expiryTimer, null);
    orderPage.onUnload();
    assert.equal(orderPage._expiryTimer, null);
  } finally {
    orderPage.clearExpiryTimer();
    api.request = origRequest;
    api.all = origAll;
    restoreOrder();
  }

  // Verify pages/quotes/index.js schedules expiry timer, flips expired quote & appointment, and clears on hide/unload
  const { page: quotesPage, restore: restoreQuotes } = loadPageModule(
    "subpackages/service/pages/quotes/index.js",
  );
  try {
    api.clearSession();
    api.setSession({ token: "tok_611", userId: "usr_611" });
    const futureQuoteIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const futureAptIso = new Date(Date.now() + 8 * 60 * 1000).toISOString();
    api.all = async (view) => {
      if (view === "quotes") {
        return [
          {
            id: "quo_clock_1",
            lotId: "lot_1",
            state: "ISSUED",
            goodsTotalCents: 12000,
            quantity: 1,
            expiresAt: futureQuoteIso,
          },
        ];
      }
      if (view === "appointments") {
        return [
          {
            id: "apt_clock_1",
            lotId: "lot_1",
            state: "REQUESTED",
            requestedAt: futureAptIso,
          },
        ];
      }
      return [];
    };
    api.request = async () => null;

    await quotesPage.load();
    assert.ok(quotesPage._expiryTimer !== null, "quotes page should schedule expiry timer");
    assert.equal(quotesPage.data.items[0].effectiveState, "ISSUED");
    assert.equal(quotesPage.data.items[0].canAcceptAndBuy, true);
    assert.equal(quotesPage.data.appointments[0].canCancel, true);

    // Crossing both deadlines flips quote to EXPIRED and appointment to expired
    quotesPage.refreshExpiryView(Date.parse(futureAptIso) + 1000);
    assert.equal(quotesPage.data.items[0].effectiveState, "EXPIRED");
    assert.equal(quotesPage.data.items[0].canAcceptAndBuy, false);
    assert.equal(quotesPage.data.appointments[0].stateText, "预约已过期");
    assert.equal(quotesPage.data.appointments[0].canCancel, false);

    quotesPage.onHide();
    assert.equal(quotesPage._expiryTimer, null);
    quotesPage.onUnload();
    assert.equal(quotesPage._expiryTimer, null);
  } finally {
    quotesPage.clearExpiryTimer();
    api.request = origRequest;
    api.all = origAll;
    restoreQuotes();
  }
});

test("category pull-down refresh preserves kingkongCategories, DISPLAY, EQUIPMENT, GENERAL, and listingCount badges", async () => {
  const api = require(path.join(mpRoot, "utils/api.js"));
  const origRequest = api.request;
  const origPortalHome = api.portalHome;
  const { page, restore } = loadPageModule("pages/category/index.js");
  const sampleKingkong = [
    { code: "GENERAL", name: "日用百货", listingCount: 2 },
    { code: "HARDWARE", name: "五金工具", listingCount: 2 },
    { code: "EQUIPMENT", name: "商用设备", listingCount: 2 },
    { code: "DISPLAY", name: "展示陈列", listingCount: 2 },
  ];
  let portalCalls = 0;
  const requestedPaths = [];
  try {
    api.portalHome = async () => {
      portalCalls += 1;
      requestedPaths.push("/api/portal/home");
      return { kingkongCategories: sampleKingkong };
    };
    api.request = async (reqPath) => {
      requestedPaths.push(reqPath);
      if (reqPath.startsWith("/api/catalog?")) {
        return { items: [], nextCursor: "" };
      }
      return [];
    };

    page.onLoad({});
    await flushPromises();
    assert.equal(portalCalls, 1);
    assert.equal(page.data.categories.length, 13);
    const beforeAll = page.data.categories.find((c) => c.canonicalCode === "ALL");
    const beforeEquipment = page.data.categories.find((c) => c.canonicalCode === "EQUIPMENT");
    const beforeGeneral = page.data.categories.find((c) => c.canonicalCode === "GENERAL");
    const beforeDisplay = page.data.categories.find((c) => c.canonicalCode === "DISPLAY");
    assert.equal(beforeAll.count, 8);
    assert.equal(beforeEquipment.code, "EQUIPMENT");
    assert.equal(beforeEquipment.name, "商用设备");
    assert.equal(beforeEquipment.count, 2);
    assert.equal(beforeGeneral.code, "GENERAL");
    assert.equal(beforeGeneral.name, "日用百货");
    assert.equal(beforeGeneral.count, 2);
    assert.equal(beforeDisplay.count, 2);
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "DIGITAL"), undefined);

    page.setData({
      activeCategoryCode: "HARDWARE",
      activeCategoryName: "五金工具",
      activeSideScrollId: "cat_side_HARDWARE",
    });

    await page.onPullDownRefresh();
    await flushPromises();
    assert.equal(portalCalls, 2);
    assert.equal(page.data.categories.length, 13);
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "ALL").count, 8);
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "EQUIPMENT").code, "EQUIPMENT");
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "DISPLAY").count, 2);
    assert.equal(page.data.activeCategoryCode, "HARDWARE");
    assert.ok(!requestedPaths.some((p) => p.startsWith("/api/categories?scene=")));

    // Switching scene to WHOLESALE and pulling to refresh keeps the same authoritative sidebar & counts
    page.setData({ scene: "WHOLESALE" });
    await page.onPullDownRefresh();
    await flushPromises();
    assert.equal(portalCalls, 3);
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "DISPLAY").count, 2);
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "EQUIPMENT").code, "EQUIPMENT");
    assert.equal(page.data.categories.find((c) => c.canonicalCode === "HARDWARE").count, 2);
  } finally {
    api.request = origRequest;
    api.portalHome = origPortalHome;
    restore();
  }
});

test("fly-cart-orb skips rawInset on TabBar pages and preserves it on non-TabBar pages", () => {
  const orbPath = path.join(mpRoot, "components/fly-cart-orb/index.js");
  const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
  const prevComponent = Object.getOwnPropertyDescriptor(globalThis, "Component");
  const prevGetCurrentPages = Object.getOwnPropertyDescriptor(globalThis, "getCurrentPages");
  let def = null;
  let currentRoute = "pages/home/index";

  Object.defineProperty(globalThis, "Component", {
    configurable: true,
    writable: true,
    value(d) {
      def = d;
    },
  });
  Object.defineProperty(globalThis, "getCurrentPages", {
    configurable: true,
    writable: true,
    value() {
      return [{ route: currentRoute }];
    },
  });
  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: {
      getWindowInfo() {
        return {
          windowWidth: 390,
          windowHeight: currentRoute.startsWith("pages/") ? 762 : 753,
          screenHeight: 844,
          safeArea: { bottom: 810 },
        };
      },
      nextTick(fn) {
        fn();
      },
      vibrateShort() {},
    },
  });

  try {
    delete require.cache[require.resolve(orbPath)];
    require(orbPath);
    assert.ok(def && def.methods && typeof def.methods.fly === "function");

    const runFly = (hasTabBarProp) => {
      const updates = [];
      const inst = {
        properties: { hasTabBar: hasTabBarProp },
        data: {},
        setData(patch) {
          updates.push(patch);
          Object.assign(this.data, patch);
        },
      };
      def.methods.fly.call(inst, 100, 200);
      def.lifetimes.detached.call(inst);
      return updates.find((u) => u.flying === true);
    };

    // TabBar page via explicit prop
    currentRoute = "pages/home/index";
    const tabByProp = runFly(true);
    assert.equal(tabByProp.dy, 762 - 24 - 200);

    // TabBar page via getCurrentPages() fallback
    const tabByRoute = runFly(false);
    assert.equal(tabByRoute.dy, 762 - 24 - 200);

    // Non-TabBar page keeps 34px bottom safe-area protection
    currentRoute = "subpackages/catalog/pages/detail/index";
    const nonTab = runFly(false);
    assert.equal(nonTab.dy, 753 - 24 - 34 - 200);
  } finally {
    if (prevWx) Object.defineProperty(globalThis, "wx", prevWx);
    else delete globalThis.wx;
    if (prevComponent) Object.defineProperty(globalThis, "Component", prevComponent);
    else delete globalThis.Component;
    if (prevGetCurrentPages) Object.defineProperty(globalThis, "getCurrentPages", prevGetCurrentPages);
    else delete globalThis.getCurrentPages;
    delete require.cache[require.resolve(orbPath)];
  }
});

test("jf-product-card flash mode binds unit prop to jf-price", () => {
  const cardWxml = fs.readFileSync(
    path.join(mpRoot, "components/jf-product-card/index.wxml"),
    "utf8",
  );
  const flashBlock = cardWxml.split('mode === \'row\'')[0];
  assert.match(flashBlock, /<jf-price[\s\S]*unit="\{\{item\.unitText\}\}"[\s\S]*size="sm"/);
});

test("bottom popup panels avoid double safe-area padding and downward shadow bleed, and detail orb targets .bar-cart-btn", () => {
  const primitivesWxss = fs.readFileSync(path.join(mpRoot, "styles/primitives.wxss"), "utf8");
  const homeWxss = fs.readFileSync(path.join(mpRoot, "pages/home/index.wxss"), "utf8");
  const sheetBlock = primitivesWxss.match(/\.sheet-panel\s*\{[\s\S]*?\}/);
  const homePopupBlock = homeWxss.match(/\.jf-popup-body\s*\{[\s\S]*?\}/);
  assert.ok(sheetBlock && homePopupBlock);
  assert.ok(!sheetBlock[0].includes("env(safe-area-inset-bottom)"));
  assert.ok(!sheetBlock[0].includes("--shadow-float"));
  assert.ok(!homePopupBlock[0].includes("env(safe-area-inset-bottom)"));
  assert.match(primitivesWxss, /\.t-popup--bottom\s*\{[\s\S]*bottom:\s*0;[\s\S]*background-color:\s*var\(--bg-card\);/);

  const calls = [];
  const { page, restore } = loadPageModule("subpackages/catalog/pages/detail/index.js", {
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 753 }),
    createSelectorQuery: () => {
      let cb = null;
      const q = {
        in() {
          return q;
        },
        select(sel) {
          assert.equal(sel, ".bar-cart-btn");
          return {
            boundingClientRect(fn) {
              cb = fn;
            },
          };
        },
        exec() {
          if (cb) cb({ left: 60, top: 668, width: 46, height: 46 });
        },
      };
      return q;
    },
  });
  try {
    page.selectComponent = (sel) => {
      assert.equal(sel, "#flyCartOrb");
      return {
        fly: (...args) => calls.push(args),
      };
    };
    page.launchOrbToCart(220, 690);
    assert.deepEqual(calls, [[220, 690, 83, 691]]);
  } finally {
    restore();
  }
});
