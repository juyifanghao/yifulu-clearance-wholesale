import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../../clients/mini-program/", import.meta.url));
const plain = (value) => structuredClone(value);
const event = (dataset) => ({ currentTarget: { dataset } });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function resolveModule(parent, specifier) {
  assert.match(specifier, /^\.\.?\//);
  const filename = path.resolve(path.dirname(parent), specifier);
  const target = path.extname(filename) ? filename : filename + ".js";
  assert.ok(!path.relative(root, target).startsWith(".."));
  assert.ok(statSync(target).isFile());
  return target;
}

function harness() {
  const cache = new Map();
  const storage = new Map();
  const calls = [];
  const timers = [];
  const wx = {
    getStorageSync: (k) => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: (k) => storage.delete(k),
    setClipboardData({ data, success }) {
      calls.push(["clipboard", data]);
      success();
    },
  };
  for (const name of ["showToast", "setTabBarBadge", "removeTabBarBadge",
    "setNavigationBarTitle", "makePhoneCall", "stopPullDownRefresh",
    "navigateTo", "switchTab", "redirectTo"]) {
    wx[name] = (args) => calls.push([name, plain(args)]);
  }
  const api = {
    url: (v) => "origin" + v,
    session: () => null,
    go: (url) => calls.push(["go", url]),
    request: async (url) => { throw new Error("Unexpected request " + url); },
  };
  cache.set(path.join(root, "utils/api.js"), api);
  let page;
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(filename, "utf8"), {
      module, wx,
      require: (s) => load(resolveModule(filename, s)),
      setTimeout: (fn, delay) => timers.push({ fn, delay }),
      Page(definition) {
        page = Object.assign(definition, {
          setData(patch) { Object.assign(this.data, patch); },
        });
      },
    }, { filename });
    cache.set(filename, module.exports);
    return module.exports;
  }
  return {
    api, wx, calls, storage, timers,
    ui: load(path.join(root, "utils/ui.js")),
    page(name) {
      load(path.join(root, "pages", name, "index.js"));
      return page;
    },
  };
}

test("all mini-program utility dependencies resolve without cycles", () => {
  const done = new Set();
  const visiting = new Set();
  function visit(file) {
    if (done.has(file)) return;
    assert.ok(!visiting.has(file), "Cycle through " + file);
    visiting.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(/\brequire\s*\(([^)]*)\)/g)) {
      const literal = /^\s*(["'])([^"']+)\1\s*$/.exec(match[1]);
      assert.ok(literal, "Unresolved require in " + file);
      visit(resolveModule(file, literal[2]));
    }
    visiting.delete(file);
    done.add(file);
  }
  for (const name of readdirSync(path.join(root, "utils"))) {
    if (name.endsWith(".js")) visit(path.join(root, "utils", name));
  }
});

test("legacy barrel, display text, snapshots and navigation", async () => {
  const { ui, api, calls } = harness();
  assert.deepEqual(Object.keys(ui), ("money priceParts shortId accountLabel humanizeExplain form run state " +
    "orderStateText api go label mediaUrl images snapshotImageId snapshotThumb fallbackOrderThumb " +
    "specText matchedTier decorateListing filterAndSortListings categoryNames query specModel " +
    "stepQuantity quantityHint timeText getCartBadgeCount syncCartBadge refreshCartBadge quickAddToCart " +
    "getSearchHistory saveSearchHistory clearSearchHistory copyText").split(" "));
  assert.equal(ui.api, api);
  assert.equal(ui.money(null), "0.00");
  assert.deepEqual(plain(ui.priceParts(-123)), { text: "-1.23", int: "-1", dec: ".23" });
  assert.equal(ui.shortId("ord_abcdef123456"), "ABCDEF12");
  assert.equal(ui.accountLabel("usr_123abcde"), "买家 123ABC");
  assert.equal(ui.humanizeExplain("命中阶梯 >= 3，200 分"), "已享阶梯价 ≥3，¥2.00");
  assert.equal(ui.state("UNRECOGNIZED"), "UNRECOGNIZED");
  assert.equal(ui.label("cartStatus", "OK"), "");
  assert.equal(ui.orderStateText({ state: "CLOSED" }), "已关闭");
  for (const [method, shipped, expected] of [
    ["SHIP", {}, "待发货"], ["SHIP", { a: 2 }, "待收货"],
    ["PICKUP", {}, "待备货"], ["PICKUP", { a: 2 }, "待自提"],
  ]) assert.equal(ui.orderStateText({ state: "ACTIVE", delivery: { method }, shipped }), expected);
  assert.equal(ui.query({ q: "a &", z: 0, k: null, empty: "" }), "q=a%20%26&z=0");
  assert.equal(ui.timeText("2026-11-27T16:30:00Z"), "2026-11-28 00:30");
  assert.equal(ui.timeText("2026-11-27T10:30:23"), "2026-11-27 10:30");
  assert.equal(ui.snapshotImageId({ disclosureSnapshot: "broken" }), "");
  const line = { listingId: "a/b", orderId: "order", disclosureSnapshot: '{"images":["c d"]}' };
  assert.equal(ui.snapshotThumb(line), "origin/api/media/a%2Fb/c%20d");
  api.cachedOrderMedia = () => "cache";
  assert.equal(ui.snapshotThumb(line), "cache");
  api.downloadOrderMedia = async () => "tmp";
  const media = event({ orderId: "o", evidenceId: "i", lineId: "l" });
  assert.equal(await ui.fallbackOrderThumb(media, (...args) => calls.push(args)), "tmp");
  assert.deepEqual(calls.pop(), ["o", "i", "tmp", "l"]);
  api.downloadOrderMedia = async () => { throw Error(); };
  assert.equal(await ui.fallbackOrderThumb(media), "");
  assert.deepEqual(plain(ui.form({ ...event({ field: "q" }), detail: { value: "x" } })), { q: "x" });
  delete api.go;
  ui.go("/pages/home/index?q=1");
  ui.go("/detail", { redirect: true });
  ui.go("/detail");
  assert.deepEqual(calls.map(([name]) => name), ["switchTab", "redirectTo", "navigateTo"]);
});

const offer = { id: "a", scene: "WHOLESALE", category: "c", priceCents: 305,
  images: ["m"], availability: "AVAILABLE", available: 9, minOrderQty: 3,
  purchaseStep: 2, unit: "箱", specs: { 色: "白" } };

test("listing decoration, sorting, SKU selection and quantity limits", () => {
  const { ui } = harness();
  const tiers = [{ threshold: 3, unitPriceCents: 305 }, { threshold: 7, unitPriceCents: 210 }];
  const item = ui.decorateListing({ ...offer, tiers }, { c: "类别" });
  assert.equal(item.stockText, "现货 9箱");
  assert.equal(item.thumb, "origin/api/media/a/m");
  assert.equal(item.tierHint, "满7箱 ¥2.10");
  assert.equal(item.moqText, "3箱起批 · +2箱");
  assert.equal(item.categoryText, "类别");
  assert.equal(item.specBadge, "白");
  assert.equal(ui.specText(offer.specs), "色：白");
  assert.equal(ui.matchedTier(tiers, 1), tiers[0]);
  assert.equal(ui.matchedTier(tiers, 7), tiers[1]);
  const sold = { priceCents: 100, soldOut: true };
  const raw = [item, sold];
  assert.deepEqual(plain(ui.filterAndSortListings(raw, { sortBy: "PRICE_ASC" })), plain([sold, item]));
  assert.equal(raw[0], item);
  assert.deepEqual(plain(ui.filterAndSortListings(raw, { onlyInStock: true })), plain([item]));
  const black = { listingId: "b", specs: { 色: "黑" }, available: 0 };
  const model = ui.specModel([{ ...offer, listingId: "a" }, black], offer);
  assert.deepEqual(plain(model[0].values[1]), { value: "黑", selected: false, listingId: "b", soldOut: true });
  assert.equal(ui.stepQuantity(4, 1, 3, 2, 8), 5);
  assert.equal(ui.stepQuantity(4, -1, 3, 2, 8), 3);
  assert.equal(ui.stepQuantity(7, 1, 3, 2, 8), 7);
  assert.equal(ui.quantityHint(4, 3, 2, 8, "箱"), "数量须为 3箱 起，按 2箱 的整数倍增减");
  assert.equal(ui.quantityHint(7, 3, 2, 8, "箱"), "");
});

test("search storage bounds, clipboard success and storage failures", () => {
  const { ui, calls, wx } = harness();
  for (let i = 0; i < 10; i++) ui.saveSearchHistory(String(i));
  ui.saveSearchHistory(" 4 ");
  assert.deepEqual(plain(ui.getSearchHistory()), ["4", "9", "8", "7", "6", "5", "3", "2"]);
  assert.deepEqual(plain(ui.saveSearchHistory(" ")), plain(ui.getSearchHistory()));
  ui.clearSearchHistory();
  assert.deepEqual(plain(ui.getSearchHistory()), []);
  wx.getStorageSync = () => { throw Error(); };
  assert.deepEqual(plain(ui.getSearchHistory()), []);
  ui.copyText(" ");
  ui.copyText(" 123 ", "已复制");
  assert.deepEqual(calls, [["clipboard", "123"], ["showToast", { title: "已复制", icon: "none" }]]);
});

test("badge cache, session changes and asynchronous cart hydration", async () => {
  const { ui, api, calls, storage } = harness();
  api.session = () => ({});
  let reads = 0;
  api.request = async (url) => {
    assert.equal(url, "/api/cart");
    reads++;
    return { merchantGroups: [{ lines: [1, 2] }, null] };
  };
  assert.equal(ui.refreshCartBadge(), 0);
  await settle();
  assert.equal(ui.getCartBadgeCount(), 2);
  assert.equal(ui.refreshCartBadge(), 2);
  assert.equal(reads, 1);
  assert.equal(ui.syncCartBadge(101.8), 101);
  assert.deepEqual(calls.at(-1), ["setTabBarBadge", { index: 3, text: "99+" }]);
  api.session = () => null;
  assert.equal(ui.getCartBadgeCount(), 0);
  assert.equal(ui.refreshCartBadge(), 0);
  assert.ok(!storage.has("market.cart.badge"));
  assert.deepEqual(calls.at(-1), ["removeTabBarBadge", { index: 3 }]);
});

test("quick action guards, cart command, maximum stock and error state", async () => {
  const { page, api, calls } = harness();
  const home = page("home");
  const click = event({ id: offer.id });
  const requests = [];
  let existing = [];
  api.request = async (url) => {
    requests.push(url);
    return { version: 7, items: existing };
  };
  const changes = [];
  api.command = async (name, args) => {
    changes.push([name, plain(args)]);
    return { items: [offer] };
  };
  for (const items of [[], [{ ...offer, scene: "CLEARANCE" }], [{ ...offer, soldOut: true }],
    [{ ...offer, available: 2 }], [{ ...offer, siblingSkus: [1, 2] }]]) {
    home.setData({ items });
    await home.quickAction(click);
    assert.deepEqual(calls.pop(), ["go", "/pages/detail/index?id=a"]);
  }
  home.setData({ items: [offer] });
  api.requireLogin = () => false;
  await home.quickAction(click);
  assert.deepEqual(requests, []);
  api.requireLogin = () => true;
  await home.quickAction(click);
  assert.deepEqual(changes[0], ["cart.change", { listingId: "a", quantity: 3, expectedVersion: 7, selected: true }]);
  existing = [{ listingId: "a", quantity: 3 }];
  await home.quickAction(click);
  assert.equal(changes[1][1].quantity, 5);
  assert.deepEqual(calls.at(-1), ["showToast", { title: "已加购 +2箱", icon: "success" }]);
  existing[0].quantity = 9;
  await home.quickAction(click);
  assert.equal(changes.length, 2);
  assert.equal(calls.at(-1)[1].title, "已达最大可售库存");
  existing = [];
  api.command = async () => { throw Object.assign(Error("denied"), { forbidden: true, ref: "r" }); };
  await home.quickAction(click);
  assert.equal(home.data.authState, "FORBIDDEN");
  assert.equal(home.data.errorRef, "r");
  assert.equal(home.data.busy, false);
});

function catalogHarness(name) {
  const h = harness();
  const urls = [];
  const page = h.page(name);
  const shop = {
    shopName: "示例店", servicePhone: "111", categories: ["c", "other"],
    pickupPoints: [null, { enabled: false }, { name: "store" }],
  };
  h.api.request = async (url) => {
    urls.push(url);
    const { pathname, searchParams } = new URL(url, "https://example.test");
    switch (pathname) {
      case "/api/health": return { enabledScenes: ["WHOLESALE"] };
      case "/api/categories": return [{ code: "c", name: "类别" }];
      case "/api/shops/m%2F1": return shop;
      case "/api/catalog":
        if (searchParams.get("cursor") === "+2") {
          return { items: [{ ...offer, id: "b", priceCents: 90 }] };
        }
        return { items: [offer, { ...offer, id: "s", availability: "SOLD_OUT", priceCents: 1 }], nextCursor: "+2" };
      default: throw Error("Unexpected request " + url);
    }
  };
  return { ...h, page, urls };
}

for (const name of ["home", "clearance", "wholesale", "shop"]) {
  test(name + " loads, appends and filters decorated rows through page handlers", async () => {
    const { page, urls, calls } = catalogHarness(name);
    page.onLoad({ id: "m/1", q: "x" });
    await settle();
    const query = { home: "", shop: "merchantId=m%2F1",
      clearance: "scene=CLEARANCE&q=x", wholesale: "scene=WHOLESALE&q=x" }[name];
    const catalog = "/api/catalog?" + query;
    assert.equal(urls.at(-1), catalog);
    assert.equal(page.data.loaded, true);
    assert.equal(page.data.cursor, "+2");
    assert.equal(page.data.items[0].categoryText, "类别");
    const ids = () => Array.from(page.data.items, (row) => row.id);
    assert.deepEqual(ids(), ["a", "s"]);
    page.toggleInStock();
    page.togglePriceSort();
    page.onReachBottom();
    await settle();
    assert.equal(urls.at(-1), catalog + (query ? "&" : "") + "cursor=%2B2");
    assert.deepEqual(ids(), ["b", "a"]);
    assert.equal(page.data.cursor, "");
    const count = urls.length;
    page.onReachBottom();
    assert.equal(urls.length, count);
    page.togglePriceSort();
    assert.deepEqual(ids(), ["a", "b"]);
    page.toggleInStock();
    assert.deepEqual(ids(), ["a", "b", "s"]);
    page.resetSort();
    assert.deepEqual(ids(), ["a", "s", "b"]);
    page.openDetail(event({ id: "a/b" }));
    assert.deepEqual(calls.pop(), ["go", "/pages/detail/index?id=a%2Fb"]);
    if (name === "shop") {
      page.openShop();
      assert.deepEqual(calls, [["setNavigationBarTitle", { title: "示例店" }]]);
    } else {
      page.openShop(event({ id: "fallback", merchantId: "m/1" }));
      assert.deepEqual(calls.pop(), ["go", "/pages/shop/index?merchantId=m%2F1"]);
    }
    page.onPullDownRefresh();
    await settle();
    assert.deepEqual(ids(), ["a", "s"]);
    assert.equal(urls.at(-1), catalog);
    assert.equal(calls.at(-1)[0], "stopPullDownRefresh");
    assert.equal(urls.filter((url) => url.startsWith("/api/categories")).length, name === "shop" ? 2 : 1);
  });
}

for (const name of ["home", "clearance", "wholesale"]) {
  test(name + " search focus, history and category actions", async () => {
    const { page, urls, timers } = catalogHarness(name);
    page.onSearchFocus();
    page.onSearchBlur();
    assert.equal(page.data.searchFocused, true);
    assert.equal(timers[0].delay, 150);
    timers[0].fn();
    assert.equal(page.data.searchFocused, false);
    page.input({ detail: { value: "x &" } });
    await page.pickCategory(event({ code: "c" }));
    assert.match(urls.at(-1), /q=x%20%26&category=c$/);
    assert.deepEqual(plain(page.data.searchHistory), ["x &"]);
    await page.clearSearch();
    assert.ok(!urls.at(-1).includes("q="));
    const count = urls.length;
    await page.pickHistory(event({}));
    assert.equal(urls.length, count);
    await page.pickHistory(event({ q: "y" }));
    assert.deepEqual(plain(page.data.searchHistory), ["y", "x &"]);
    page.clearHistory();
    assert.deepEqual(plain(page.data.searchHistory), []);
  });
}

test("home health, account state and pending scene searches", async () => {
  const { page, urls, storage, calls, api } = catalogHarness("home");
  await page.pickScene(event({ scene: "CLEARANCE" }));
  assert.equal(page.data.clearanceEnabled, false);
  assert.equal(page.data.scene, "");
  assert.deepEqual(urls, ["/api/health", "/api/categories", "/api/catalog?"]);
  await page.pickScene(event({ scene: "CLEARANCE" }));
  assert.equal(urls.at(-1), "/api/catalog?");
  assert.equal(urls.filter((url) => url === "/api/health").length, 1);
  api.session = () => ({ userId: "usr_123abcde" });
  storage.set("market.cart.badge", 1);
  page.onShow();
  assert.equal(page.data.accountText, "买家 123ABC");
  page.input({ detail: { value: "query" } });
  for (const scene of ["Clearance", "Wholesale"]) {
    page["open" + scene]();
    assert.deepEqual(plain(storage.get("market.pending.search")), { scene: scene.toUpperCase(), q: "query" });
    assert.deepEqual(calls.at(-1), ["go", "/pages/" + scene.toLowerCase() + "/index"]);
  }
  const fallback = catalogHarness("home");
  const request = fallback.api.request;
  fallback.api.request = (url) => {
    if (url === "/api/health") throw Error("offline");
    return request(url);
  };
  await fallback.page.pickScene(event({ scene: "CLEARANCE" }));
  assert.equal(fallback.page.data.clearanceEnabled, true);
  assert.equal(fallback.urls.at(-1), "/api/catalog?scene=CLEARANCE");
});

for (const name of ["clearance", "wholesale"]) {
  test(name + " consumes a pending search only for its own scene", async () => {
    const { page, storage, urls } = catalogHarness(name);
    const scene = name.toUpperCase();
    const key = "market.pending.search";
    storage.set(key, { scene: "OTHER", q: "ignore" });
    page.onShow();
    assert.ok(storage.has(key));
    assert.deepEqual(urls, []);
    storage.set(key, { scene, q: "saved" });
    page.onShow();
    await settle();
    assert.ok(!storage.has(key));
    assert.deepEqual(urls, ["/api/categories?scene=" + scene, "/api/catalog?scene=" + scene + "&q=saved"]);
    assert.deepEqual(plain(page.data.searchHistory), ["saved"]);
    page.onShow();
    assert.equal(urls.length, 2);
  });
}

for (const endpoint of ["categories", "catalog"]) {
  test("clearance recovers from disabled scene at " + endpoint, async () => {
    const { page, api, urls, calls } = catalogHarness("clearance");
    const request = api.request;
    api.request = (url) => {
      if (url.startsWith("/api/" + endpoint + "?")) {
        throw Object.assign(Error("disabled"), { code: "SCENE_NOT_ENABLED" });
      }
      return request(url);
    };
    await page.more();
    assert.equal(page.data.sceneDisabled, true);
    assert.equal(page.data.loaded, true);
    assert.deepEqual(plain(page.data.items), []);
    assert.equal(page.data.cursor, "");
    assert.equal(page.data.error, "");
    page.goWholesale();
    assert.deepEqual(calls.pop(), ["go", "/pages/wholesale/index"]);
    api.request = request;
    await page.pickSaleMode(event({ mode: "PIECE" }));
    assert.equal(page.data.sceneDisabled, false);
    assert.equal(urls.at(-1), "/api/catalog?scene=CLEARANCE&saleMode=PIECE");
    api.request = async () => { throw Object.assign(Error("login"), { loginRequired: true }); };
    await page.more();
    assert.equal(page.data.authState, "LOGIN_REQUIRED");
    assert.equal(page.data.error, "login");
  });
}

test("shop metadata, scene filter, phone calls and missing merchant", async () => {
  const { page, calls, urls } = catalogHarness("shop");
  await page.reload();
  assert.deepEqual(urls, []);
  assert.equal(page.data.error, "未找到该店铺");
  page.onLoad({ merchantId: "m/1", id: "other" });
  await settle();
  assert.deepEqual(urls.slice(0, 2), ["/api/shops/m%2F1", "/api/categories"]);
  assert.equal(page.data.shopInitial, "示");
  assert.deepEqual(plain(page.data.shopCategories), ["类别", "other"]);
  assert.deepEqual(plain(page.data.pickupPoints), [{ name: "store" }]);
  page.call();
  page.callStore(event({ phone: "222" }));
  assert.deepEqual(calls.slice(-2), [["makePhoneCall", { phoneNumber: "111" }], ["makePhoneCall", { phoneNumber: "222" }]]);
  await page.pickScene(event({ scene: "CLEARANCE" }));
  assert.equal(urls.at(-1), "/api/catalog?merchantId=m%2F1&scene=CLEARANCE");
  assert.equal(urls.length, 4);
});

import "./fe-mp-checkout.test.mjs";
import "./fe-mp-detail.test.mjs";
import "./fe-mp-aftersales.test.mjs";
import "./fe-mp-order.test.mjs";

