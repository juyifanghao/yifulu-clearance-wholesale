import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { act, createElement } = React;
const { createRoot } = admin("react-dom/client");
const { renderToStaticMarkup } = admin("react-dom/server");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

function readSrcFile(relPath) {
  return fs.readFileSync(
    new URL(`../../clients/admin-web/src/${relPath}`, import.meta.url),
    "utf8",
  );
}

function createFakeDom() {
  class FakeNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
      this.ownerDocument = null;
      this._listeners = [];
    }
    addEventListener(type, fn, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      if (!this._listeners.some((l) => l.type === type && l.fn === fn && l.capture === capture)) {
        this._listeners.push({ type, fn, capture });
      }
    }
    removeEventListener(type, fn, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      this._listeners = this._listeners.filter(
        (l) => !(l.type === type && l.fn === fn && l.capture === capture),
      );
    }
    get firstChild() {
      return this.childNodes[0] ?? null;
    }
    get lastChild() {
      return this.childNodes[this.childNodes.length - 1] ?? null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, refNode) {
      if (!refNode) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(refNode);
      child.parentNode = this;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    get textContent() {
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (val !== "" && val !== null && val !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(val)));
      }
    }
  }

  class FakeTextNode extends FakeNode {
    constructor(text, doc) {
      super(3);
      this.nodeValue = String(text);
      this.ownerDocument = doc;
    }
    get textContent() {
      return this.nodeValue;
    }
    set textContent(val) {
      this.nodeValue = String(val);
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName, doc) {
      super(1);
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.ownerDocument = doc;
      this.attributes = new Map();
      this.style = {};
      this.className = "";
      this.value = "";
      this.disabled = false;
      this.checked = false;
      this.selected = false;
      this.defaultSelected = false;
    }
    setAttribute(name, value) {
      const val = String(value);
      this.attributes.set(name, val);
      if (name === "class") this.className = val;
      if (name === "value") this.value = val;
      if (name === "disabled") this.disabled = true;
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    getBoundingClientRect() {
      return { height: 64, width: 1200, top: 0, left: 0, right: 1200, bottom: 64 };
    }
    focus() {}
    blur() {}
  }

  const host = Object.assign(new FakeNode(0), {
    HTMLIFrameElement: class {},
    HTMLElement: FakeElement,
    Node: FakeNode,
    setTimeout,
    clearTimeout,
    navigator: {},
    location: { hash: "" },
    ResizeObserver: undefined,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  });

  const doc = Object.assign(new FakeNode(9), {
    defaultView: host,
    createElement: (tag) => new FakeElement(tag, doc),
    createElementNS: (_ns, tag) => new FakeElement(tag, doc),
    createTextNode: (text) => new FakeTextNode(text, doc),
    createComment: () => new FakeTextNode("", doc),
    documentElement: new FakeElement("html", null),
    body: null,
    activeElement: null,
  });
  doc.documentElement.ownerDocument = doc;
  doc.documentElement.style.setProperty = () => {};
  doc.ownerDocument = doc;
  doc.body = new FakeElement("body", doc);
  host.document = doc;

  // Dispatch a keyboard event following browser capture -> target -> bubble order
  function dispatchKeydown(key, target = doc.body) {
    let propagationStopped = false;
    let immediateStopped = false;
    let defaultPrevented = false;
    const event = {
      type: "keydown",
      key,
      target,
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      },
      stopPropagation() {
        propagationStopped = true;
      },
      stopImmediatePropagation() {
        immediateStopped = true;
        propagationStopped = true;
      },
    };
    const path = [host, doc, target];
    // Capture phase: window -> document
    for (let i = 0; i < path.length - 1; i += 1) {
      const node = path[i];
      immediateStopped = false;
      for (const listener of [...node._listeners]) {
        if (listener.type !== "keydown" || !listener.capture) continue;
        listener.fn(event);
        if (immediateStopped) break;
      }
      if (propagationStopped) return event;
    }
    // Target phase
    immediateStopped = false;
    for (const listener of [...target._listeners]) {
      if (listener.type !== "keydown") continue;
      listener.fn(event);
      if (immediateStopped) break;
    }
    if (propagationStopped) return event;
    // Bubble phase: document -> window
    for (let i = path.length - 2; i >= 0; i -= 1) {
      const node = path[i];
      immediateStopped = false;
      for (const listener of [...node._listeners]) {
        if (listener.type !== "keydown" || listener.capture) continue;
        listener.fn(event);
        if (immediateStopped) break;
      }
      if (propagationStopped) return event;
    }
    return event;
  }

  const container = new FakeElement("div", doc);
  doc.body.appendChild(container);
  return { host, doc, container, dispatchKeydown };
}

function walkElements(node, acc = []) {
  if (!node) return acc;
  if (node.nodeType === 1) acc.push(node);
  for (const child of node.childNodes ?? []) walkElements(child, acc);
  return acc;
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function installFakeDom(t) {
  const dom = createFakeDom();
  const saved = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
    HTMLElement: Object.getOwnPropertyDescriptor(globalThis, "HTMLElement"),
    Node: Object.getOwnPropertyDescriptor(globalThis, "Node"),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    sessionStorage: Object.getOwnPropertyDescriptor(globalThis, "sessionStorage"),
    IS_REACT_ACT_ENVIRONMENT: Object.getOwnPropertyDescriptor(
      globalThis,
      "IS_REACT_ACT_ENVIRONMENT",
    ),
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: dom.host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: dom.doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: dom.host.HTMLElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: dom.host.Node });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: dom.host.localStorage });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: dom.host.sessionStorage });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const roots = [];
  t.after(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount();
      });
    }
    for (const [k, desc] of Object.entries(saved)) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  return {
    ...dom,
    createTrackedRoot() {
      const root = createRoot(dom.container);
      roots.push(root);
      return root;
    },
  };
}

async function loadModules() {
  const entry = "virtual:ui-gating-modal-css-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    return (
      await runnerImport(entry, {
        configFile: false,
        plugins: [
          {
            name: "ui-gating-modal-css-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { InlinePopconfirm } from "/@fs/${srcRoot}pages/storefront/StorefrontWidgets.tsx";`,
                  `export { MerchantResubmitModal } from "/@fs/${srcRoot}components/MerchantResubmitModal.tsx";`,
                  `export { BuyerCenterView } from "/@fs/${srcRoot}pages/storefront/BuyerCenterView.tsx";`,
                  `export { BuyerInquiriesTab } from "/@fs/${srcRoot}pages/storefront/buyer-center/BuyerInquiriesTab.tsx";`,
                  `export { StorefrontHeader } from "/@fs/${srcRoot}pages/storefront/StorefrontHeader.tsx";`,
                  `export { storefrontApi } from "/@fs/${srcRoot}pages/storefront/storefrontApi.ts";`,
                  `export { createKeyedActionGate } from "/@fs/${srcRoot}pages/storefront/buyer-center/buyerCenterGuards.ts";`,
                ].join("\n");
              }
            },
          },
        ],
      })
    ).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

const mods = await loadModules();

test("#402: InlinePopconfirm captures Escape and prevents outer bubble-phase drawer handler from firing", async (t) => {
  const dom = installFakeDom(t);
  const root = dom.createTrackedRoot();

  let outerEscapeCalls = 0;
  let confirmCalls = 0;
  const outerEscapeHandler = (e) => {
    if (e.key === "Escape") outerEscapeCalls += 1;
  };
  // Register outer bubble-phase Escape handler BEFORE InlinePopconfirm opens (like StorefrontOverlays)
  dom.host.addEventListener("keydown", outerEscapeHandler);

  await act(async () => {
    root.render(
      createElement(
        mods.InlinePopconfirm,
        {
          prompt: "移除已选 2 款？",
          triggerClassName: "sf-cart-del-btn",
          onConfirm: () => {
            confirmCalls += 1;
          },
        },
        "批量移除",
      ),
    );
    await flushMicrotasks();
  });

  // Control check: when popconfirm is closed, Escape reaches outer handler
  await act(async () => {
    dom.dispatchKeydown("Escape");
    await flushMicrotasks();
  });
  assert.equal(outerEscapeCalls, 1);

  // Open InlinePopconfirm
  const triggerBtn = walkElements(dom.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent === "批量移除",
  );
  assert.ok(triggerBtn, "trigger button should render");
  await act(async () => {
    getReactProps(triggerBtn).onClick();
    await flushMicrotasks();
  });
  assert.ok(
    dom.container.textContent.includes("移除已选 2 款？"),
    "popconfirm prompt should be visible",
  );

  // Press Escape while confirming: ONLY InlinePopconfirm closes, outer handler must NOT fire
  let escEvent;
  await act(async () => {
    escEvent = dom.dispatchKeydown("Escape");
    await flushMicrotasks();
  });
  assert.equal(escEvent.defaultPrevented, true, "Escape should call preventDefault");
  assert.equal(
    outerEscapeCalls,
    1,
    "outer bubble-phase Escape handler must NOT be invoked while InlinePopconfirm cancels",
  );
  assert.equal(confirmCalls, 0);
  assert.ok(
    !dom.container.textContent.includes("移除已选 2 款？") &&
      dom.container.textContent.includes("批量移除"),
    "InlinePopconfirm should return to trigger button state",
  );

  // Subsequent Escape after popconfirm closed reaches outer handler again
  await act(async () => {
    dom.dispatchKeydown("Escape");
    await flushMicrotasks();
  });
  assert.equal(outerEscapeCalls, 2);
});

test("#404 & #414-1&2: CartDrawer popconfirm wrap, saved address overflow, and bank guide header CSS rules", () => {
  const cartBuyerCss = readSrcFile("styles/storefront/07-u1-cart-checkout-buyer.css");
  const disclosuresCss = readSrcFile("styles/storefront/08-u1-disclosures-responsive.css");

  // #404 CartDrawer shop header & InlinePopconfirm
  assert.match(
    cartBuyerCss,
    /\.sf-cart-group-head-row\s*\{[^}]*flex-wrap:\s*wrap;[^}]*row-gap:\s*6px;/s,
  );
  assert.match(
    cartBuyerCss,
    /\.sf-cart-shop-select\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/s,
  );
  assert.match(
    cartBuyerCss,
    /\.sf-cart-shop-link\s+\.sf-seller-badge[\s\S]*?\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/s,
  );
  assert.match(
    disclosuresCss,
    /\.sf-popconfirm\s*\{[^}]*flex-wrap:\s*wrap;[^}]*max-width:\s*100%;[^}]*flex-shrink:\s*0;/s,
  );
  assert.match(
    disclosuresCss,
    /\.sf-popconfirm-ok,\s*\.sf-popconfirm-cancel\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/s,
  );

  // #414 Item 1: Saved address card wrapping & overflow guard
  assert.match(
    cartBuyerCss,
    /\.sf-saved-addr-card\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;/s,
  );
  assert.match(
    cartBuyerCss,
    /\.sf-saved-addr-top\s*\{[^}]*flex-wrap:\s*wrap;[^}]*gap:\s*4px\s+8px;/s,
  );
  assert.match(
    cartBuyerCss,
    /\.sf-saved-addr-top\s+b\s*\{[^}]*overflow-wrap:\s*anywhere;[^}]*min-width:\s*0;/s,
  );

  // #414 Item 2: Bank transfer guide header space-between alignment
  assert.match(
    disclosuresCss,
    /\.sf-bank-guide-head\s*\{[^}]*justify-content:\s*space-between;/s,
  );
});

test("#405: MerchantResubmitModal carries sf-root scope and CSS tokens/fallbacks prevent transparent surface", () => {
  const html = renderToStaticMarkup(
    createElement(mods.MerchantResubmitModal, {
      open: true,
      merchantId: "m_rejected_405",
      merchantName: "驳回测试店铺",
      onClose: () => {},
      onApplied: () => {},
      onNotify: () => {},
    }),
  );
  assert.match(html, /class="sf-modal-backdrop sf-root"/);
  assert.match(html, /class="sf-compact-modal"/);
  assert.match(html, /class="sf-compact-modal-head"/);

  const tokensCss = readSrcFile("styles/00-design-tokens.css");
  assert.match(
    tokensCss,
    /\.sf-root,\s*\.sf-standalone-auth,\s*\.sf-floating-market-bar,\s*\.sf-modal-backdrop\s*\{/s,
  );

  const modalCss = readSrcFile("styles/storefront/05-buyer-center-auth-footer.css");
  assert.match(
    modalCss,
    /\.sf-compact-modal\s*\{[^}]*background:\s*var\(--sf-surface,\s*var\(--color-surface\)\);[^}]*border-radius:\s*var\(--sf-radius-lg,\s*var\(--radius-lg\)\);[^}]*box-shadow:\s*var\(--sf-shadow-modal,\s*var\(--shadow-modal\)\);/s,
  );
  assert.match(
    modalCss,
    /\.sf-compact-modal-head\s*\{[^}]*border-bottom:\s*1px\s+solid\s+var\(--sf-border,\s*var\(--color-border\)\);/s,
  );
});

test("#406-1: Single-sector wholesale mode redirects empty #buyer/quotes to orders and hides clearance copy", async (t) => {
  const dom = installFakeDom(t);
  const root = dom.createTrackedRoot();

  let stubQuotes = [];
  let stubAppointments = [];
  t.mock.method(mods.storefrontApi, "loadBuyerOrders", async () => []);
  t.mock.method(mods.storefrontApi, "loadBuyerShipments", async () => []);
  t.mock.method(mods.storefrontApi, "loadBuyerPayments", async () => []);
  t.mock.method(mods.storefrontApi, "loadBuyerVouchers", async () => []);
  t.mock.method(mods.storefrontApi, "loadBuyerQuotes", async () => stubQuotes);
  t.mock.method(mods.storefrontApi, "loadBuyerAppointments", async () => stubAppointments);
  t.mock.method(mods.storefrontApi, "loadBuyerAfterSales", async () => []);
  t.mock.method(mods.storefrontApi, "loadInvoiceProfiles", async () => []);
  t.mock.method(mods.storefrontApi, "loadBuyerInvoices", async () => []);
  t.mock.method(mods.storefrontApi, "loadShop", async (id) => ({
    merchantId: id,
    shopName: "自营旗舰店",
    sellerType: "SELF_OPERATED",
  }));
  t.mock.method(mods.storefrontApi, "ensureListingImages", async () => {});

  const wholesaleOnlyCaps = {
    wholesaleEnabled: true,
    clearanceEnabled: false,
    externalMerchantEntryEnabled: false,
    allowedSellerTypes: ["SELF_OPERATED"],
  };

  const tabChanges = [];
  await act(async () => {
    root.render(
      createElement(mods.BuyerCenterView, {
        userId: "buyer_406_empty",
        capabilities: wholesaleOnlyCaps,
        activeTab: "quotes",
        onTabChange: (next) => tabChanges.push(next),
        onBackToMarket: () => {},
        onOpenShop: () => {},
        onOpenProductById: () => {},
        onPayOrder: () => {},
        onCheckoutWithQuote: () => {},
        onReorder: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  assert.deepEqual(
    tabChanges,
    ["orders"],
    "Deep-linking quotes with clearanceEnabled=false and no history must fall back to orders",
  );
  assert.doesNotMatch(
    dom.container.textContent,
    /议价与看货/,
    "BuyerCenterNav must hide 议价与看货 when clearanceEnabled=false and no historical inquiries exist",
  );

  // With historical quote data: stays on quotes tab, nav shows 议价与看货, empty appointments subtab hides clearance CTA
  stubQuotes = [
    {
      id: "q_hist_406",
      lotId: "lot_406",
      merchantId: "m_self",
      quantity: 10,
      saleMode: "PARTIAL",
      state: "CONSUMED",
      goodsTotalCents: 12000,
      _lotTitle: "历史清仓货架",
    },
  ];
  const histTabChanges = [];
  await act(async () => {
    root.render(
      createElement(mods.BuyerCenterView, {
        userId: "buyer_406_hist",
        capabilities: wholesaleOnlyCaps,
        activeTab: "quotes",
        onTabChange: (next) => histTabChanges.push(next),
        onBackToMarket: () => {},
        onOpenShop: () => {},
        onOpenProductById: () => {},
        onPayOrder: () => {},
        onCheckoutWithQuote: () => {},
        onReorder: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  assert.deepEqual(histTabChanges, [], "Must NOT redirect when historical quotes exist");
  assert.match(dom.container.textContent, /议价与看货/);
  assert.match(dom.container.textContent, /历史清仓货架/);

  const aptTabBtn = walkElements(dom.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("预约看货记录"),
  );
  assert.ok(aptTabBtn);
  await act(async () => {
    getReactProps(aptTabBtn).onClick();
    await flushMicrotasks();
  });
  assert.doesNotMatch(dom.container.textContent, /去逛清仓设备/);
  assert.match(dom.container.textContent, /返回采购商城/);

  // Direct BuyerInquiriesTab empty-state check with clearanceEnabled=false vs true
  const disabledHtml = renderToStaticMarkup(
    createElement(mods.BuyerInquiriesTab, {
      actionGateRef: { current: mods.createKeyedActionGate() },
      clearanceEnabled: false,
      initialInquirySubTab: "quotes",
      quotes: [],
      appointments: [],
      shopsById: {},
      quoteNowMs: Date.now(),
      quotesError: null,
      appointmentsError: null,
      onSyncQuoteNow: () => {},
      onReload: async () => {},
      onBackToMarket: () => {},
      onOpenProductById: () => {},
      onCheckoutWithQuote: () => {},
      onNotify: () => {},
    }),
  );
  assert.doesNotMatch(disabledHtml, /去逛清仓好货/);
  assert.doesNotMatch(disabledHtml, /在“企业清仓”频道/);
  assert.match(disabledHtml, /返回采购商城/);

  const enabledHtml = renderToStaticMarkup(
    createElement(mods.BuyerInquiriesTab, {
      actionGateRef: { current: mods.createKeyedActionGate() },
      clearanceEnabled: true,
      initialInquirySubTab: "quotes",
      quotes: [],
      appointments: [],
      shopsById: {},
      quoteNowMs: Date.now(),
      quotesError: null,
      appointmentsError: null,
      onSyncQuoteNow: () => {},
      onReload: async () => {},
      onBackToMarket: () => {},
      onOpenProductById: () => {},
      onCheckoutWithQuote: () => {},
      onNotify: () => {},
    }),
  );
  assert.match(enabledHtml, /去逛清仓好货/);
});

test("#406-2: StorefrontHeader omits dangling trailing | separator when no trailing utility actions exist", async (t) => {
  const dom = installFakeDom(t);
  const root = dom.createTrackedRoot();

  const modeACaps = {
    wholesaleEnabled: true,
    clearanceEnabled: false,
    externalMerchantEntryEnabled: false,
    allowedSellerTypes: ["SELF_OPERATED"],
  };

  const baseProps = {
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
  };

  function getUtilRightChildren() {
    const nav = walkElements(dom.container).find(
      (el) => el.tagName === "NAV" && el.className.includes("sf-util-right"),
    );
    assert.ok(nav, "sf-util-right nav should exist");
    return nav.childNodes.filter((n) => n.nodeType === 1);
  }

  // Case 1: Self-operated single-sector mode, guest (no trailing buttons) -> no trailing |
  await act(async () => {
    root.render(createElement(mods.StorefrontHeader, { ...baseProps, user: null }));
    await flushMicrotasks();
  });
  let items = getUtilRightChildren();
  assert.equal(items[items.length - 1].tagName, "BUTTON");
  assert.equal(items[items.length - 1].textContent, "我的发票");
  assert.equal(
    items.filter((el) => el.className.includes("sf-util-sep")).length,
    2,
    "Only 2 separators should exist between 商城首页 | 我的订单 | 我的发票",
  );

  // Case 2: Pure buyer user in same mode -> still no trailing |
  await act(async () => {
    root.render(
      createElement(mods.StorefrontHeader, {
        ...baseProps,
        userId: "u_buyer_406",
        user: {
          id: "u_buyer_406",
          login: "buyer406",
          role: "BUYER",
          scopes: ["BUYER"],
          verified: true,
          merchants: [],
        },
      }),
    );
    await flushMicrotasks();
  });
  items = getUtilRightChildren();
  assert.equal(items[items.length - 1].textContent, "我的发票");
  assert.equal(items.filter((el) => el.className.includes("sf-util-sep")).length, 2);

  // Case 3: Platform admin in same mode -> separator DOES appear before 平台后台
  await act(async () => {
    root.render(
      createElement(mods.StorefrontHeader, {
        ...baseProps,
        userId: "u_admin_406",
        user: {
          id: "u_admin_406",
          login: "admin406",
          platformRoles: ["ADMIN"],
          permissions: ["platform.order.read"],
          merchants: [],
        },
      }),
    );
    await flushMicrotasks();
  });
  items = getUtilRightChildren();
  assert.match(items[items.length - 1].textContent, /平台后台/);
  assert.equal(items.filter((el) => el.className.includes("sf-util-sep")).length, 3);

  // Case 4: External merchant entry enabled for guest -> separator DOES appear before 免费开店
  await act(async () => {
    root.render(
      createElement(mods.StorefrontHeader, {
        ...baseProps,
        capabilities: { ...modeACaps, externalMerchantEntryEnabled: true },
        user: null,
      }),
    );
    await flushMicrotasks();
  });
  items = getUtilRightChildren();
  assert.equal(items[items.length - 1].textContent, "免费开店");
  assert.equal(items.filter((el) => el.className.includes("sf-util-sep")).length, 3);
});
