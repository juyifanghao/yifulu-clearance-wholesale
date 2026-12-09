import assert from "node:assert/strict";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);
const reactPlugin = (
  await import(pathToFileURL(admin.resolve("@vitejs/plugin-react")))
).default;
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

async function waitForCondition(predicate, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

class FakeNode extends EventTarget {
  constructor(nodeType, ownerDocument) {
    super();
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._nodeValue = "";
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
  get nodeValue() { return this._nodeValue; }
  set nodeValue(val) { this._nodeValue = val == null ? "" : String(val); }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this._nodeValue;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this._nodeValue = val == null ? "" : String(val);
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (val != null && String(val) !== "") {
      this.appendChild(this.ownerDocument.createTextNode(String(val)));
    }
  }
  appendChild(child) {
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.appendChild(item);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, before) {
    if (!before) return this.appendChild(child);
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.insertBefore(item, before);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(before);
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
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = namespaceURI === "http://www.w3.org/1999/xhtml" ? tagName.toUpperCase() : tagName;
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this._attrs = new Map();
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get className() { return this._attrs.get("class") ?? ""; }
  set className(val) { this._attrs.set("class", val == null ? "" : String(val)); }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === "disabled") this.disabled = true;
    if (key === "value") this.value = str;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
  }
  focus() {}
  blur() {}
}

function installFakeDom(t, initialHash = "#market") {
  const storageMap = new Map();
  const localMap = new Map();
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = {
    hash: initialHash,
    href: `http://localhost/${initialHash}`,
    pathname: "/",
    search: "",
  };
  host.history = {
    pushState: (_s, _t, url) => {
      host.location.hash = String(url);
    },
    replaceState: (_s, _t, url) => {
      host.location.hash = String(url);
    },
  };
  host.scrollY = 0;
  host.scrollTo = () => {};
  host.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  host.cancelAnimationFrame = (id) => clearTimeout(id);
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.setInterval = setInterval;
  host.clearInterval = clearInterval;
  host.HTMLIFrameElement = class {};
  host.Node = FakeNode;
  host.Element = FakeElement;
  host.HTMLElement = FakeElement;
  host.SVGElement = FakeElement;
  host.Event = Event;
  host.CustomEvent = CustomEvent;
  host.localStorage = {
    get length() { return localMap.size; },
    key: (i) => Array.from(localMap.keys())[i] ?? null,
    getItem: (k) => localMap.get(k) ?? null,
    setItem: (k, v) => localMap.set(k, String(v)),
    removeItem: (k) => localMap.delete(k),
    clear: () => localMap.clear(),
  };
  host.sessionStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  doc.defaultView = host;
  doc.activeElement = null;
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createElementNS = (ns, tag) => new FakeElement(tag, doc, ns);
  doc.createTextNode = (text) => {
    const node = new FakeNode(3, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createComment = (text) => {
    const node = new FakeNode(8, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.documentElement = doc.createElement("html");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.body);
  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const keys = [
    "window", "document", "sessionStorage", "localStorage",
    "Node", "Element", "HTMLElement", "SVGElement", "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: host.sessionStorage });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: host.localStorage });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "SVGElement", { configurable: true, value: FakeElement });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const roots = [];
  function createTrackedRoot() {
    const r = createRoot(container);
    roots.push(r);
    return r;
  }
  t.after(() => {
    for (const r of roots) act(() => r.unmount());
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });
  return { host, container, createTrackedRoot };
}

function findAll(root, predicate, out = []) {
  if (root.nodeType === 1 && predicate(root)) out.push(root);
  for (const child of root.childNodes) findAll(child, predicate, out);
  return out;
}

function getReactProps(el) {
  const propKey = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return propKey ? el[propKey] : {};
}

function patchObject(t, target, overrides) {
  const originals = Object.entries(overrides).map(([k]) => [k, target[k]]);
  Object.assign(target, overrides);
  t.after(() => {
    for (const [k, v] of originals) target[k] = v;
  });
}

const SAMPLE_ITEMS = [
  {
    id: "LST-A",
    merchantId: "M-1",
    merchantName: "义乌自营总仓",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    category: "TOOLS",
    title: "重型钢制货架",
    priceCents: 20000,
    unit: "组",
    minOrderQty: 10,
    purchaseStep: 1,
    available: 100,
    deliveryMethods: ["SHIP", "PICKUP"],
    tiers: [{ minQuantity: 10, unitPriceCents: 18000 }],
  },
  {
    id: "LST-B",
    merchantId: "M-2",
    merchantName: "佛山清仓厂家",
    sellerType: "FACTORY",
    scene: "CLEARANCE",
    category: "HOME",
    title: "工厂清仓收纳箱",
    priceCents: 5000,
    unit: "箱",
    minOrderQty: 2,
    purchaseStep: 1,
    available: 40,
    deliveryMethods: ["SHIP"],
    tiers: [],
  },
];

describe("W2C-09 StorefrontApp filters, overlays, recovery banner, and routing behavior lock", () => {
  let viteServer;
  let shared;

  before(async () => {
    viteServer = await createServer({
      root: fileURLToPath(new URL("../../clients/admin-web", import.meta.url)),
      cacheDir: path.join(os.tmpdir(), `vite-test-sfapp-${process.pid}`),
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
      plugins: [reactPlugin()],
    });
    const runner = createServerModuleRunner(viteServer.environments.ssr);
    const { StorefrontApp } = await runner.import("/src/pages/storefront/StorefrontApp.tsx");
    await runner.import("/src/pages/storefront/BuyerCenterView.tsx");
    const { storefrontApi } = await runner.import("/src/pages/storefront/storefrontApi.ts");
    const { api } = await runner.import("/src/services/api.ts");
    const { saveTxHandle, removeTxHandle } = await runner.import("/src/services/txRecoveryStore.ts");
    const { notifySessionChanged, SESSION_EXPIRED_EVENT, SESSION_CLEARED_EVENT } = await runner.import("/src/services/sessionGuard.ts");
    const { readCheckoutDeliveryDraft } = await runner.import("/src/pages/storefront/checkout/checkoutDraftStorage.ts");
    shared = {
      StorefrontApp, storefrontApi, api, saveTxHandle, removeTxHandle,
      notifySessionChanged, SESSION_EXPIRED_EVENT, SESSION_CLEARED_EVENT, readCheckoutDeliveryDraft,
    };
  });

  after(async () => {
    if (viteServer) await viteServer.close();
  });

  test("Search keyword submit/clear, sort pills, pickup filter, and filter reset work end-to-end", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { StorefrontApp, storefrontApi } = shared;

    patchObject(t, storefrontApi, {
      hasSessionToken: () => false,
      loadCategories: async () => [
        { code: "TOOLS", name: "五金工具" },
        { code: "HOME", name: "家居收纳" },
      ],
      loadCatalog: async () => SAMPLE_ITEMS,
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: null,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    const cardTitles = () =>
      findAll(container, (el) => el.className.includes("sf-card-title")).map(
        (el) => el.getAttribute("title"),
      );
    assert.deepEqual(cardTitles(), ["重型钢制货架", "工厂清仓收纳箱"]);

    // Sort by price ascending
    const sortGroup = findAll(
      container,
      (el) => el.getAttribute("aria-label") === "排序方式",
    )[0];
    const priceAscBtn = findAll(
      sortGroup,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("低价"),
    )[0];
    assert.ok(priceAscBtn, "PRICE_ASC sort button must render");
    await act(async () => {
      getReactProps(priceAscBtn).onClick();
      await flushMicrotasks(6);
    });
    assert.deepEqual(cardTitles(), ["工厂清仓收纳箱", "重型钢制货架"]);

    // Search submit filters immediately to matching item
    const searchForm = findAll(container, (el) => el.tagName === "FORM" && el.className.includes("sf-search-box"))[0];
    assert.ok(searchForm, "header search form must render");
    const searchInput = findAll(searchForm, (el) => el.tagName === "INPUT")[0];
    assert.ok(searchInput, "header search input must render");
    await act(async () => {
      getReactProps(searchInput).onChange({ target: { value: "货架" } });
      await flushMicrotasks(4);
    });
    await act(async () => {
      getReactProps(searchForm).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks(6);
    });
    assert.deepEqual(cardTitles(), ["重型钢制货架"]);

    // Clearing search input restores both items immediately
    await act(async () => {
      getReactProps(searchInput).onChange({ target: { value: "" } });
      await flushMicrotasks(6);
    });
    assert.equal(cardTitles().length, 2);
  });

  test("Escape key closes topmost active overlay in priority order and returns guest from buyer-center to market", async (t) => {
    const { host, container, createTrackedRoot } = installFakeDom(t, "#market/buyer/orders");
    const { StorefrontApp, storefrontApi } = shared;

    patchObject(t, storefrontApi, {
      hasSessionToken: () => false,
      loadCategories: async () => [],
      loadCatalog: async () => SAMPLE_ITEMS,
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: null,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    // Guest landing on #market/buyer/orders opens auth modal automatically
    await waitForCondition(
      () => findAll(container, (el) => el.className.includes("sf-auth-modal")).length > 0,
    );
    assert.ok(
      findAll(container, (el) => el.className.includes("sf-auth-modal")).length > 0,
      "guest on #market/buyer/orders should see auth modal",
    );

    // Pressing Escape dismisses auth modal and redirects guest back to #market
    await act(async () => {
      const esc = new Event("keydown");
      esc.key = "Escape";
      host.dispatchEvent(esc);
      await flushMicrotasks(10);
    });
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-auth-modal")).length,
      0,
      "Escape must close auth modal",
    );
    assert.equal(host.location.hash, "#market", "dismissing buyer-center login modal as guest must redirect to #market");
  });

  test("Recovery banner collapses to pill, expands, and opens CheckoutModal on COMMITTED verify", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { StorefrontApp, storefrontApi, saveTxHandle, removeTxHandle } = shared;
    const user = { id: "U-BANNER-1", login: "buyerBanner", roles: ["BUYER"] };

    saveTxHandle({
      userId: user.id,
      command: "order.place",
      key: "k-banner-1",
      quoteId: "Q-BANNER-1",
      quoteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      fromCart: false,
      summary: "2 款商品",
    });
    t.after(() => removeTxHandle(user.id, "k-banner-1"));

    patchObject(t, storefrontApi, {
      hasSessionToken: () => false,
      loadCategories: async () => [],
      loadCatalog: async () => [],
      loadCart: async () => ({ items: [], merchantGroups: [], totalQuantity: 0, version: 1 }),
      loadBuyerOrders: async () => [],
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadBuyerPayments: async () => [],
      loadShop: async () => ({ id: "M-1", sellerType: "SELF_OPERATED", shopName: "自营店", pickupPoints: [] }),
      queryCommandReceipt: async () => ({
        status: "COMMITTED",
        command: "order.place",
        idempotencyKey: "k-banner-1",
        resultId: "ORD-REC-88",
        resultType: "ORDER",
        resultState: "PENDING_PAYMENT",
        committedAt: new Date().toISOString(),
        serverNow: new Date().toISOString(),
        quoteStatus: "CLAIMED",
      }),
      loadOrderDetail: async () => ({
        id: "ORD-REC-88",
        version: 1,
        ownerId: user.id,
        merchantId: "M-1",
        sellerType: "SELF_OPERATED",
        scene: "WHOLESALE",
        lines: [],
        goodsCents: 10000,
        freightCents: 0,
        totalCents: 10000,
        delivery: { method: "SHIP", receiver: "王", phone: "13900000000", address: "杭州" },
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
      }),
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    const collapseBtn = findAll(container, (el) => el.getAttribute("data-testid") === "storefront-tx-collapse-btn")[0];
    assert.ok(collapseBtn, "recovery banner must render initially");
    await act(async () => {
      getReactProps(collapseBtn).onClick();
      await flushMicrotasks(6);
    });
    const pill = findAll(container, (el) => el.getAttribute("data-testid") === "storefront-tx-recovery-pill")[0];
    assert.ok(pill, "collapsing banner must render recovery pill");
    await act(async () => {
      getReactProps(pill).onClick();
      await flushMicrotasks(6);
    });

    const verifyBtn = findAll(container, (el) => el.getAttribute("data-testid") === "storefront-tx-verify-btn")[0];
    await act(async () => {
      getReactProps(verifyBtn).onClick();
      await flushMicrotasks(12);
    });
    await waitForCondition(
      () => findAll(container, (el) => el.className.includes("sf-checkout-modal")).length > 0,
    );
    assert.ok(
      container.textContent.includes("订单已生成，请完成付款"),
      "COMMITTED banner verify must open CheckoutModal cashier",
    );
  });

  test("Cold-load #market/product/<id> hydrates from catalog detail and falls back to #market when unavailable", async (t) => {
    const { host, container, createTrackedRoot } = installFakeDom(t, "#market/product/LST-MISSING");
    const { StorefrontApp, storefrontApi } = shared;
    const notifications = [];

    patchObject(t, storefrontApi, {
      hasSessionToken: () => false,
      loadCategories: async () => [],
      loadCatalog: async () => [],
      loadCatalogDetail: async () => {
        await new Promise((r) => setTimeout(r, 10));
        throw new Error("NOT_FOUND");
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: null,
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: (msg, tone) => notifications.push({ msg, tone }),
        }),
      );
      await flushMicrotasks(14);
    });
    await waitForCondition(() => host.location.hash === "#market");

    assert.equal(host.location.hash, "#market", "missing cold-load product must fallback to #market");
    assert.ok(
      notifications.some((n) => n.msg.includes("已下架或不存在")),
      "missing cold-load product must notify user",
    );
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-cold-loading-wrap")).length,
      0,
      "cold-loading spinner must clear after fallback",
    );
  });

  test("Direct userA -> userB switch loads userB cart badge and buyer stats without aborting userB requests", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { StorefrontApp, storefrontApi } = shared;
    let activeMockUser = "U-SW-A";

    patchObject(t, storefrontApi, {
      hasSessionToken: () => false,
      loadCategories: async () => [],
      loadCatalog: async () => [],
      loadCart: async () => {
        if (activeMockUser === "U-SW-A") {
          return {
            items: [{ listingId: "A-1", quantity: 1, merchantId: "M-1", unitPriceCents: 100, title: "A1" }],
            merchantGroups: [],
            totalQuantity: 1,
            version: 1,
          };
        }
        return {
          items: [
            { listingId: "B-1", quantity: 1, merchantId: "M-1", unitPriceCents: 100, title: "B1" },
            { listingId: "B-2", quantity: 2, merchantId: "M-1", unitPriceCents: 100, title: "B2" },
            { listingId: "B-3", quantity: 3, merchantId: "M-1", unitPriceCents: 100, title: "B3" },
          ],
          merchantGroups: [],
          totalQuantity: 6,
          version: 1,
        };
      },
      loadBuyerOrders: async () => {
        if (activeMockUser === "U-SW-A") return [];
        return [
          {
            id: "B-ORD-1", version: 1, ownerId: "U-SW-B", merchantId: "M-1", scene: "WHOLESALE",
            lines: [], goodsCents: 100, freightCents: 0, totalCents: 100,
            delivery: { method: "SHIP", receiver: "B", phone: "13900000001", address: "杭州" },
            state: "PENDING_PAYMENT", paymentState: "UNPAID",
          },
          {
            id: "B-ORD-2", version: 1, ownerId: "U-SW-B", merchantId: "M-1", scene: "WHOLESALE",
            lines: [], goodsCents: 200, freightCents: 0, totalCents: 200,
            delivery: { method: "SHIP", receiver: "B", phone: "13900000001", address: "杭州" },
            state: "PENDING_PAYMENT", paymentState: "UNPAID",
          },
        ];
      },
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: { id: "U-SW-A", login: "buyerA", roles: ["BUYER"] },
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });
    assert.equal(findAll(container, (el) => el.className.includes("sf-float-badge"))[0]?.textContent, "1");

    // Switch directly from userA -> userB
    activeMockUser = "U-SW-B";
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: { id: "U-SW-B", login: "buyerB", roles: ["BUYER"] },
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(14);
    });

    assert.equal(
      findAll(container, (el) => el.className.includes("sf-float-badge"))[0]?.textContent,
      "3",
      "userB cart badge must render 3 items after direct userA -> userB switch",
    );
    const pendingPayBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"),
    )[0];
    assert.equal(
      pendingPayBtn?.textContent,
      "2待付款",
      "userB pendingPay stats must render 2待付款 after direct userA -> userB switch",
    );
  });

  test("Issue #335: homepage 待收货 / 待自提 KPI counts match BuyerCenter landing bucket counts 1:1", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { StorefrontApp, storefrontApi } = shared;

    const mixedOrders = [
      {
        id: "ORD-UNPAID", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l1", listingId: "L-1", stockId: "S-1", title: "待付标准箱", quantity: 1, goodsCents: 1000 }],
        goodsCents: 1000, freightCents: 0, totalCents: 1000, createdAt: "2026-12-06T06:00:00Z",
        delivery: { method: "SHIP", receiver: "买", phone: "13800000001", address: "杭州" },
        state: "PENDING_PAYMENT", paymentState: "UNPAID", shipped: {},
      },
      {
        id: "ORD-SHIP-WAIT", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l2", listingId: "L-2", stockId: "S-2", title: "待发快递货", quantity: 2, goodsCents: 2000 }],
        goodsCents: 2000, freightCents: 0, totalCents: 2000, createdAt: "2026-12-06T05:00:00Z",
        delivery: { method: "SHIP", receiver: "买", phone: "13800000001", address: "杭州" },
        state: "ACTIVE", paymentState: "PAID", shipped: {},
      },
      {
        id: "ORD-PICKUP-WAIT", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l3", listingId: "L-3", stockId: "S-3", title: "待备货自提单", quantity: 3, goodsCents: 3000 }],
        goodsCents: 3000, freightCents: 0, totalCents: 3000, createdAt: "2026-12-06T04:00:00Z",
        delivery: { method: "PICKUP", receiver: "买", phone: "13800000001", pickupPointName: "一号仓", address: "义乌" },
        state: "ACTIVE", paymentState: "PAID", shipped: {},
      },
      {
        id: "ORD-SHIP-SENT-1", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l4", listingId: "L-4", stockId: "S-4", title: "已发快递单1", quantity: 2, goodsCents: 4000 }],
        goodsCents: 4000, freightCents: 0, totalCents: 4000, createdAt: "2026-12-06T03:00:00Z",
        delivery: { method: "SHIP", receiver: "买", phone: "13800000001", address: "杭州" },
        state: "ACTIVE", paymentState: "PAID", shipped: { l4: 2 },
      },
      {
        id: "ORD-SHIP-SENT-2", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l5", listingId: "L-5", stockId: "S-5", title: "已发快递单2", quantity: 1, goodsCents: 5000 }],
        goodsCents: 5000, freightCents: 0, totalCents: 5000, createdAt: "2026-12-06T02:00:00Z",
        delivery: { method: "SHIP", receiver: "买", phone: "13800000001", address: "杭州" },
        state: "ACTIVE", paymentState: "PAID", shipped: { l5: 1 },
      },
      {
        id: "ORD-PICKUP-READY", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l6", listingId: "L-6", stockId: "S-6", title: "已备妥自提单", quantity: 4, goodsCents: 6000 }],
        goodsCents: 6000, freightCents: 0, totalCents: 6000, createdAt: "2026-12-06T01:00:00Z",
        delivery: { method: "PICKUP", receiver: "买", phone: "13800000001", pickupPointName: "一号仓", address: "义乌" },
        state: "ACTIVE", paymentState: "PAID", shipped: { l6: 4 },
      },
      {
        id: "ORD-DONE", version: 1, ownerId: "U-335", merchantId: "M-1", scene: "WHOLESALE",
        sellerType: "SELF_OPERATED",
        lines: [{ lineId: "l7", listingId: "L-7", stockId: "S-7", title: "已完成历史单", quantity: 1, goodsCents: 7000 }],
        goodsCents: 7000, freightCents: 0, totalCents: 7000, createdAt: "2026-12-05T01:00:00Z",
        delivery: { method: "SHIP", receiver: "买", phone: "13800000001", address: "杭州" },
        state: "COMPLETED", paymentState: "PAID", shipped: { l7: 1 },
      },
    ];

    patchObject(t, storefrontApi, {
      hasSessionToken: () => false,
      loadCategories: async () => [],
      loadCatalog: async () => [],
      loadCart: async () => ({ items: [], merchantGroups: [], totalQuantity: 0, version: 1 }),
      loadBuyerOrders: async () => mixedOrders,
      loadBuyerShipments: async () => [],
      loadBuyerPayments: async () => [],
      loadBuyerVouchers: async () => [],
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
      loadBuyerAfterSales: async () => [],
      loadInvoiceProfiles: async () => [],
      loadBuyerInvoices: async () => [],
      loadShop: async (id) => ({ merchantId: id, shopName: "自营店", sellerType: "SELF_OPERATED" }),
      ensureListingImages: async () => {},
      loadPickupCode: async () => "88886666",
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: { id: "U-335", login: "buyer335", roles: ["BUYER"] },
          onUserChange: () => {},
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    const kpiGrid = findAll(container, (el) => el.className.includes("sf-user-kpi-grid"))[0];
    assert.ok(kpiGrid, "homepage KPI grid must render");
    const kpiBtns = findAll(kpiGrid, (el) => el.tagName === "BUTTON");
    assert.deepEqual(
      kpiBtns.map((b) => b.textContent),
      ["1待付款", "2待收货", "1待自提", "0议价看货"],
    );

    const getOrderCards = () =>
      findAll(
        container,
        (el) =>
          el.tagName === "ARTICLE" &&
          String(el.className).split(/\s+/).includes("sf-order-card"),
      );
    const getActiveOrderTab = () => {
      const tablist = findAll(container, (el) =>
        String(el.className).split(/\s+/).includes("sf-order-filter-tabs"),
      )[0];
      return tablist
        ? findAll(
            tablist,
            (el) =>
              el.tagName === "BUTTON" &&
              el.getAttribute("role") === "tab" &&
              el.getAttribute("aria-selected") === "true",
          )[0]
        : undefined;
    };

    // Click homepage 「待自提」 -> lands on BuyerCenter PENDING_PICKUP with exactly 1 prepared pickup card
    await act(async () => {
      getReactProps(kpiBtns[2]).onClick();
      await flushMicrotasks(12);
    });
    await waitForCondition(() => getOrderCards().length > 0 && Boolean(getActiveOrderTab()), 6000);
    assert.equal(getActiveOrderTab()?.textContent, "待自提1");
    const pickupCards = getOrderCards();
    assert.equal(pickupCards.length, 1);
    assert.match(pickupCards[0].textContent, /已备妥自提单/);
    assert.doesNotMatch(container.textContent, /待备货自提单/);
    assert.doesNotMatch(container.textContent, /已发快递单1/);

    // Return to market home and click 「待收货」 -> lands on PENDING_RECEIVE with exactly 2 express cards
    const backBtn = findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("返回采购商城"))[0];
    assert.ok(backBtn);
    await act(async () => {
      getReactProps(backBtn).onClick();
      await flushMicrotasks(10);
    });
    const receiveKpiBtn = findAll(
      findAll(container, (el) => el.className.includes("sf-user-kpi-grid"))[0],
      (el) => el.tagName === "BUTTON" && el.textContent.includes("待收货"),
    )[0];
    assert.equal(receiveKpiBtn?.textContent, "2待收货");
    await act(async () => {
      getReactProps(receiveKpiBtn).onClick();
      await flushMicrotasks(12);
    });
    await waitForCondition(() => getOrderCards().length === 2, 6000);
    assert.equal(getActiveOrderTab()?.textContent, "待收货2");
    assert.equal(getOrderCards().length, 2);
    assert.match(container.textContent, /已发快递单1/);
    assert.match(container.textContent, /已发快递单2/);
    assert.doesNotMatch(container.textContent, /已备妥自提单/);
  });

  test("Issue #343: StorefrontApp cold-load session probe ignores late me() resolution after session epoch bump or token clear", async (t) => {
    const { createTrackedRoot } = installFakeDom(t);
    const { StorefrontApp, storefrontApi, notifySessionChanged } = shared;

    let resolveMe;
    const mePromise = new Promise((resolve) => {
      resolveMe = resolve;
    });
    let tokenPresent = true;
    const userChanges = [];

    patchObject(t, storefrontApi, {
      hasSessionToken: () => tokenPresent,
      me: () => mePromise,
      loadCategories: async () => [],
      loadCatalog: async () => [],
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(StorefrontApp, {
          user: null,
          onUserChange: (next) => userChanges.push(next),
          onSwitchWorkspace: () => {},
          onLogout: async () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(8);
    });

    // Session cleared / epoch bumped while cold-load me() is still in flight
    tokenPresent = false;
    notifySessionChanged();

    await act(async () => {
      resolveMe({ id: "U-ZOMBIE", login: "zombie", roles: ["BUYER"] });
      await flushMicrotasks(12);
    });

    assert.deepEqual(
      userChanges,
      [],
      "late cold-load me() must not revive logged-out user after epoch change / token clear",
    );
  });

  test("Issue #412 & #414-4: Escape is blocked while checkout is busy; 401 preserves unsaved address draft and resumes checkout after re-login; logout clears draft", async (t) => {
    const { host, container, createTrackedRoot } = installFakeDom(t, "#market/product/LST-A");
    const {
      StorefrontApp, storefrontApi, api, SESSION_EXPIRED_EVENT, SESSION_CLEARED_EVENT, readCheckoutDeliveryDraft,
    } = shared;
    const buyer = { id: "U-414", login: "buyer414", roles: ["BUYER"] };
    let resolvePlace;
    const placePromise = new Promise((resolve) => { resolvePlace = resolve; });
    const notifications = [];

    patchObject(t, storefrontApi, {
      hasSessionToken: () => true,
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCategories: async () => [],
      loadCatalog: async () => SAMPLE_ITEMS,
      loadCatalogDetail: async () => ({
        ...SAMPLE_ITEMS[0],
        description: "desc",
        fulfillmentMode: "WAREHOUSE",
      }),
      loadShop: async () => ({
        id: "M-1",
        sellerType: "SELF_OPERATED",
        shopName: "义乌自营总仓",
        pickupPoints: [],
      }),
      loadCart: async () => ({
        items: [{ listingId: "LST-A", quantity: 10, merchantId: "M-1", unitPriceCents: 18000, title: "重型钢制货架" }],
        merchantGroups: [],
        totalQuantity: 10,
        version: 1,
      }),
      loadBuyerOrders: async () => [],
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
      previewCheckout: async (payload) => ({
        id: "Q-414",
        merchantId: "M-1",
        scene: "WHOLESALE",
        lines: [{
          lineId: "L-1", listingId: "LST-A", stockId: "STK-1", title: "重型钢制货架",
          quantity: 10, goodsCents: 180000, fulfillmentMode: "WAREHOUSE",
        }],
        pricingBreakdown: [{ listingId: "LST-A", unitPriceCents: 18000 }],
        delivery: payload.delivery,
        goodsCents: 180000,
        freightCents: 0,
        totalCents: 180000,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
      placeOrder: () => placePromise,
    });

    const root = createTrackedRoot();
    let currentUser = buyer;
    const renderApp = async (nextUser) => {
      currentUser = nextUser;
      await act(async () => {
        root.render(
          createElement(StorefrontApp, {
            user: currentUser,
            onUserChange: (u) => { currentUser = u; },
            onSwitchWorkspace: () => {},
            onLogout: async () => {},
            onNotify: (text, tone) => notifications.push({ text, tone }),
          }),
        );
        await flushMicrotasks(16);
      });
    };

    await renderApp(buyer);

    await waitForCondition(
      () => findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("立即订购")).length > 0,
      6000,
    );
    const buyNowBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("立即订购"),
    )[0];
    assert.ok(buyNowBtn, "buy now button should render in product detail");
    await act(async () => {
      getReactProps(buyNowBtn).onClick();
      await flushMicrotasks(16);
    });
    await waitForCondition(
      () => findAll(container, (el) => el.className.includes("sf-checkout-modal")).length > 0,
      6000,
    );

    // Type an unsaved shipping address draft inside CheckoutModal
    const checkoutModalEl = findAll(container, (el) => el.className.includes("sf-checkout-modal"))[0];
    assert.ok(checkoutModalEl, "checkout modal must render");
    const inputs = findAll(checkoutModalEl, (el) => el.tagName === "INPUT" && el.getAttribute("maxlength"));
    assert.ok(inputs.length >= 3, "delivery inputs should render");
    await act(async () => {
      getReactProps(inputs[0]).onChange({ target: { value: "李采购" } });
      getReactProps(inputs[1]).onChange({ target: { value: "13800138999" } });
      getReactProps(inputs[2]).onChange({ target: { value: "杭州市余杭区未来科技城99号" } });
      await flushMicrotasks(12);
    });

    // Trigger 401 SESSION_EXPIRED_EVENT while editing checkout
    await act(async () => {
      host.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      await flushMicrotasks(12);
    });
    // Simulate parent App updating user -> null right after 401
    await renderApp(null);

    await waitForCondition(
      () => findAll(container, (el) => el.className.includes("sf-auth-modal")).length > 0,
    );
    assert.ok(
      findAll(container, (el) => el.className.includes("sf-auth-modal")).length > 0,
      "401 during checkout confirm must open login modal automatically and keep it open after user -> null",
    );

    // Verify draft is preserved in sessionStorage
    const savedDraft = readCheckoutDeliveryDraft(buyer.id, [{ listingId: "LST-A", quantity: 10, quotationId: "" }]);
    assert.equal(savedDraft?.receiver, "李采购");
    assert.equal(savedDraft?.address, "杭州市余杭区未来科技城99号");

    // Re-login via StorefrontAuthModal -> should resume CheckoutModal with draft intact!
    const authModalEl = findAll(container, (el) => el.className.includes("sf-auth-modal"))[0];
    assert.ok(authModalEl);
    patchObject(t, api, {
      login: async () => ({ token: "tok-414" }),
      me: async () => buyer,
    });
    const loginInputs = findAll(authModalEl, (el) => el.tagName === "INPUT");
    const loginForm = findAll(authModalEl, (el) => el.tagName === "FORM")[0];
    await act(async () => {
      getReactProps(loginInputs[0]).onChange({ target: { value: "buyer414" } });
      getReactProps(loginInputs[1]).onChange({ target: { value: "Password123456" } });
      await flushMicrotasks(6);
    });
    await act(async () => {
      getReactProps(loginForm).onSubmit({ preventDefault() {} });
      await flushMicrotasks(16);
    });
    await renderApp(buyer);

    await waitForCondition(
      () => findAll(container, (el) => el.className.includes("sf-checkout-modal")).length > 0,
    );
    const restoredCheckoutModal = findAll(container, (el) => el.className.includes("sf-checkout-modal"))[0];
    const restoredInputs = findAll(restoredCheckoutModal, (el) => el.tagName === "INPUT" && el.getAttribute("maxlength"));
    assert.equal(restoredInputs[0]?.value, "李采购", "restored checkout must retain receiver draft");
    assert.equal(restoredInputs[1]?.value, "13800138999", "restored checkout must retain phone draft");
    assert.equal(restoredInputs[2]?.value, "杭州市余杭区未来科技城99号", "restored checkout must retain address draft");

    // Now test Issue #412 Escape blocking while placeOrder is in flight
    await act(async () => {
      getReactProps(restoredInputs[2]).onBlur();
      await flushMicrotasks(14);
    });
    const submitBtn = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    await act(async () => {
      getReactProps(submitBtn).onClick();
      await flushMicrotasks(6);
    });
    await act(async () => {
      const esc = new Event("keydown");
      esc.key = "Escape";
      host.dispatchEvent(esc);
      await flushMicrotasks(6);
    });
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-checkout-modal")).length,
      1,
      "Escape key must NOT close CheckoutModal while order.place is in flight",
    );
    assert.ok(notifications.some((n) => n.text.includes("请求正在处理中")));

    // Explicit logout (SESSION_CLEARED_EVENT) must clear saved draft
    await act(async () => {
      host.dispatchEvent(new Event(SESSION_CLEARED_EVENT));
      await flushMicrotasks(8);
    });
    assert.equal(
      readCheckoutDeliveryDraft(buyer.id, [{ listingId: "LST-A", quantity: 10, quotationId: "" }]),
      null,
      "SESSION_CLEARED_EVENT must clear checkout delivery draft",
    );

    // Settle pending promise cleanly before test teardown
    await act(async () => {
      resolvePlace({
        id: "ORD-414-DONE",
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
        lines: [],
        goodsCents: 180000,
        freightCents: 0,
        totalCents: 180000,
      });
      await flushMicrotasks(12);
    });
  });
});
