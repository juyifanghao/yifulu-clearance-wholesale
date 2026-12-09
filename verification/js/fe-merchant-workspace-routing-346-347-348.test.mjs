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

const adminWebRoot = fileURLToPath(
  new URL("../../clients/admin-web", import.meta.url),
);

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

async function waitForCondition(predicate, timeoutMs = 3000) {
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
    this.tabIndex = 0;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get options() { return findElements(this, (el) => el.tagName === "OPTION"); }
  get className() { return this._attrs.get("class") ?? ""; }
  set className(val) { this._attrs.set("class", val == null ? "" : String(val)); }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === "disabled") this.disabled = true;
    if (key === "value") this.value = str;
    if (key === "type") this.type = str;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
  }
  querySelectorAll() { return []; }
  focus() {}
  blur() {}
  scrollIntoView() {}
}

function findElements(root, predicate, out = []) {
  for (const child of root.childNodes) {
    if (child.nodeType === 1) {
      if (predicate(child)) out.push(child);
      findElements(child, predicate, out);
    }
  }
  return out;
}

function findOne(root, predicate, label) {
  const hits = findElements(root, predicate);
  assert.ok(hits.length > 0, `Expected element: ${label}`);
  return hits[0];
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

async function clickEl(el) {
  const props = getReactProps(el);
  assert.ok(props && typeof props.onClick === "function", `No onClick on <${el.tagName}> "${el.textContent}"`);
  await act(async () => {
    props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el });
    await flushMicrotasks();
  });
}

async function setInputValue(el, value) {
  el.value = value;
  const props = getReactProps(el);
  assert.ok(props && typeof props.onChange === "function", `No onChange on <${el.tagName}>`);
  await act(async () => {
    props.onChange({ target: el, currentTarget: el });
    await flushMicrotasks();
  });
}

async function submitForm(formEl) {
  const props = getReactProps(formEl);
  assert.ok(props && typeof props.onSubmit === "function", "No onSubmit on <form>");
  await act(async () => {
    await props.onSubmit({ preventDefault() {}, stopPropagation() {}, currentTarget: formEl, target: formEl });
    await flushMicrotasks();
  });
}

function installFakeDom(t, initialHash = "#market") {
  const sessionMap = new Map();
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
    replaceState(_state, _title, url) {
      const idx = String(url).indexOf("#");
      if (idx >= 0) host.location.hash = String(url).slice(idx);
    },
    pushState(_state, _title, url) {
      const idx = String(url).indexOf("#");
      if (idx >= 0) host.location.hash = String(url).slice(idx);
    },
  };
  host.scrollTo = () => {};
  host.setTimeout = setTimeout.bind(globalThis);
  host.clearTimeout = clearTimeout.bind(globalThis);
  host.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  host.HTMLIFrameElement = class {};
  host.HTMLElement = FakeElement;
  host.Node = FakeNode;
  host.Document = FakeNode;
  host.Element = FakeElement;
  host.Event = Event;
  host.CustomEvent = CustomEvent;

  const makeStorage = (map) => ({
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
  });
  host.sessionStorage = makeStorage(sessionMap);
  host.localStorage = makeStorage(localMap);

  doc.defaultView = host;
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createElementNS = (ns, tag) => new FakeElement(tag, doc, ns);
  doc.createTextNode = (text) => {
    const n = new FakeNode(3, doc);
    n.nodeValue = text;
    return n;
  };
  doc.createComment = (text) => {
    const n = new FakeNode(8, doc);
    n.nodeValue = text;
    return n;
  };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.activeElement = doc.body;
  doc.querySelector = () => null;
  doc.querySelectorAll = () => [];

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    sessionStorage: Object.getOwnPropertyDescriptor(globalThis, "sessionStorage"),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Element: globalThis.Element,
    URL_createObjectURL: URL.createObjectURL,
    URL_revokeObjectURL: URL.revokeObjectURL,
  };

  globalThis.window = host;
  globalThis.document = doc;
  globalThis.HTMLElement = FakeElement;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: host.sessionStorage });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: host.localStorage });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "node-test" },
  });
  URL.createObjectURL = () => "blob:mock-preview";
  URL.revokeObjectURL = () => {};

  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const roots = [];

  t.after(() => {
    for (const root of roots) {
      act(() => root.unmount());
    }
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.HTMLElement = prev.HTMLElement;
    globalThis.Node = prev.Node;
    globalThis.Element = prev.Element;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    if (prev.sessionStorage) Object.defineProperty(globalThis, "sessionStorage", prev.sessionStorage);
    else delete globalThis.sessionStorage;
    if (prev.localStorage) Object.defineProperty(globalThis, "localStorage", prev.localStorage);
    else delete globalThis.localStorage;
    if (prev.navigator) Object.defineProperty(globalThis, "navigator", prev.navigator);
    else delete globalThis.navigator;
    URL.createObjectURL = prev.URL_createObjectURL;
    URL.revokeObjectURL = prev.URL_revokeObjectURL;
  });

  return {
    host,
    doc,
    container,
    async mount(element) {
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(element);
        await flushMicrotasks();
      });
      return root;
    },
  };
}

function makeMerchant(overrides) {
  return {
    id: "m_1",
    name: "默认店铺",
    state: "ACTIVE",
    owner: true,
    roles: [],
    permissions: [],
    ...overrides,
  };
}

function makeUser(merchants = [], extra = {}) {
  return {
    id: "u_1",
    login: "buyer_demo",
    platformRoles: [],
    permissions: [],
    merchants,
    suppliers: [],
    ...extra,
  };
}

describe("P2 B01 Merchant Workspace Routing, Multi-Shop Entry State & Rejected Resubmit (#346, #347, #348)", () => {
  let server;
  let runner;
  let resolveMerchantEntry;
  let pickPreferredMerchant;
  let StorefrontHeader;
  let CatalogGrid;
  let StorefrontOpenShopModal;
  let SupplierShell;
  let App;
  let api;
  let storefrontApi;

  before(async () => {
    server = await createServer({
      root: adminWebRoot,
      configFile: false,
      cacheDir: path.join(os.tmpdir(), `vite-merchant-routing-test-${process.pid}`),
      logLevel: "silent",
      plugins: [reactPlugin()],
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
    });
    runner = createServerModuleRunner(server.environments.ssr);
    const entryMod = await runner.import("/src/domain/merchantEntry.ts");
    const headerMod = await runner.import("/src/pages/storefront/StorefrontHeader.tsx");
    const catalogMod = await runner.import("/src/pages/storefront/CatalogGrid.tsx");
    const buyerMod = await runner.import("/src/pages/Buyer.tsx");
    const shellMod = await runner.import("/src/components/SupplierShell.tsx");
    const appMod = await runner.import("/src/App.tsx");
    const apiMod = await runner.import("/src/services/api.ts");
    const sfApiMod = await runner.import("/src/pages/storefront/storefrontApi.ts");

    resolveMerchantEntry = entryMod.resolveMerchantEntry;
    pickPreferredMerchant = entryMod.pickPreferredMerchant;
    StorefrontHeader = headerMod.StorefrontHeader;
    CatalogGrid = catalogMod.CatalogGrid;
    StorefrontOpenShopModal = buyerMod.StorefrontOpenShopModal;
    SupplierShell = shellMod.SupplierShell;
    App = appMod.default;
    api = apiMod.api;
    storefrontApi = sfApiMod.storefrontApi;
  });

  after(async () => {
    await server?.close();
  });

  // ---------------------------------------------------------------------------
  // Issue #347: Domain resolution + StorefrontHeader / CatalogGrid / Modal UI
  // ---------------------------------------------------------------------------
  test("#347 resolveMerchantEntry classifies SUSPENDED, APPLIED, ACTIVE, and multi-shop orderings accurately", () => {
    const mActive = makeMerchant({ id: "m_act", name: "正常店", state: "ACTIVE", owner: false });
    const mApplied = makeMerchant({ id: "m_app", name: "审核店", state: "APPLIED", owner: true });
    const mSuspended = makeMerchant({ id: "m_sus", name: "暂停店", state: "SUSPENDED", owner: true });
    const mRejectedOwner = makeMerchant({ id: "m_rej_own", name: "驳回主店", state: "REJECTED", owner: true });
    const mRejectedStaff = makeMerchant({ id: "m_rej_stf", name: "驳回员工店", state: "REJECTED", owner: false });

    // Single SUSPENDED -> 卖家中心（已暂停）, NEVER 审核中
    const suspendedEntry = resolveMerchantEntry(makeUser([mSuspended]));
    assert.equal(suspendedEntry.hasMerchantCenter, true);
    assert.equal(suspendedEntry.merchantCenterLabel, "卖家中心（已暂停）");
    assert.equal(suspendedEntry.primaryMerchant?.id, "m_sus");
    assert.equal(suspendedEntry.ownerRejectedMerchant, undefined);

    // Single APPLIED -> 卖家中心（审核中）
    const appliedEntry = resolveMerchantEntry(makeUser([mApplied]));
    assert.equal(appliedEntry.hasMerchantCenter, true);
    assert.equal(appliedEntry.merchantCenterLabel, "卖家中心（审核中）");
    assert.equal(appliedEntry.primaryMerchant?.id, "m_app");
    assert.equal(appliedEntry.ownerRejectedMerchant, undefined);

    // Priority order: ACTIVE > APPLIED > SUSPENDED > REJECTED
    assert.equal(pickPreferredMerchant([mRejectedOwner, mSuspended, mApplied, mActive])?.id, "m_act");
    assert.equal(pickPreferredMerchant([mRejectedOwner, mSuspended, mApplied])?.id, "m_app");
    assert.equal(pickPreferredMerchant([mRejectedOwner, mSuspended])?.id, "m_sus");
    assert.equal(pickPreferredMerchant([mRejectedOwner])?.id, "m_rej_own");

    // Multi-shop [REJECTED(owner), ACTIVE(staff)] and [ACTIVE(staff), REJECTED(owner)] both expose BOTH entries
    for (const pair of [[mRejectedOwner, mActive], [mActive, mRejectedOwner]]) {
      const entry = resolveMerchantEntry(makeUser(pair));
      assert.equal(entry.hasMerchantCenter, true);
      assert.equal(entry.merchantCenterLabel, "卖家中心");
      assert.equal(entry.primaryMerchant?.id, "m_act");
      assert.equal(entry.merchantCenterMerchant?.id, "m_act");
      assert.equal(entry.ownerRejectedMerchant?.id, "m_rej_own");
      assert.equal(entry.rejectedMerchantForResubmit?.id, "m_rej_own");
    }

    // Non-owner REJECTED must NOT expose owner resubmit
    const staffRejEntry = resolveMerchantEntry(makeUser([mRejectedStaff]));
    assert.equal(staffRejEntry.hasMerchantCenter, false);
    assert.equal(staffRejEntry.ownerRejectedMerchant, undefined);
    assert.equal(staffRejEntry.rejectedMerchantForResubmit, undefined);
  });

  test("#347 StorefrontHeader renders SUSPENDED label and exposes BOTH merchant center + owner resubmit in either shop order", async (t) => {
    const dom = installFakeDom(t);
    const switched = [];
    let openShopClicks = 0;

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
      onOpenShopApply: () => { openShopClicks += 1; },
      onSwitchWorkspace: (ws) => switched.push(ws),
      onLogout: () => {},
    };

    const mSuspended = makeMerchant({ id: "m_sus", name: "暂停店", state: "SUSPENDED", owner: true });
    const root = await dom.mount(
      createElement(StorefrontHeader, { ...baseProps, user: makeUser([mSuspended]) }),
    );
    assert.match(dom.container.textContent, /卖家中心（已暂停）/);
    assert.doesNotMatch(dom.container.textContent, /卖家中心（审核中）/);

    const mActive = makeMerchant({ id: "m_act", name: "邀请店", state: "ACTIVE", owner: false });
    const mRejectedOwner = makeMerchant({ id: "m_rej", name: "自营驳回店", state: "REJECTED", owner: true });

    for (const pair of [[mRejectedOwner, mActive], [mActive, mRejectedOwner]]) {
      await act(async () => {
        root.render(createElement(StorefrontHeader, { ...baseProps, user: makeUser(pair) }));
        await flushMicrotasks();
      });
      const merchantPill = findOne(
        dom.container,
        (el) => el.tagName === "BUTTON" && el.textContent.trim() === "卖家中心",
        "merchant center pill",
      );
      const resubmitBtn = findOne(
        dom.container,
        (el) => el.tagName === "BUTTON" && el.textContent.includes("入驻已驳回 · 重新提交"),
        "resubmit link",
      );
      assert.equal(
        findElements(dom.container, (el) => el.tagName === "BUTTON" && el.textContent.trim() === "免费开店").length,
        0,
      );
      await clickEl(merchantPill);
      await clickEl(resubmitBtn);
    }
    assert.deepEqual(switched, ["merchant", "merchant"]);
    assert.equal(openShopClicks, 2);
  });

  test("#347 CatalogGrid & StorefrontOpenShopModal respect ownerRejectedMerchant for multi-shop and non-owner staff", async (t) => {
    const dom = installFakeDom(t);
    const mActive = makeMerchant({ id: "m_act", name: "邀请正常店", state: "ACTIVE", owner: false });
    const mRejectedOwner = makeMerchant({ id: "m_rej", name: "主账号驳回店", state: "REJECTED", owner: true });
    const mRejectedStaff = makeMerchant({ id: "m_rej_stf", name: "员工驳回店", state: "REJECTED", owner: false });

    const catalogBaseProps = {
      buyerStats: { pendingPay: 0, pendingShip: 0, pendingReceive: 0, afterSales: 0, quotes: 0 },
      categories: [],
      allItems: [],
      filteredItems: [],
      loading: false,
      error: "",
      scene: "ALL",
      selectedCategory: "ALL",
      sellerFilter: "ALL",
      pickupOnly: false,
      sortBy: "default",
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
    };

    // Multi-shop [ACTIVE(staff), REJECTED(owner)] still surfaces resubmit banner in CatalogGrid
    const root = await dom.mount(
      createElement(CatalogGrid, { ...catalogBaseProps, user: makeUser([mActive, mRejectedOwner]) }),
    );
    assert.match(dom.container.textContent, /入驻申请已驳回 · 点击整改重提 >/);

    // Non-owner REJECTED only -> does NOT mislabel resubmit banner in CatalogGrid
    await act(async () => {
      root.render(createElement(CatalogGrid, { ...catalogBaseProps, user: makeUser([mRejectedStaff]) }));
      await flushMicrotasks();
    });
    assert.doesNotMatch(dom.container.textContent, /入驻申请已驳回 · 点击整改重提 >/);

    // StorefrontOpenShopModal with non-owner REJECTED does NOT try to resubmit someone else's shop
    t.mock.method(api, "loadCategories", async () => [{ code: "GENERAL", name: "日用百货" }]);
    await act(async () => {
      root.render(
        createElement(StorefrontOpenShopModal, {
          open: true,
          user: makeUser([mRejectedStaff]),
          onClose: () => {},
          onApplied: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });
    assert.match(dom.container.textContent, /源头工厂 \/ 批发商家免费入驻/);
    assert.doesNotMatch(dom.container.textContent, /修改并重新提交开店申请/);
  });

  // ---------------------------------------------------------------------------
  // Issue #346: Stale-closure workspace switch on open-shop submit & guest login
  // ---------------------------------------------------------------------------
  test("#346 submitting open-shop modal switches immediately to #merchant without stale-closure permission warning", async (t) => {
    const dom = installFakeDom(t, "#market");
    const buyerBefore = makeUser([], { id: "u_buyer_346", login: "buyer_346" });
    const merchantAfter = makeMerchant({
      id: "m_new_346",
      name: "义乌星辰包装厂",
      state: "APPLIED",
      owner: true,
    });
    const buyerAfter = makeUser([merchantAfter], { id: "u_buyer_346", login: "buyer_346" });

    let meCallCount = 0;
    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "hasSession", () => true);
    t.mock.method(api, "health", async () => ({
      status: "ok",
      liveMode: true,
      pcStorefrontEnabled: true,
      allowedSellerTypes: ["MERCHANT", "FACTORY"],
    }));
    t.mock.method(api, "me", async () => {
      meCallCount += 1;
      return meCallCount === 1 ? buyerBefore : buyerAfter;
    });
    t.mock.method(api, "loadCategories", async () => [{ code: "GENERAL", name: "日用百货" }]);
    t.mock.method(api, "uploadEvidence", async () => ({ id: "ev_qual_346" }));
    t.mock.method(api, "runCommand", async (cmd) => {
      assert.equal(cmd, "merchant.apply");
      return {};
    });
    t.mock.method(api, "loadProductsPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadOrdersPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadQuotesPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadAfterSalesPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadDashboard", async () => null);
    t.mock.method(api, "loadShop", async () => ({
      merchantId: "m_new_346",
      shopName: "义乌星辰包装厂",
      logoRef: "",
      intro: "",
      servicePhone: "",
      pickupAddress: "",
      categories: ["GENERAL"],
    }));
    t.mock.method(storefrontApi, "hasSessionToken", () => true);
    t.mock.method(storefrontApi, "loadCategories", async () => [{ code: "GENERAL", name: "日用百货" }]);
    t.mock.method(storefrontApi, "loadCatalog", async () => []);
    t.mock.method(storefrontApi, "loadCart", async () => ({ items: [], groups: [], totalItems: 0 }));
    t.mock.method(storefrontApi, "loadBuyerOrders", async () => []);
    t.mock.method(storefrontApi, "loadBuyerQuotes", async () => []);
    t.mock.method(storefrontApi, "loadBuyerAppointments", async () => []);

    await dom.mount(createElement(App));
    await waitForCondition(() => dom.container.textContent.includes("免费开店"));

    const openShopBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "免费开店",
      "免费开店 button",
    );
    await clickEl(openShopBtn);
    await waitForCondition(() => dom.container.textContent.includes("提交免费开店申请"));

    const form = findOne(dom.container, (el) => el.tagName === "FORM" && el.className.includes("sf-apply-form"), "open shop form");
    const nameInput = findOne(
      form,
      (el) => el.tagName === "INPUT" && (el.type === "text" || el.getAttribute("type") === "text"),
      "legal name input",
    );
    await setInputValue(nameInput, "义乌星辰包装厂");

    const fileInput = findOne(
      form,
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
      "qualification file input",
    );
    const fileProps = getReactProps(fileInput);
    await act(async () => {
      fileProps.onChange({
        target: { files: [{ name: "license.png", type: "image/png", size: 1024 }] },
      });
      await flushMicrotasks();
    });

    await submitForm(form);

    await waitForCondition(() => dom.host.location.hash === "#merchant" && dom.container.textContent.includes("商家工作台"));

    assert.equal(dom.host.location.hash, "#merchant");
    assert.doesNotMatch(dom.container.textContent, /当前账号没有该工作空间权限/);
    assert.match(dom.container.textContent, /您的商家入驻正在等待平台审核/);
  });

  test("#346 sibling: guest clicking 免费开店 and logging in as existing merchant immediately enters #merchant without false warning", async (t) => {
    const dom = installFakeDom(t, "#market");
    const existingMerchant = makeMerchant({
      id: "m_existing_346",
      name: "金华源头五金厂",
      state: "ACTIVE",
      owner: true,
    });
    const loggedMerchantUser = makeUser([existingMerchant], { id: "u_m_346", login: "merchant_346" });

    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "hasSession", () => false);
    t.mock.method(api, "health", async () => ({
      status: "ok",
      liveMode: true,
      pcStorefrontEnabled: true,
      allowedSellerTypes: ["MERCHANT", "FACTORY"],
    }));
    t.mock.method(api, "login", async () => loggedMerchantUser);
    t.mock.method(api, "me", async () => loggedMerchantUser);
    t.mock.method(api, "loadProductsPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadOrdersPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadQuotesPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadAfterSalesPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadDashboard", async () => null);
    t.mock.method(api, "loadShop", async () => ({
      merchantId: "m_existing_346",
      shopName: "金华源头五金厂",
      logoRef: "",
      intro: "",
      servicePhone: "",
      pickupAddress: "",
      categories: ["GENERAL"],
    }));
    t.mock.method(storefrontApi, "hasSessionToken", () => false);
    t.mock.method(storefrontApi, "loadCategories", async () => []);
    t.mock.method(storefrontApi, "loadCatalog", async () => []);
    t.mock.method(storefrontApi, "loadCart", async () => ({ items: [], groups: [], totalItems: 0 }));
    t.mock.method(storefrontApi, "loadBuyerOrders", async () => []);
    t.mock.method(storefrontApi, "loadBuyerQuotes", async () => []);
    t.mock.method(storefrontApi, "loadBuyerAppointments", async () => []);

    await dom.mount(createElement(App));
    await waitForCondition(() => dom.container.textContent.includes("免费开店"));

    const openShopBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "免费开店",
      "guest 免费开店 button",
    );
    await clickEl(openShopBtn);
    await waitForCondition(() => dom.container.textContent.includes("请先登录或免费注册账号，在线提交开店申请"));

    const authDialog = findOne(dom.container, (el) => el.getAttribute("role") === "dialog", "auth dialog");
    const authForm = findOne(authDialog, (el) => el.tagName === "FORM", "auth form");
    const inputs = findElements(authForm, (el) => el.tagName === "INPUT");
    await setInputValue(inputs[0], "merchant_346");
    await setInputValue(inputs[1], "Secret123!");
    await submitForm(authForm);

    await waitForCondition(() => dom.host.location.hash === "#merchant" && dom.container.textContent.includes("商家工作台"));

    assert.equal(dom.host.location.hash, "#merchant");
    assert.doesNotMatch(dom.container.textContent, /当前账号没有该工作空间权限/);
    assert.match(dom.container.textContent, /金华源头五金厂/);
  });

  // ---------------------------------------------------------------------------
  // Issue #348: SupplierShell rejected banner shows reason + resubmit CTA/modal
  // ---------------------------------------------------------------------------
  test("#348 SupplierShell renders rejection reason and resubmit modal for REJECTED owner, and submits merchant.resubmit", async (t) => {
    const dom = installFakeDom(t, "#merchant");
    const commands = [];
    const resubmittedUsers = [];
    const notices = [];

    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "loadCategories", async () => [
      { code: "GENERAL", name: "日用百货" },
      { code: "PACKAGING", name: "包装耗材" },
    ]);
    t.mock.method(api, "resource", async (kind, id) => {
      assert.equal(kind, "merchants");
      assert.equal(id, "m_rej_348");
      return {
        id: "m_rej_348",
        legalName: "温州华盛包装厂",
        categories: ["PACKAGING"],
        qualificationRef: "ev_qual_348",
        reason: "营业执照公章模糊，请重拍上传",
      };
    });
    t.mock.method(api, "runCommand", async (cmd, payload) => {
      commands.push({ cmd, payload });
      return {};
    });
    t.mock.method(api, "me", async () =>
      makeUser([makeMerchant({ id: "m_rej_348", name: "温州华盛包装厂", state: "APPLIED", owner: true })]),
    );

    await dom.mount(
      createElement(SupplierShell, {
        section: "dashboard",
        merchantName: "温州华盛包装厂",
        merchantState: "REJECTED",
        merchantOwner: true,
        selectedMerchantId: "m_rej_348",
        onMerchantResubmitted: (u) => resubmittedUsers.push(u),
        onNotify: (text, tone) => notices.push({ text, tone }),
        onWorkspaceChange: () => {},
        onSectionChange: () => {},
        children: createElement("div", null, "工作台内容"),
      }),
    );

    await waitForCondition(() => dom.container.textContent.includes("营业执照公章模糊"));
    assert.match(dom.container.textContent, /审核意见：营业执照公章模糊，请重拍上传/);

    const resubmitBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("修改并重新提交资料"),
      "banner resubmit CTA",
    );
    await clickEl(resubmitBtn);

    await waitForCondition(() => dom.container.textContent.includes("重新提交开店审核"));
    const dialog = findOne(dom.container, (el) => el.getAttribute("role") === "dialog", "resubmit dialog");
    const form = findOne(dialog, (el) => el.tagName === "FORM", "resubmit form");
    await submitForm(form);

    assert.equal(commands.length, 1);
    assert.equal(commands[0].cmd, "merchant.resubmit");
    assert.deepEqual(commands[0].payload, {
      merchantId: "m_rej_348",
      qualificationRef: "ev_qual_348",
      categories: ["PACKAGING"],
    });
    assert.equal(resubmittedUsers.length, 1);
    assert.equal(resubmittedUsers[0].merchants[0].state, "APPLIED");
    assert.ok(notices.some((n) => n.text.includes("入驻资料已重新提交审核")));
    assert.equal(findElements(dom.container, (el) => el.getAttribute("role") === "dialog").length, 0);
  });

  test("#348 SupplierShell hides resubmit button for non-owner staff on REJECTED shop and prevents stale reason races", async (t) => {
    const dom = installFakeDom(t, "#merchant");
    let resolveFirst;
    const firstPromise = new Promise((r) => { resolveFirst = r; });

    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "resource", async (_kind, id) => {
      if (id === "m_rej_slow") return firstPromise;
      return { id: "m_rej_fast", reason: "第二家店铺最新驳回理由" };
    });

    const root = await dom.mount(
      createElement(SupplierShell, {
        section: "dashboard",
        merchantName: "员工视图店铺A",
        merchantState: "REJECTED",
        merchantOwner: false,
        selectedMerchantId: "m_rej_slow",
        onWorkspaceChange: () => {},
        onSectionChange: () => {},
        children: createElement("div", null, "工作台内容"),
      }),
    );

    // Switch to second rejected shop before first request settles
    await act(async () => {
      root.render(
        createElement(SupplierShell, {
          section: "dashboard",
          merchantName: "员工视图店铺B",
          merchantState: "REJECTED",
          merchantOwner: false,
          selectedMerchantId: "m_rej_fast",
          onWorkspaceChange: () => {},
          onSectionChange: () => {},
          children: createElement("div", null, "工作台内容"),
        }),
      );
      await flushMicrotasks();
    });

    // Resolve stale first request after switching
    await act(async () => {
      resolveFirst({ id: "m_rej_slow", reason: "过期旧理由不应覆盖" });
      await flushMicrotasks();
    });

    assert.match(dom.container.textContent, /审核意见：第二家店铺最新驳回理由/);
    assert.doesNotMatch(dom.container.textContent, /过期旧理由不应覆盖/);
    assert.match(dom.container.textContent, /请联系店铺主账号修改并重新提交资料/);
    assert.equal(
      findElements(dom.container, (el) => el.tagName === "BUTTON" && el.textContent.includes("修改并重新提交资料")).length,
      0,
    );
  });

  test("#389 (#348 residual): MerchantResubmitModal closes on Escape key via useOverlayLayer", async (t) => {
    const dom = installFakeDom(t, "#merchant");
    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "loadCategories", async () => [{ code: "GENERAL", name: "日用百货" }]);
    t.mock.method(api, "resource", async () => ({
      id: "m_esc_348",
      legalName: "逃逸按键测试厂",
      categories: ["GENERAL"],
      qualificationRef: "ev_esc",
      reason: "测试驳回理由",
    }));

    await dom.mount(
      createElement(SupplierShell, {
        section: "dashboard",
        merchantName: "逃逸按键测试厂",
        merchantState: "REJECTED",
        merchantOwner: true,
        selectedMerchantId: "m_esc_348",
        onWorkspaceChange: () => {},
        onSectionChange: () => {},
        children: createElement("div", null, "工作台内容"),
      }),
    );

    await waitForCondition(() => dom.container.textContent.includes("修改并重新提交资料"));
    const resubmitBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("修改并重新提交资料"),
      "banner resubmit CTA",
    );
    await clickEl(resubmitBtn);
    await waitForCondition(() => dom.container.textContent.includes("重新提交开店审核"));
    assert.equal(findElements(dom.container, (el) => el.getAttribute("role") === "dialog").length, 1);

    await act(async () => {
      const escEvent = new Event("keydown");
      escEvent.key = "Escape";
      dom.host.dispatchEvent(escEvent);
      await flushMicrotasks();
    });

    assert.equal(
      findElements(dom.container, (el) => el.getAttribute("role") === "dialog").length,
      0,
      "Pressing Escape must close MerchantResubmitModal",
    );
  });

  test("Wave 2-3 HashRouter: pcStorefrontEnabled=false fail-closes #buyer to #platform", async (t) => {
    const failClosedDom = installFakeDom(t, "#buyer");
    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "hasSession", () => false);
    t.mock.method(api, "health", async () => ({
      status: "ok",
      liveMode: true,
      pcStorefrontEnabled: false,
      allowedSellerTypes: ["SELF_OPERATED"],
    }));

    await failClosedDom.mount(createElement(App));
    await waitForCondition(() => failClosedDom.host.location.hash === "#platform");
    assert.equal(failClosedDom.host.location.hash, "#platform");
  });

  test("Wave 2-3 HashRouter: #platform/orders cold-loads orders section and declaratively syncs hashchange", async (t) => {
    const platformDom = installFakeDom(t, "#platform/orders");
    const platformAdmin = makeUser([], {
      id: "u_admin_w23",
      login: "admin_w23",
      platformRoles: ["ADMIN"],
      permissions: ["platform.order.read", "platform.merchant.review"],
    });
    t.mock.method(api, "isLive", () => true);
    t.mock.method(api, "hasSession", () => true);
    t.mock.method(api, "health", async () => ({
      status: "ok",
      liveMode: true,
      pcStorefrontEnabled: true,
      allowedSellerTypes: ["SELF_OPERATED"],
    }));
    t.mock.method(api, "me", async () => platformAdmin);
    t.mock.method(api, "loadMerchantsPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadProductsPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadOrdersPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadAfterSalesPage", async () => ({ items: [], nextCursor: null }));
    t.mock.method(api, "loadDashboard", async () => ({ scope: "platform" }));

    await platformDom.mount(createElement(App));
    await waitForCondition(() => platformDom.container.textContent.includes("订单监管"));
    assert.equal(platformDom.host.location.hash, "#platform/orders");

    await act(async () => {
      platformDom.host.location.hash = "#platform/merchants";
      platformDom.host.dispatchEvent(new Event("hashchange"));
      await flushMicrotasks();
    });
    await waitForCondition(() => platformDom.container.textContent.includes("商家管理"));
    assert.equal(platformDom.host.location.hash, "#platform/merchants");
  });
});
