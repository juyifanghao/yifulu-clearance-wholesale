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
const event = (dataset) => ({ currentTarget: { dataset } });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function createMiniUtils(opts = {}) {
  const storage = new Map();
  const wx = Object.assign(
    {
      getStorageSync: (k) => (storage.has(k) ? storage.get(k) : null),
      setStorageSync: (k, v) => storage.set(k, v),
      removeStorageSync: (k) => storage.delete(k),
      showToast() {},
    },
    opts.wx || {},
  );
  let currentSession = opts.session || null;
  const baseApi = Object.assign(
    {
      url: (p) => "https://test.invalid" + p,
      session: () => currentSession,
      setSession: (s) => {
        currentSession = s;
      },
      requireLogin: () => true,
      request: async () => ({}),
    },
    opts.api || {},
  );
  const timers = harness.createScopedTimers();
  const resolveFrom = harness.createMiniResolver({
    baseApi,
    configMod: { apiBase: "https://test.invalid", allowDevelopmentPassword: false },
    wx,
    timers,
  });
  const req = resolveFrom("utils/ui.js");
  return {
    storage,
    wx,
    api: baseApi,
    setSession(s) {
      currentSession = s;
    },
    catalog: req("./catalog"),
    format: req("./format"),
    storageMod: req("./storage"),
    detailModel: req("./detailModel"),
    ui: harness.loadModule("utils/ui.js", req, { wx }),
  };
}

// =========================================================================
// #355: Wholesale Stock < Effective MOQ
// =========================================================================
test("#355 wholesale stock < effectiveMinQty marks insufficientForMoq/soldOut and filters out in onlyInStock", () => {
  const { catalog } = createMiniUtils();
  const baseWholesale = {
    id: "off_moq_1",
    scene: "WHOLESALE",
    priceCents: 1200,
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    availability: "AVAILABLE",
    available: 6,
  };

  // Without mixed-batch waive: available (6) < minOrderQty (10) -> insufficientForMoq & soldOut
  const blocked = catalog.decorateListing(baseWholesale);
  assert.equal(blocked.insufficientForMoq, true);
  assert.equal(blocked.soldOut, true);
  assert.equal(blocked.availabilityText, "库存不足起批");
  assert.match(blocked.stockText, /库存不足起批/);

  // With mixed-batch waiveSkuMinimum=true: effectiveMinQty=purchaseStep (2), available (6) >= 2 -> purchasable
  const waivedOk = catalog.decorateListing({
    ...baseWholesale,
    id: "off_moq_2",
    mixedPolicy: { enabled: true, waiveSkuMinimum: true, thresholdType: "QUANTITY", minimum: 10 },
  });
  assert.equal(waivedOk.insufficientForMoq, false);
  assert.equal(waivedOk.soldOut, false);
  assert.equal(waivedOk.availabilityText, "有货");

  // With mixed-batch waiveSkuMinimum=true but available (1) < purchaseStep (2) -> still insufficientForMoq
  const waivedLow = catalog.decorateListing({
    ...baseWholesale,
    id: "off_moq_3",
    available: 1,
    mixedPolicy: { enabled: true, waiveSkuMinimum: true, thresholdType: "QUANTITY", minimum: 10 },
  });
  assert.equal(waivedLow.insufficientForMoq, true);
  assert.equal(waivedLow.soldOut, true);
  assert.equal(waivedLow.availabilityText, "库存不足起批");

  // RESERVED and SOLD_OUT / zero stock labels
  const reserved = catalog.decorateListing({
    id: "lot_res",
    scene: "CLEARANCE",
    saleMode: "TAKE_ALL",
    priceCents: 5000,
    availability: "RESERVED",
    available: 0,
  });
  assert.equal(reserved.soldOut, true);
  assert.equal(reserved.insufficientForMoq, false);
  assert.equal(reserved.availabilityText, "已被预订");

  const zeroStock = catalog.decorateListing({
    ...baseWholesale,
    id: "off_zero",
    available: 0,
  });
  assert.equal(zeroStock.soldOut, true);
  assert.equal(zeroStock.insufficientForMoq, false);
  assert.equal(zeroStock.availabilityText, "已售罄");

  // "仅看现货" excludes insufficientForMoq, RESERVED, and zero-stock rows
  const visible = catalog.filterAndSortListings(
    [blocked, waivedOk, waivedLow, reserved, zeroStock],
    { onlyInStock: true },
  );
  assert.deepEqual(
    visible.map((x) => x.id),
    ["off_moq_2"],
  );
});

// =========================================================================
// #357: User-Scoped Search History + Logout Cleanup + Length Bound
// =========================================================================
test("#357 search history is isolated per user, clears guest/legacy on clearSession, and enforces 80-char limit", () => {
  // 1. User scoping and length truncation in storage.js
  const ctx = createMiniUtils({ session: { token: "t_a", userId: "user_A" } });
  const longQuery = "包装耗材".repeat(30); // 120 chars
  assert.ok(longQuery.length > 80);

  const savedA = ctx.storageMod.saveSearchHistory("  " + longQuery + "  ");
  assert.equal(savedA.length, 1);
  assert.equal(savedA[0].length, 80);
  assert.equal(savedA[0], longQuery.slice(0, 80));
  assert.ok(ctx.storage.has("market.search.history.user_A"));
  assert.equal(ctx.storage.has("market.search.history"), false);

  // Switch to user_B -> must NOT see user_A's search history
  ctx.setSession({ token: "t_b", userId: "user_B" });
  assert.deepEqual(plain(ctx.storageMod.getSearchHistory()), []);
  ctx.storageMod.saveSearchHistory("冰柜清仓");
  assert.deepEqual(plain(ctx.storageMod.getSearchHistory()), ["冰柜清仓"]);
  assert.ok(ctx.storage.has("market.search.history.user_B"));

  // Legacy unscoped key must never leak into guest or authenticated users
  ctx.storage.set("market.search.history", ["legacy-secret"]);
  ctx.setSession(null);
  assert.deepEqual(plain(ctx.storageMod.getSearchHistory()), []);
  ctx.storageMod.saveSearchHistory("游客搜索");
  assert.deepEqual(plain(ctx.storageMod.getSearchHistory()), ["游客搜索"]);
  assert.ok(ctx.storage.has("market.search.history.guest"));

  // Switching back to user_A sees only user_A's isolated history
  ctx.setSession({ token: "t_a", userId: "user_A" });
  assert.deepEqual(plain(ctx.storageMod.getSearchHistory()), [longQuery.slice(0, 80)]);

  // 2. Real api.clearSession() purges guest + legacy search history keys while leaving other user keys isolated
  const m = harness.mockApi();
  m.api.setSession({ token: "tok_a", userId: "user_A" });
  m.storage.set("market.search.history", ["legacy"]);
  m.storage.set("market.search.history.guest", ["guest-term"]);
  m.storage.set("market.search.history.user_A", ["private-A"]);
  m.api.clearSession();
  assert.equal(m.storage.has("market.search.history"), false);
  assert.equal(m.storage.has("market.search.history.guest"), false);
  assert.equal(m.api.session(), null);

  // 3. WXML inputs have maxlength="80" and history-chip has single-line ellipsis styles
  for (const rel of [
    "pages/home/index.wxml",
    "pages/wholesale/index.wxml",
    "pages/clearance/index.wxml",
  ]) {
    const wxml = fs.readFileSync(path.join(miniRoot, rel), "utf8");
    assert.match(wxml, /<input[^>]*maxlength="80"/, `${rel} search input must enforce maxlength="80"`);
  }
  const wxss = fs.readFileSync(
    path.join(miniRoot, "styles", "05-u4-interactive.wxss"),
    "utf8",
  );
  const chipBlock = wxss.match(/\.history-chip\s*\{[\s\S]*?\}/)?.[0] || "";
  assert.match(chipBlock, /overflow:\s*hidden/);
  assert.match(chipBlock, /text-overflow:\s*ellipsis/);
  assert.match(chipBlock, /white-space:\s*nowrap/);
});

// =========================================================================
// #358: Shop Page Capability Gating for enabledScenes
// =========================================================================
test("#358 shop page gates scene tabs by enabledScenes from health/cache and blocks disabled scene taps", async () => {
  const urls = [];
  let healthScenes = ["WHOLESALE"];
  const page = harness.mockPage("shop", {
    request: async (url) => {
      urls.push(url);
      if (url === "/api/health") return { enabledScenes: healthScenes };
      if (url === "/api/shops/mer_cap") {
        return { merchantId: "mer_cap", shopName: "能力测试店", categories: [] };
      }
      if (url === "/api/categories") return [];
      if (url.startsWith("/api/catalog")) return { items: [], nextCursor: "" };
      throw new Error("Unexpected url " + url);
    },
  });

  // Real Mini-Program lifecycle: onLoad followed by onShow
  page.onLoad({ merchantId: "mer_cap" });
  await settle();
  await page.onShow();
  assert.equal(page.data.healthChecked, true);
  assert.equal(page.data.wholesaleEnabled, true);
  assert.equal(page.data.clearanceEnabled, false);

  // Disabled CLEARANCE tab tap must be blocked without firing a catalog request
  const countBefore = urls.length;
  await page.pickScene(event({ scene: "CLEARANCE" }));
  assert.equal(urls.length, countBefore);
  assert.equal(page.data.scene, "");

  // When only CLEARANCE is enabled via cached capabilities, WHOLESALE tab is gated immediately in onLoad
  const pageClearanceOnly = harness.mockPage("shop", {
    request: async (url) => {
      if (url === "/api/health") return { enabledScenes: ["CLEARANCE"] };
      if (url === "/api/shops/mer_cap2") {
        return { merchantId: "mer_cap2", shopName: "清仓专营店", categories: [] };
      }
      if (url === "/api/categories") return [];
      return { items: [], nextCursor: "" };
    },
  });
  pageClearanceOnly._storage.set("market.enabledScenes", ["CLEARANCE"]);
  pageClearanceOnly.onLoad({ merchantId: "mer_cap2" });
  await settle();
  assert.equal(pageClearanceOnly.data.wholesaleEnabled, false);
  assert.equal(pageClearanceOnly.data.clearanceEnabled, true);

  // Verify WXML hides disabled tabs and collapses tab bar when only one scene is enabled
  const shopWxml = fs.readFileSync(
    path.join(miniRoot, "pages", "shop", "index.wxml"),
    "utf8",
  );
  assert.match(shopWxml, /wx:if="\{\{shop && wholesaleEnabled && clearanceEnabled\}\}"/);
  assert.match(shopWxml, /wx:if="\{\{wholesaleEnabled\}\}"[^>]*data-scene="WHOLESALE"/);
  assert.match(shopWxml, /wx:if="\{\{clearanceEnabled\}\}"[^>]*data-scene="CLEARANCE"/);
});

// =========================================================================
// #360: Shop Page Logo Rendering with Fallback
// =========================================================================
test("#360 shopLogoUrl builds encoded logo path and shop page renders logo with onLogoError fallback", async () => {
  const { format } = createMiniUtils();
  assert.equal(
    format.shopLogoUrl("mer/123"),
    "https://test.invalid/api/shops/mer%2F123/logo",
  );
  assert.equal(format.shopLogoUrl(""), "");

  let shopPayload = {
    merchantId: "mer_logo",
    shopName: "有图店铺",
    logoRef: "ev_logo_1",
    categories: [],
  };
  const page = harness.mockPage("shop", {
    request: async (url) => {
      if (url === "/api/shops/mer_logo") return shopPayload;
      if (url === "/api/categories") return [];
      return { items: [], nextCursor: "" };
    },
  });
  page.onLoad({ merchantId: "mer_logo" });
  await settle();
  assert.equal(
    page.data.shopLogoSrc,
    "https://test.invalid/api/shops/mer_logo/logo",
  );
  assert.equal(page.data.logoFailed, false);
  assert.equal(page.data.shopInitial, "有");

  // Trigger image load error -> gracefully falls back to shopInitial
  page.onLogoError();
  assert.equal(page.data.logoFailed, true);

  // Shop without logoRef -> shopLogoSrc is empty so initial fallback renders directly
  shopPayload = {
    merchantId: "mer_logo",
    shopName: "无图店铺",
    logoRef: "",
    categories: [],
  };
  await page.reload();
  assert.equal(page.data.shopLogoSrc, "");
  assert.equal(page.data.logoFailed, false);
  assert.equal(page.data.shopInitial, "无");

  // Verify WXML binds <image class="shop-logo-img" ... binderror="onLogoError"/> with fallback text
  const shopWxml = fs.readFileSync(
    path.join(miniRoot, "pages", "shop", "index.wxml"),
    "utf8",
  );
  assert.match(
    shopWxml,
    /<image[^>]*wx:if="\{\{shopLogoSrc && !logoFailed\}\}"[^>]*class="shop-logo-img"[^>]*src="\{\{shopLogoSrc\}\}"[^>]*binderror="onLogoError"/,
  );
  assert.match(shopWxml, /\{\{shopInitial \|\| '店'\}\}/);
});

// =========================================================================
// #372: Clearance Detail SOLD_OUT / RESERVED Disables Appointment & Quotation
// =========================================================================
test("#372 clearance detail blocks appoint/inquire with accurate toasts for RESERVED and SOLD_OUT", async () => {
  for (const scenario of [
    {
      availability: "RESERVED",
      available: 0,
      expectedToast: "该批次已被预订，暂不可议价或预约看货",
    },
    {
      availability: "SOLD_OUT",
      available: 0,
      expectedToast: "该清仓货源已售罄，暂不可议价或预约看货",
    },
  ]) {
    const cmds = [];
    const toasts = [];
    const page = harness.mockPage(
      "detail",
      {
        request: async (url) => {
          if (url === "/api/categories") return [];
          if (url === "/api/catalog/lot_clr") {
            return {
              id: "lot_clr",
              scene: "CLEARANCE",
              saleMode: "TAKE_ALL",
              negotiable: true,
              merchantId: "mer_c",
              merchantName: "清仓店",
              title: "清仓展示柜",
              priceCents: 60000,
              available: scenario.available,
              availability: scenario.availability,
              deliveryMethods: ["PICKUP"],
              images: [],
              disclosure: { condition: "USED_EQUIPMENT" },
            };
          }
          throw new Error("Unexpected url " + url);
        },
        command: async (name, body) => {
          cmds.push([name, body]);
          return { id: "unexpected" };
        },
      },
      { showToast: (opts) => toasts.push(opts) },
    );

    page.onLoad({ id: "lot_clr" });
    await page.load("lot_clr");

    assert.equal(page.data.canSubmit, false);
    assert.equal(page.data.clearanceActionDisabled, true);

    // Clicking 约看货 or 在线议价 must NOT open clearanceSheet and must show exact toast
    page.openAppointSheet();
    assert.equal(page.data.clearanceSheetOpen, false);
    assert.equal(toasts.at(-1).title, scenario.expectedToast);

    page.openInquireSheet();
    assert.equal(page.data.clearanceSheetOpen, false);
    assert.equal(toasts.at(-1).title, scenario.expectedToast);

    // Direct calls to inquire() / appointment() are also blocked with zero commands sent
    await page.inquire();
    await page.appointment();
    assert.equal(cmds.length, 0);
    assert.equal(toasts.at(-1).title, scenario.expectedToast);
  }

  const detailWxml = fs.readFileSync(
    path.join(miniRoot, "pages", "detail", "index.wxml"),
    "utf8",
  );
  assert.match(detailWxml, /clearanceActionDisabled/);
});

// =========================================================================
// #373: Single-SKU waiveSkuMinimum Allows < minOrderQty Add-To-Cart
// =========================================================================
test("#373 single-SKU wholesale with waiveSkuMinimum allows stepping down to purchaseStep and add-to-cart while buy requires minOrderQty", async () => {
  const cmds = [];
  const toasts = [];
  let singleListing = {
    id: "off_single_mix",
    scene: "WHOLESALE",
    merchantId: "mer_mix",
    merchantName: "混批直营店",
    title: "单规格可混批纸杯",
    category: "PACKAGING",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    priceCents: 2000,
    tiers: [{ threshold: 10, unitPriceCents: 2000 }],
    available: 20,
    availability: "AVAILABLE",
    deliveryMethods: ["SHIP"],
    deliveryFeeCents: 0,
    images: [],
    siblingSkus: [],
    mixedPolicy: {
      id: "mix_1",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 12,
      quantityUnit: "箱",
      waiveSkuMinimum: true,
    },
  };

  const page = harness.mockPage(
    "detail",
    {
      request: async (url) => {
        if (url === "/api/categories") return [];
        if (url === "/api/catalog/off_single_mix") return singleListing;
        throw new Error("Unexpected url " + url);
      },
      command: async (name, body) => {
        cmds.push([name, plain(body)]);
        return { items: [{ listingId: "off_single_mix", quantity: body.items[0].delta }] };
      },
    },
    { showToast: (opts) => toasts.push(opts) },
  );

  page.onLoad({ id: "off_single_mix" });
  await page.load("off_single_mix");

  // Starts at minOrderQty=10, but canMinus=true down to cartMinQty=purchaseStep=2
  assert.equal(page.data.qty, "10");
  assert.equal(page.data.canMinus, true);
  assert.equal(page.data.canSubmit, true);
  assert.equal(page.data.canAddToCart, true);

  // Step down below minOrderQty: 10 -> 8 -> 6 -> 4 -> 2
  page.minus();
  assert.equal(page.data.qty, "8");
  assert.equal(page.data.canAddToCart, true);
  assert.equal(page.data.canSubmit, false);
  assert.match(page.data.qtyHint, /加入进货车.*混批/);

  // Buy Now at qty=8 must be blocked with clear prompt (no navigation)
  await page.buy();
  assert.equal(page._navCalls.length, 0);
  assert.match(page.data.error, /10箱/);

  // Add to Cart at qty=8 must succeed!
  await page.add();
  assert.deepEqual(cmds[0], [
    "cart.batchChange",
    { items: [{ listingId: "off_single_mix", delta: 8, selected: true }] },
  ]);
  assert.equal(toasts.at(-1).title, "已加入进货车");

  // Continue stepping down to cartMinQty=2
  page.minus(); // 6
  page.minus(); // 4
  page.minus(); // 2
  assert.equal(page.data.qty, "2");
  assert.equal(page.data.canMinus, false);
  assert.equal(page.data.canAddToCart, true);
  assert.equal(page.data.canSubmit, false);

  // Invalid non-multiple qty=3 blocks BOTH add-to-cart and buy
  page.qtyInput({ detail: { value: "3" } });
  assert.equal(page.data.canAddToCart, false);
  assert.equal(page.data.canSubmit, false);
  const cmdCount = cmds.length;
  await page.add();
  assert.equal(cmds.length, cmdCount);

  // Stock between step and minOrderQty (available=6, step=2, min=10): defaults to step=2 and allows cart!
  singleListing = { ...singleListing, available: 6 };
  await page.load("off_single_mix");
  assert.equal(page.data.qty, "2");
  assert.equal(page.data.item.soldOut, false);
  assert.equal(page.data.canAddToCart, true);
  assert.equal(page.data.canSubmit, false);
  await page.add();
  assert.equal(cmds.at(-1)[1].items[0].delta, 2);

  // Without waiveSkuMinimum: cannot step below minOrderQty=10 and qty=4 cannot add to cart
  singleListing = {
    ...singleListing,
    available: 20,
    mixedPolicy: { ...singleListing.mixedPolicy, waiveSkuMinimum: false },
  };
  await page.load("off_single_mix");
  assert.equal(page.data.qty, "10");
  assert.equal(page.data.canMinus, false);
  page.qtyInput({ detail: { value: "4" } });
  assert.equal(page.data.canAddToCart, false);
  assert.equal(page.data.canSubmit, false);
});
