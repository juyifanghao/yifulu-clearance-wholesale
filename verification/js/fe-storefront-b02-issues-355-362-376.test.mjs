import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import reactPlugin from "../../clients/admin-web/node_modules/@vitejs/plugin-react/dist/index.js";
import React, { act, createElement } from "../../clients/admin-web/node_modules/react/index.js";
import { createRoot } from "../../clients/admin-web/node_modules/react-dom/client.js";
import {
  createServer,
  createServerModuleRunner,
} from "../../clients/admin-web/node_modules/vite/dist/node/index.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.React = React;

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ADMIN_WEB_ROOT = path.join(REPO_ROOT, "clients/admin-web");

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

class FakeNode {
  constructor(nodeType, nodeName) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.parentNode = null;
    this.childNodes = [];
    this._text = "";
    this.ownerDocument = null;
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
  }
  get nodeValue() { return this._text; }
  set nodeValue(val) { this._text = String(val ?? ""); }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this._text;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (val !== "" && val !== null && val !== undefined) {
      const txt = new FakeNode(3, "#text");
      txt.nodeValue = String(val);
      txt.ownerDocument = this.ownerDocument;
      this.appendChild(txt);
    }
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    child.parentNode = this;
    this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument) {
    super(1, tagName.toUpperCase());
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.tabIndex = 0;
  }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get className() { return this.attributes.get("class") ?? ""; }
  set className(val) { this.attributes.set("class", String(val ?? "")); }
  setAttribute(name, val) {
    const str = String(val ?? "");
    this.attributes.set(name, str);
    if (name === "disabled") this.disabled = true;
    if (name === "value") this.value = str;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === "disabled") this.disabled = false;
  }
  addEventListener() {}
  removeEventListener() {}
  focus() {}
  blur() {}
}

function createStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function installFakeDom(t, initialHash = "#market") {
  const listeners = new Map();
  const scrollCalls = [];
  const doc = {
    nodeType: 9,
    documentElement: null,
    body: null,
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_ns, tag) { return new FakeElement(tag, doc); },
    createTextNode(text) {
      const n = new FakeNode(3, "#text");
      n.nodeValue = String(text ?? "");
      n.ownerDocument = doc;
      return n;
    },
    createComment(text) {
      const n = new FakeNode(8, "#comment");
      n.nodeValue = String(text ?? "");
      n.ownerDocument = doc;
      return n;
    },
    createDocumentFragment() {
      const n = new FakeNode(11, "#fragment");
      n.ownerDocument = doc;
      return n;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  const container = new FakeElement("div", doc);
  doc.body.appendChild(container);
  doc.defaultView = null;

  const location = {
    hash: initialHash,
    pathname: "/console/",
    search: "",
    href: `http://localhost:5173/console/${initialHash}`,
  };
  const win = {
    document: doc,
    location,
    scrollY: 0,
    HTMLIFrameElement: class HTMLIFrameElement {},
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    SVGElement: FakeElement,
    history: {
      pushState(_s, _t, url) { location.hash = String(url); },
      replaceState(_s, _t, url) { location.hash = String(url); },
    },
    scrollTo(xOrOpts, y) {
      if (typeof xOrOpts === "object" && xOrOpts !== null) {
        win.scrollY = xOrOpts.top ?? 0;
        scrollCalls.push(win.scrollY);
      } else {
        win.scrollY = y ?? 0;
        scrollCalls.push(win.scrollY);
      }
    },
    requestAnimationFrame(fn) {
      fn(0);
      return 1;
    },
    cancelAnimationFrame() {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of [...(listeners.get(evt.type) ?? [])]) fn(evt);
      return true;
    },
  };
  doc.defaultView = win;

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    CustomEvent: globalThis.CustomEvent,
  };
  const localSt = createStorage();
  const sessionSt = createStorage();
  win.localStorage = localSt;
  win.sessionStorage = sessionSt;
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localSt;
  globalThis.sessionStorage = sessionSt;
  globalThis.HTMLElement = FakeElement;
  globalThis.Node = FakeNode;
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };

  const roots = [];
  const createTrackedRoot = () => {
    const r = createRoot(container);
    roots.push(r);
    return r;
  };

  t.after(async () => {
    for (const r of roots) {
      await act(async () => {
        r.unmount();
        await flushMicrotasks(4);
      });
    }
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });

  return { win, doc, container, scrollCalls, createTrackedRoot };
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (node.nodeType === 1 && pred(node)) out.push(node);
  for (const child of node.childNodes ?? []) findAll(child, pred, out);
  return out;
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : {};
}

function patchObject(t, target, overrides) {
  const originals = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    originals.set(k, target[k]);
    target[k] = v;
  }
  t.after(() => {
    for (const [k, v] of originals) target[k] = v;
  });
}

describe("B02 Storefront & ShopView fixes (#355, #356, #357, #358, #359, #360, #361, #362, #376)", () => {
  let viteServer;
  let mods;

  before(async () => {
    viteServer = await createServer({
      root: ADMIN_WEB_ROOT,
      cacheDir: path.join(os.tmpdir(), `vite-test-b02-${process.pid}`),
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
      plugins: [reactPlugin()],
    });
    const runner = createServerModuleRunner(viteServer.environments.ssr);
    const rules = await runner.import("/src/pages/storefront/app/storefrontCatalogRules.ts");
    const reducer = await runner.import("/src/pages/storefront/app/storefrontFilterReducer.ts");
    const apiMod = await runner.import("/src/pages/storefront/storefrontApi.ts");
    const headerMod = await runner.import("/src/pages/storefront/StorefrontHeader.tsx");
    const catalogMod = await runner.import("/src/pages/storefront/CatalogGrid.tsx");
    const shopMod = await runner.import("/src/pages/storefront/ShopView.tsx");
    const appMod = await runner.import("/src/pages/storefront/StorefrontApp.tsx");
    const mainViewMod = await runner.import("/src/pages/storefront/app/StorefrontMainView.tsx");
    const cartMod = await runner.import("/src/pages/storefront/CartDrawer.tsx");
    const buyerCenterMod = await runner.import("/src/pages/storefront/BuyerCenterView.tsx");
    const sessionGuardMod = await runner.import("/src/services/sessionGuard.ts");
    mods = {
      rules,
      reducer,
      apiMod,
      StorefrontHeader: headerMod.StorefrontHeader,
      CatalogGrid: catalogMod.CatalogGrid,
      ProductCardGrid: catalogMod.ProductCardGrid,
      ShopView: shopMod.ShopView,
      StorefrontApp: appMod.StorefrontApp,
      StorefrontMainView: mainViewMod.StorefrontMainView,
      CartDrawer: cartMod.CartDrawer,
      BuyerCenterView: buyerCenterMod.BuyerCenterView,
      sessionGuardMod,
    };
  });

  after(async () => {
    if (viteServer) await viteServer.close();
  });

  test("#355 resolveCatalogItemSellability handles regular MOQ, waiveSkuMinimum, purchaseStep, clearance, and hides quick-add on cards", async (t) => {
    const { resolveCatalogItemSellability } = mods.rules;

    // 1. Regular wholesale stock < MOQ -> insufficientForMoq & unpurchasable
    const lowStockWholesale = {
      id: "W-LOW",
      scene: "WHOLESALE",
      merchantId: "M-1",
      merchantName: "源头厂",
      title: "一次性奶茶杯",
      category: "PACKAGING",
      priceCents: 1200,
      unit: "箱",
      minOrderQty: 10,
      purchaseStep: 2,
      available: 5,
      availability: "AVAILABLE",
    };
    const rLow = resolveCatalogItemSellability(lowStockWholesale);
    assert.equal(rLow.waiveMinimum, false);
    assert.equal(rLow.effectiveMinQty, 10);
    assert.equal(rLow.insufficientForMoq, true);
    assert.equal(rLow.unpurchasable, true);
    assert.equal(rLow.badgeLabel, "库存不足起批（仅剩 5箱）");

    // 2. Mixed policy waiveSkuMinimum=true with available >= purchaseStep -> purchasable!
    const waivedOk = {
      ...lowStockWholesale,
      id: "W-WAIVE-OK",
      available: 4,
      purchaseStep: 2,
      mixedPolicy: {
        id: "MP-1",
        enabled: true,
        thresholdType: "QUANTITY",
        minimum: 20,
        waiveSkuMinimum: true,
      },
    };
    const rWaivedOk = resolveCatalogItemSellability(waivedOk);
    assert.equal(rWaivedOk.waiveMinimum, true);
    assert.equal(rWaivedOk.effectiveMinQty, 2);
    assert.equal(rWaivedOk.insufficientForMoq, false);
    assert.equal(rWaivedOk.unpurchasable, false);

    // 3. Mixed policy waiveSkuMinimum=true with available < purchaseStep -> insufficientForMoq!
    const waivedTooLow = { ...waivedOk, id: "W-WAIVE-LOW", available: 1, purchaseStep: 2 };
    const rWaivedLow = resolveCatalogItemSellability(waivedTooLow);
    assert.equal(rWaivedLow.effectiveMinQty, 2);
    assert.equal(rWaivedLow.insufficientForMoq, true);
    assert.equal(rWaivedLow.unpurchasable, true);

    // 4. Clearance with available=1 -> purchasable regardless of minOrderQty
    const clearance = {
      id: "C-1",
      scene: "CLEARANCE",
      merchantId: "M-2",
      merchantName: "清仓商",
      title: "展示货架",
      category: "DISPLAY",
      priceCents: 50000,
      saleMode: "TAKE_ALL",
      available: 1,
      availability: "AVAILABLE",
    };
    const rClr = resolveCatalogItemSellability(clearance);
    assert.equal(rClr.insufficientForMoq, false);
    assert.equal(rClr.unpurchasable, false);

    // 5. Render ProductCardGrid: lowStockWholesale shows badge & hides quick-add; waivedOk renders quick-add
    const { container, createTrackedRoot } = installFakeDom(t);
    let quickAddCalls = 0;
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.ProductCardGrid, {
          items: [lowStockWholesale, waivedOk],
          onSelectProduct: () => {},
          onQuickAddToCart: async () => { quickAddCalls += 1; },
        }),
      );
      await flushMicrotasks(4);
    });
    const cards = findAll(container, (el) => el.tagName === "ARTICLE");
    assert.equal(cards.length, 2);
    assert.match(cards[0].textContent, /库存不足起批（仅剩 5箱）/);
    assert.equal(
      findAll(cards[0], (el) => el.className.includes("sf-card-quick-btn")).length,
      0,
      "quick-add button must be hidden when wholesale stock < effective MOQ",
    );
    const waivedBtns = findAll(cards[1], (el) => el.className.includes("sf-card-quick-btn"));
    assert.equal(waivedBtns.length, 1);
    assert.equal(quickAddCalls, 0);

    // 6. StorefrontApp quick-add guard rejects unpurchasable item with warning toast and never calls addItemsToCart
    const notices = [];
    let addApiCalls = 0;
    patchObject(t, mods.apiMod.storefrontApi, {
      hasSessionToken: () => false,
      fetchStorefrontCapabilities: async () => mods.rules.DEFAULT_STOREFRONT_CAPABILITIES,
      loadCategories: async () => [],
      loadCatalog: async () => [lowStockWholesale],
      addItemsToCart: async () => {
        addApiCalls += 1;
        return { items: [], groups: [] };
      },
    });
    await act(async () => {
      root.render(
        createElement(mods.StorefrontApp, {
          user: { id: "u_buyer", login: "buyer", platformRoles: [] },
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      );
      await flushMicrotasks(10);
    });
    assert.equal(addApiCalls, 0);
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-card-quick-btn")).length,
      0,
    );
    const dataHookSrc = fs.readFileSync(
      path.join(ADMIN_WEB_ROOT, "src/pages/storefront/app/useStorefrontCatalogAndBuyerData.ts"),
      "utf8",
    );
    assert.match(dataHookSrc, /resolveCatalogItemSellability\(item\)/);
    assert.match(dataHookSrc, /sellability\.unpurchasable \|\| qty > item\.available/);
  });

  test("#356 pre-scene channel tab counts reflect non-scene filters on both homepage and ShopView", async (t) => {
    const { computeSceneCounts } = mods.rules;
    const catalog = [
      {
        id: "W1", scene: "WHOLESALE", merchantId: "M1", merchantName: "自营仓",
        sellerType: "SELF_OPERATED", category: "TOOLS", title: "扳手套装", skuCode: "SKU-T1",
        priceCents: 1000, available: 50, availability: "AVAILABLE", deliveryMethods: ["PICKUP"],
      },
      {
        id: "W2", scene: "WHOLESALE", merchantId: "M1", merchantName: "自营仓",
        sellerType: "FACTORY", category: "HOME", title: "收纳箱", skuCode: "SKU-H1",
        priceCents: 2000, available: 50, availability: "AVAILABLE", deliveryMethods: ["SHIP"],
      },
      {
        id: "C1", scene: "CLEARANCE", merchantId: "M1", merchantName: "自营仓",
        sellerType: "SELF_OPERATED", category: "TOOLS", title: "清仓工具柜", skuCode: "SKU-C1",
        priceCents: 8000, available: 2, availability: "AVAILABLE", deliveryMethods: ["PICKUP"],
      },
    ];

    const byCat = computeSceneCounts(catalog, { selectedCategory: "TOOLS" });
    assert.deepEqual(byCat, { all: 2, wholesale: 1, clearance: 1 });

    const bySeller = computeSceneCounts(catalog, { sellerFilter: "FACTORY" });
    assert.deepEqual(bySeller, { all: 1, wholesale: 1, clearance: 0 });

    const byPickup = computeSceneCounts(catalog, { pickupOnly: true });
    assert.deepEqual(byPickup, { all: 2, wholesale: 1, clearance: 1 });

    // Render ShopView and filter by shopQuery -> channel tabs update to pre-scene counts!
    const { container, createTrackedRoot } = installFakeDom(t);
    patchObject(t, mods.apiMod.storefrontApi, {
      loadShop: async () => ({ merchantId: "M1", shopName: "易富路直营店", categories: ["TOOLS", "HOME"] }),
      loadCatalog: async () => catalog,
    });
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.ShopView, {
          merchantId: "M1",
          categories: [{ code: "TOOLS", name: "五金" }, { code: "HOME", name: "家居" }],
          onBackToMarket: () => {},
          onSelectProduct: () => {},
        }),
      );
      await flushMicrotasks(10);
    });
    const tabText = () =>
      findAll(container, (el) => el.getAttribute("role") === "tab").map((el) => el.textContent.trim());
    assert.deepEqual(tabText(), ["全部在售 3", "源头批发 2", "企业清仓 1"]);

    // Filter by shop category TOOLS -> counts become 2 / 1 / 1
    const toolsCatBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "五金",
    )[0];
    await act(async () => {
      getReactProps(toolsCatBtn).onClick();
      await flushMicrotasks(4);
    });
    assert.deepEqual(tabText(), ["全部在售 2", "源头批发 1", "企业清仓 1"]);
  });

  test("#357 search history is user-scoped, capped at 80 chars, ignores legacy global key, and CSS applies single-line ellipsis", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const {
      SEARCH_KEYWORD_MAX_LENGTH,
      searchHistoryStorageKey,
      loadSearchHistory,
      saveSearchHistoryTerm,
    } = mods.rules;

    assert.equal(SEARCH_KEYWORD_MAX_LENGTH, 80);
    assert.equal(searchHistoryStorageKey(null), "yifulu.search.history.v1.guest");
    assert.equal(searchHistoryStorageKey("userA"), "yifulu.search.history.v1.userA");
    assert.equal(searchHistoryStorageKey("userB"), "yifulu.search.history.v1.userB");

    // Seed legacy unscoped key — must never leak to guest or logged-in users!
    localStorage.setItem("yifulu.search.history.v1", JSON.stringify(["敏感历史词"]));
    assert.deepEqual(loadSearchHistory(null), []);
    assert.deepEqual(loadSearchHistory("userA"), []);

    // Isolation between userA, userB, and guest + 80-char truncation
    const longTerm = "超长搜索关键词".repeat(20);
    saveSearchHistoryTerm(longTerm, "userA");
    saveSearchHistoryTerm("钢制货架", "userB");
    saveSearchHistoryTerm("游客热词", null);

    assert.equal(loadSearchHistory("userA")[0].length, 80);
    assert.deepEqual(loadSearchHistory("userB"), ["钢制货架"]);
    assert.deepEqual(loadSearchHistory(null), ["游客热词"]);

    // Render StorefrontHeader and switch userA -> userB -> guest
    const baseProps = {
      pageView: "market",
      scene: "ALL",
      keyword: "",
      cartCount: 0,
      onSceneChange: () => {},
      onKeywordChange: () => {},
      onClearKeyword: () => {},
      onSearchSubmit: () => {},
      onHotKeyword: () => {},
      onGoHome: () => {},
      onOpenCart: () => {},
      onOpenBuyerCenter: () => {},
      onOpenAuth: () => {},
      onOpenShopApply: () => {},
      onSwitchWorkspace: () => {},
      onLogout: () => {},
    };
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.StorefrontHeader, {
          ...baseProps,
          user: { id: "userA", login: "alice", platformRoles: [] },
          userId: "userA",
        }),
      );
      await flushMicrotasks(4);
    });
    const input = findAll(container, (el) => el.tagName === "INPUT")[0];
    assert.equal(input.getAttribute("maxLength") ?? String(getReactProps(input).maxLength), "80");

    // Focus input -> shows userA history
    await act(async () => {
      getReactProps(input).onFocus();
      await flushMicrotasks(4);
    });
    let chips = findAll(container, (el) => el.className.includes("sf-history-term-btn"));
    assert.equal(chips.length, 1);
    assert.equal(chips[0].textContent.length, 80);
    assert.equal(chips[0].getAttribute("title").length, 80);

    // Switch to userB -> reloads userB history, never shows userA history
    await act(async () => {
      root.render(
        createElement(mods.StorefrontHeader, {
          ...baseProps,
          user: { id: "userB", login: "bob", platformRoles: [] },
          userId: "userB",
        }),
      );
      await flushMicrotasks(4);
    });
    await act(async () => {
      getReactProps(findAll(container, (el) => el.tagName === "INPUT")[0]).onFocus();
      await flushMicrotasks(4);
    });
    chips = findAll(container, (el) => el.className.includes("sf-history-term-btn"));
    assert.deepEqual(chips.map((c) => c.textContent), ["钢制货架"]);

    // Verify CSS ellipsis rule in 01-base-header-hero.css
    const heroCss = fs.readFileSync(
      path.join(ADMIN_WEB_ROOT, "src/styles/storefront/01-base-header-hero.css"),
      "utf8",
    );
    assert.match(heroCss, /\.sf-history-term-btn\s*\{[^}]*max-width:\s*180px/);
    assert.match(heroCss, /\.sf-history-term-btn\s*\{[^}]*text-overflow:\s*ellipsis/);
  });

  test("#358 capability gating hides disabled scenes, seller types, and external merchant apply CTAs", async (t) => {
    const { resolveStorefrontCapabilities } = mods.rules;
    const modeACaps = resolveStorefrontCapabilities({
      enabledScenes: ["WHOLESALE"],
      allowedSellerTypes: ["SELF_OPERATED"],
    });
    assert.equal(modeACaps.wholesaleEnabled, true);
    assert.equal(modeACaps.clearanceEnabled, false);
    assert.equal(modeACaps.externalMerchantEntryEnabled, false);

    const { container, createTrackedRoot } = installFakeDom(t);
    const root = createTrackedRoot();

    // 1. StorefrontHeader hides 清仓捡漏 & 免费开店
    await act(async () => {
      root.render(
        createElement(mods.StorefrontHeader, {
          user: null,
          userId: null,
          capabilities: modeACaps,
          pageView: "market",
          scene: "ALL",
          keyword: "",
          cartCount: 0,
          onSceneChange: () => {},
          onKeywordChange: () => {},
          onClearKeyword: () => {},
          onSearchSubmit: () => {},
          onHotKeyword: () => {},
          onGoHome: () => {},
          onOpenCart: () => {},
          onOpenBuyerCenter: () => {},
          onOpenAuth: () => {},
          onOpenShopApply: () => {},
          onSwitchWorkspace: () => {},
          onLogout: () => {},
        }),
      );
      await flushMicrotasks(4);
    });
    assert.doesNotMatch(container.textContent, /清仓捡漏/);
    assert.doesNotMatch(container.textContent, /免费开店/);
    assert.match(container.textContent, /源头批发/);

    // 2. CatalogGrid hides clearance hero card, seller type row, clearance tab, and apply banner
    await act(async () => {
      root.render(
        createElement(mods.CatalogGrid, {
          user: null,
          capabilities: modeACaps,
          buyerStats: { pendingPay: 0, pendingReceive: 0, pendingPickup: 0, activeInquiries: 0 },
          categories: [],
          allItems: [],
          filteredItems: [],
          loading: false,
          error: "",
          scene: "ALL",
          selectedCategory: "ALL",
          sellerFilter: "ALL",
          pickupOnly: false,
          sortBy: "RECOMMENDED",
          keyword: "",
          onSceneChange: () => {},
          onCategoryChange: () => {},
          onSellerFilterChange: () => {},
          onPickupOnlyChange: () => {},
          onSortChange: () => {},
          onClearKeyword: () => {},
          onResetFilters: () => {},
          onSelectProduct: () => {},
          onQuickAddToCart: async () => {},
          onOpenShop: () => {},
          onOpenAuth: () => {},
          onOpenShopApply: () => {},
          onOpenBuyerCenter: () => {},
          onRetry: () => {},
        }),
      );
      await flushMicrotasks(4);
    });
    assert.doesNotMatch(container.textContent, /企业闲置与尾货清仓/);
    assert.doesNotMatch(container.textContent, /卖家类型：/);
    assert.doesNotMatch(container.textContent, /企业清仓/);
    assert.doesNotMatch(container.textContent, /工厂\/批发商免费入驻/);

    // 3. ShopView hides 企业清仓 tab when clearanceEnabled=false
    patchObject(t, mods.apiMod.storefrontApi, {
      loadShop: async () => ({ merchantId: "M1", shopName: "自营旗舰店" }),
      loadCatalog: async () => [],
    });
    await act(async () => {
      root.render(
        createElement(mods.ShopView, {
          merchantId: "M1",
          categories: [],
          capabilities: modeACaps,
          onBackToMarket: () => {},
          onSelectProduct: () => {},
        }),
      );
      await flushMicrotasks(8);
    });
    assert.doesNotMatch(container.textContent, /企业清仓/);
    assert.match(container.textContent, /源头批发/);
  });

  test("#359 unified keyword search matches skuCode/description/title/merchantName and typing in header does not leave ShopView", async (t) => {
    const { matchesCatalogKeyword } = mods.rules;
    const item = {
      id: "L-SKU",
      scene: "WHOLESALE",
      merchantId: "M-9",
      merchantName: "华东包装厂",
      title: "透明封箱胶带",
      skuCode: "TAPE-60MM-X9",
      description: "高粘加厚耐磨型",
      category: "PACKAGING",
      priceCents: 1500,
      available: 200,
      availability: "AVAILABLE",
    };
    assert.equal(matchesCatalogKeyword(item, "tape-60mm"), true);
    assert.equal(matchesCatalogKeyword(item, "加厚耐磨"), true);
    assert.equal(matchesCatalogKeyword(item, "华东包装"), true);
    assert.equal(matchesCatalogKeyword(item, "封箱"), true);
    assert.equal(matchesCatalogKeyword(item, "不存在的词"), false);

    // Mount StorefrontApp on #market/shop/M-9 -> typing in header search must stay on ShopView!
    const { win, container, createTrackedRoot } = installFakeDom(t, "#market/shop/M-9");
    patchObject(t, mods.apiMod.storefrontApi, {
      hasSessionToken: () => false,
      fetchStorefrontCapabilities: async () => mods.rules.DEFAULT_STOREFRONT_CAPABILITIES,
      loadCategories: async () => [],
      loadCatalog: async () => [item],
      loadShop: async () => ({ merchantId: "M-9", shopName: "华东包装旗舰店" }),
    });
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.StorefrontApp, {
          user: null,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });
    assert.equal(win.location.hash, "#market/shop/M-9");
    assert.match(container.textContent, /华东包装旗舰店/);

    // Typing in header search does NOT kick user off ShopView
    const searchForm = findAll(
      container,
      (el) => el.tagName === "FORM" && el.className.includes("sf-search-box"),
    )[0];
    const searchInput = findAll(searchForm, (el) => el.tagName === "INPUT")[0];
    await act(async () => {
      getReactProps(searchInput).onChange({ target: { value: "TAPE-60MM" } });
      await flushMicrotasks(6);
    });
    assert.equal(win.location.hash, "#market/shop/M-9", "typing must NOT navigate away from ShopView");

    // Submitting search navigates to #market and matches by skuCode!
    await act(async () => {
      getReactProps(searchForm).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks(8);
    });
    assert.equal(win.location.hash, "#market");
    const titles = findAll(container, (el) => el.className.includes("sf-card-title")).map((e) =>
      e.getAttribute("title"),
    );
    assert.deepEqual(titles, ["透明封箱胶带"]);
  });

  test("#360 shopLogoUrl builds encoded URL and ShopView renders logo <img> with fallback on error", async (t) => {
    assert.match(
      mods.apiMod.shopLogoUrl("M/100"),
      /\/api\/shops\/M%2F100\/logo$/,
    );

    const { container, createTrackedRoot } = installFakeDom(t);
    patchObject(t, mods.apiMod.storefrontApi, {
      loadShop: async () => ({
        merchantId: "M-LOGO",
        shopName: "星辰五金厂",
        logoRef: "ev_logo_1",
      }),
      loadCatalog: async () => [],
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.ShopView, {
          merchantId: "M-LOGO",
          categories: [],
          onBackToMarket: () => {},
          onSelectProduct: () => {},
        }),
      );
      await flushMicrotasks(10);
    });

    const img = findAll(container, (el) => el.tagName === "IMG" && el.className.includes("sf-shop-logo-img"))[0];
    assert.ok(img, "ShopView must render <img> with className sf-shop-logo-img when logoRef is present");
    assert.match(img.getAttribute("src"), /\/api\/shops\/M-LOGO\/logo$/);

    // Trigger image error -> falls back to shop initial character
    await act(async () => {
      getReactProps(img).onError();
      await flushMicrotasks(4);
    });
    assert.equal(
      findAll(container, (el) => el.tagName === "IMG" && el.className.includes("sf-shop-logo-img")).length,
      0,
    );
    const logoBox = findAll(container, (el) => el.className.includes("sf-shop-logo-lg"))[0];
    assert.equal(logoBox.textContent.trim(), "星");
  });

  test("#361 compareCatalogByMoqAsc places CLEARANCE+TAKE_ALL after low-MOQ wholesale and piece clearance", () => {
    const { compareCatalogByMoqAsc } = mods.rules;
    const takeAllExpensive = {
      id: "C-ALL-2", scene: "CLEARANCE", saleMode: "TAKE_ALL",
      minOrderQty: 1, priceCents: 90000, title: "整批设备B", merchantId: "M1", merchantName: "甲", category: "EQUIPMENT", available: 1, availability: "AVAILABLE",
    };
    const takeAllCheaper = {
      id: "C-ALL-1", scene: "CLEARANCE", saleMode: "TAKE_ALL",
      minOrderQty: 1, priceCents: 30000, title: "整批设备A", merchantId: "M1", merchantName: "甲", category: "EQUIPMENT", available: 1, availability: "AVAILABLE",
    };
    const wholesale5 = {
      id: "W-5", scene: "WHOLESALE", minOrderQty: 5, priceCents: 1500,
      title: "5件起批", merchantId: "M1", merchantName: "甲", category: "TOOLS", available: 50, availability: "AVAILABLE",
    };
    const wholesale20 = {
      id: "W-20", scene: "WHOLESALE", minOrderQty: 20, priceCents: 800,
      title: "20件起批", merchantId: "M1", merchantName: "甲", category: "TOOLS", available: 50, availability: "AVAILABLE",
    };
    const pieceClearance = {
      id: "C-PIECE", scene: "CLEARANCE", saleMode: "PIECE", minOrderQty: 1, priceCents: 4000,
      title: "单件清仓", merchantId: "M1", merchantName: "甲", category: "TOOLS", available: 3, availability: "AVAILABLE",
    };

    const sorted = [takeAllExpensive, wholesale20, takeAllCheaper, wholesale5, pieceClearance]
      .sort(compareCatalogByMoqAsc)
      .map((x) => x.id);
    assert.deepEqual(sorted, ["C-PIECE", "W-5", "W-20", "C-ALL-1", "C-ALL-2"]);
  });

  test("#362 Logo/Home click resets all filters and ShopView back restores catalog scroll position", async (t) => {
    const { win, container, scrollCalls, createTrackedRoot } = installFakeDom(t, "#market");
    const items = [
      {
        id: "L-1", scene: "WHOLESALE", merchantId: "M-1", merchantName: "第一源头厂",
        sellerType: "FACTORY", category: "TOOLS", title: "扳手", priceCents: 1000,
        available: 100, availability: "AVAILABLE", minOrderQty: 5, deliveryMethods: ["PICKUP"],
      },
      {
        id: "L-2", scene: "CLEARANCE", merchantId: "M-2", merchantName: "清仓商行",
        sellerType: "MERCHANT", category: "HOME", title: "清仓收纳盒", priceCents: 2000,
        available: 20, availability: "AVAILABLE", saleMode: "PIECE", deliveryMethods: ["SHIP"],
      },
    ];
    patchObject(t, mods.apiMod.storefrontApi, {
      hasSessionToken: () => false,
      fetchStorefrontCapabilities: async () => mods.rules.DEFAULT_STOREFRONT_CAPABILITIES,
      loadCategories: async () => [
        { code: "TOOLS", name: "五金工具" },
        { code: "HOME", name: "家居收纳" },
      ],
      loadCatalog: async () => items,
      loadShop: async () => ({ merchantId: "M-1", shopName: "第一源头厂店铺" }),
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.StorefrontApp, {
          user: null,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    // Apply a filter (select 五金工具) -> only 1 item visible
    const toolsBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "五金工具",
    )[0];
    await act(async () => {
      getReactProps(toolsBtn).onClick();
      await flushMicrotasks(6);
    });
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 1);

    // Scroll down to 480px, then click shop entry on card -> opens ShopView at scroll 0
    win.scrollY = 480;
    const shopBtn = findAll(container, (el) => el.className.includes("sf-card-shop-btn"))[0];
    await act(async () => {
      getReactProps(shopBtn).onClick({ stopPropagation: () => {} });
      await flushMicrotasks(12);
    });
    assert.equal(win.location.hash, "#market/shop/M-1");
    assert.equal(win.scrollY, 0);

    // Click 返回商品列表 in ShopView -> returns to #market and restores scrollY=480 (preserving filters!)
    const backBtn = findAll(container, (el) => el.className.includes("sf-back-btn"))[0];
    await act(async () => {
      getReactProps(backBtn).onClick();
      await flushMicrotasks(8);
    });
    assert.equal(win.location.hash, "#market");
    assert.equal(scrollCalls[scrollCalls.length - 1], 480, "ShopView back must restore savedScrollYRef");
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 1);

    // Click brand Logo -> dispatches RESET_ALL so both items are visible again!
    const brandBtn = findAll(container, (el) => el.className.includes("sf-brand"))[0];
    await act(async () => {
      getReactProps(brandBtn).onClick();
      await flushMicrotasks(8);
    });
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 2);
  });

  test("#376 RESET_TO_CATEGORY atomically clears stale scene/sellerType/keyword/pickupOnly/sort and MainView uses it", () => {
    const { INITIAL_STOREFRONT_FILTER_STATE, storefrontFilterReducer } = mods.reducer;
    const dirtyState = {
      scene: "CLEARANCE",
      keywordInput: "旧词",
      appliedKeyword: "旧词",
      selectedCategory: "HOME",
      sellerFilter: "FACTORY",
      pickupOnly: true,
      sortBy: "PRICE_DESC",
    };
    const next = storefrontFilterReducer(dirtyState, {
      type: "RESET_TO_CATEGORY",
      category: "TOOLS",
    });
    assert.deepEqual(next, {
      ...INITIAL_STOREFRONT_FILTER_STATE,
      selectedCategory: "TOOLS",
    });

    const mainViewSrc = fs.readFileSync(
      path.join(ADMIN_WEB_ROOT, "src/pages/storefront/app/StorefrontMainView.tsx"),
      "utf8",
    );
    assert.match(mainViewSrc, /dispatchFilter\(\{\s*type:\s*"RESET_TO_CATEGORY",\s*category:\s*code\s*\}\)/);
    assert.match(mainViewSrc, /onSelectCategory=\{\(code\)\s*=>\s*\{[\s\S]*?onNavigateToMarket\(\)/);
  });

  test("#389 (#357 residual): StorefrontApp clears search keyword on logout, user switch, and session expiry while preserving guest-to-login search", async (t) => {
    const { win, container, createTrackedRoot } = installFakeDom(t, "#market");
    const items = [
      {
        id: "W-1", scene: "WHOLESALE", merchantId: "M-1", merchantName: "自营总仓",
        sellerType: "SELF_OPERATED", category: "PACKAGING", title: "加厚封箱胶带", priceCents: 1200,
        available: 100, availability: "AVAILABLE", minOrderQty: 5, deliveryMethods: ["SHIP"],
      },
      {
        id: "W-2", scene: "WHOLESALE", merchantId: "M-1", merchantName: "自营总仓",
        sellerType: "SELF_OPERATED", category: "TOOLS", title: "工业美工刀", priceCents: 800,
        available: 80, availability: "AVAILABLE", minOrderQty: 5, deliveryMethods: ["SHIP"],
      },
    ];
    patchObject(t, mods.apiMod.storefrontApi, {
      hasSessionToken: () => false,
      fetchStorefrontCapabilities: async () => mods.rules.DEFAULT_STOREFRONT_CAPABILITIES,
      loadCategories: async () => [],
      loadCatalog: async () => items,
      loadCart: async () => ({ items: [], merchantGroups: [] }),
      loadBuyerOrders: async () => [],
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
    });

    const userA = { id: "user-a", login: "buyerA", scopes: ["BUYER"], platformRoles: [] };
    const userB = { id: "user-b", login: "buyerB", scopes: ["BUYER"], platformRoles: [] };
    let currentUser = userA;
    const root = createTrackedRoot();
    const renderApp = async (nextUser, onLogoutImpl = async () => {}) => {
      currentUser = nextUser;
      await act(async () => {
        root.render(
          createElement(mods.StorefrontApp, {
            user: currentUser,
            onUserChange: () => {},
            onSwitchWorkspace: () => {},
            onLogout: onLogoutImpl,
            onNotify: () => {},
          }),
        );
        await flushMicrotasks(12);
      });
    };

    // 1. Account A types & submits keyword, then clicks logout -> keywordInput & appliedKeyword clear immediately
    let logoutTriggered = 0;
    await renderApp(userA, async () => {
      logoutTriggered += 1;
    });
    const searchInput = () => findAll(container, (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "搜索商品关键词")[0];
    const searchForm = () => findAll(container, (el) => el.tagName === "FORM" && el.className.includes("sf-search-box"))[0];
    await act(async () => {
      getReactProps(searchInput()).onFocus();
      getReactProps(searchInput()).onChange({ target: { value: "胶带" } });
      await flushMicrotasks(4);
    });
    await act(async () => {
      getReactProps(searchForm()).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks(6);
    });
    assert.equal(searchInput().value, "胶带");
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 1);

    const logoutBtn = findAll(container, (el) => el.tagName === "BUTTON" && el.className.includes("sf-util-logout"))[0];
    await act(async () => {
      getReactProps(logoutBtn).onClick();
      await flushMicrotasks(6);
    });
    assert.equal(logoutTriggered, 1);
    assert.equal(searchInput().value, "", "onLogout click must clear keywordInput immediately");
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 2, "onLogout click must clear appliedKeyword immediately");
    assert.equal(findAll(container, (el) => el.className.includes("sf-search-history-pop")).length, 0);
    await renderApp(null);

    // 2. Guest search -> login preserves guest search
    await act(async () => {
      getReactProps(searchInput()).onChange({ target: { value: "美工刀" } });
      await flushMicrotasks(4);
      getReactProps(searchForm()).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks(6);
    });
    assert.equal(searchInput().value, "美工刀");
    await renderApp(userA);
    assert.equal(searchInput().value, "美工刀", "guest -> login should preserve guest search keyword");

    // 3. Direct user switch (userA -> userB) clears keyword
    await renderApp(userB);
    assert.equal(searchInput().value, "", "switching userA -> userB must clear keywordInput");
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 2);

    // 4. SESSION_EXPIRED_EVENT clears keyword
    await act(async () => {
      getReactProps(searchInput()).onChange({ target: { value: "胶带" } });
      await flushMicrotasks(4);
      getReactProps(searchForm()).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks(6);
    });
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 1);
    await act(async () => {
      win.dispatchEvent(new CustomEvent(mods.sessionGuardMod.SESSION_EXPIRED_EVENT));
      await flushMicrotasks(8);
    });
    assert.equal(searchInput().value, "", "SESSION_EXPIRED_EVENT must clear keywordInput");
    assert.equal(findAll(container, (el) => el.className.includes("sf-card-title")).length, 2);
  });

  test("#389 (#358 residual): Single-scene self-operated mode hides all static clearance & third-party elements", async (t) => {
    const { resolveStorefrontCapabilities } = mods.rules;
    const modeACaps = resolveStorefrontCapabilities({
      enabledScenes: ["WHOLESALE"],
      allowedSellerTypes: ["SELF_OPERATED"],
    });
    const clearanceOnlyCaps = resolveStorefrontCapabilities({
      enabledScenes: ["CLEARANCE"],
      allowedSellerTypes: ["SELF_OPERATED"],
    });

    const { container, createTrackedRoot } = installFakeDom(t, "#market");
    patchObject(t, mods.apiMod.storefrontApi, {
      hasSessionToken: () => false,
      fetchStorefrontCapabilities: async () => modeACaps,
      loadCategories: async () => [],
      loadCatalog: async () => [],
      loadCart: async () => ({ items: [], merchantGroups: [] }),
      loadBuyerOrders: async () => [],
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
    });

    const user = { id: "u-389", login: "buyer389", scopes: ["BUYER"], platformRoles: [] };
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(mods.StorefrontApp, {
          user,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    const fullText = container.textContent;
    assert.doesNotMatch(fullText, /议价与看货/);
    assert.doesNotMatch(fullText, /议价看货/);
    assert.doesNotMatch(fullText, /企业清仓实拍验货/);
    assert.doesNotMatch(fullText, /易富路批发清仓网/);
    assert.doesNotMatch(fullText, /实名核验源头工厂与商行/);
    assert.doesNotMatch(fullText, /工厂与自营仓直采/);
    assert.match(fullText, /源头批发阶梯低价/);
    assert.match(fullText, /平台自营仓直采/);
    assert.match(fullText, /平台直营主体 · 实名核验直供/);
    assert.match(fullText, /易富路源头批发网/);

    const kpiGrid = findAll(container, (el) => el.className.includes("sf-user-kpi-grid"))[0];
    assert.ok(kpiGrid.className.includes("is-three-col"), "KPI grid must use 3-col class when clearance is disabled");
    assert.equal(findAll(kpiGrid, (el) => el.tagName === "BUTTON").length, 3);

    // Check BuyerCenter login prompt + BuyerCenterView + CartDrawer under single-scene modes
    await act(async () => {
      root.render(
        createElement(mods.StorefrontMainView, {
          user: null,
          effectiveSessionChecking: false,
          capabilities: modeACaps,
          route: { pageView: "buyer-center", buyerTab: "orders", buyerOrderBucket: "ALL", buyerInquirySubTab: "quotes" },
          filters: mods.reducer.INITIAL_STOREFRONT_FILTER_STATE,
          categories: [],
          allItems: [],
          filteredItems: [],
          catalogLoading: false,
          catalogError: "",
          buyerStats: { pendingPay: 0, pendingReceive: 0, pendingPickup: 0, activeInquiries: 0 },
          buyerCenterRefreshKey: 0,
          cartItemCount: 0,
          onCloseProductDetail: () => {},
          onGoHome: () => {},
          onNavigateToMarket: () => {},
          onBackToCatalogFromShop: () => {},
          dispatchFilter: () => {},
          onOpenShop: () => {},
          onOpenShopFromCatalog: () => {},
          onSelectProduct: () => {},
          onBuyNow: () => {},
          onAddBatchToCart: async () => {},
          onActiveListingChange: () => {},
          onListingUnavailable: () => {},
          onRequireLogin: () => {},
          onOpenBuyerCenter: () => {},
          onBuyerTabChange: () => {},
          onOpenProductById: () => {},
          onPayOrder: () => {},
          onCheckoutWithQuote: () => {},
          onReorder: async () => {},
          onBuyerDataChanged: () => {},
          onOpenAuth: () => {},
          onOpenShopApply: () => {},
          onOpenCart: () => {},
          onQuickAddToCart: async () => {},
          onRetryCatalog: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(4);
    });
    assert.doesNotMatch(container.textContent, /清仓议价看货/);
    assert.doesNotMatch(container.textContent, /议价看货/);

    await act(async () => {
      root.render(
        createElement(mods.CartDrawer, {
          open: true,
          isLoggedIn: true,
          capabilities: clearanceOnlyCaps,
          cart: { items: [], merchantGroups: [] },
          loading: false,
          onClose: () => {},
          onCartUpdated: () => {},
          onReloadCart: async () => {},
          onOpenShop: () => {},
          onOpenProductById: () => {},
          onCheckoutGroup: () => {},
          onOpenAuth: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(4);
    });
    assert.doesNotMatch(container.textContent, /源头批发/);
    assert.match(container.textContent, /去逛清仓大市场/);
  });
});
