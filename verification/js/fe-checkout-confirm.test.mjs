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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

function installFakeDom(t) {
  const storageMap = new Map();
  const localMap = new Map();
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = { hash: "#market", href: "http://localhost/#market", pathname: "/", search: "" };
  host.history = { pushState: () => {}, replaceState: () => {} };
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

function makeDetail(overrides = {}) {
  return {
    id: "LST-CONF-1",
    merchantId: "M-SELF-1",
    merchantName: "易富路自营仓",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    title: "工业重型货架（120×60）",
    priceCents: 12000,
    unit: "组",
    minOrderQty: 2,
    purchaseStep: 1,
    available: 80,
    deliveryMethods: ["SHIP", "PICKUP"],
    fulfillmentMode: "WAREHOUSE",
    tiers: [{ minQuantity: 2, unitPriceCents: 11500 }],
    ...overrides,
  };
}

function makeShop(overrides = {}) {
  return {
    id: "M-SELF-1",
    sellerType: "SELF_OPERATED",
    shopName: "易富路自营旗舰店",
    legalName: "浙江易富路自营供应链有限公司",
    pickupPoints: [
      {
        id: "PP-2",
        name: "萧山二号直提仓",
        address: "杭州市萧山区经济开发区B栋",
        businessHours: "09:00-18:00",
        contactPhone: "0571-88880002",
        isPrimary: false,
      },
      {
        id: "PP-1",
        name: "滨江一号直提仓",
        address: "杭州市滨江区江南大道100号",
        businessHours: "08:30-19:00",
        contactPhone: "0571-88880001",
      },
    ],
    ...overrides,
  };
}

function makeQuote(overrides = {}) {
  return {
    id: "Q-CONF-001",
    merchantId: "M-SELF-1",
    scene: "WHOLESALE",
    lines: [
      {
        lineId: "L-1",
        listingId: "LST-CONF-1",
        stockId: "STK-1",
        title: "工业重型货架（120×60）",
        quantity: 2,
        goodsCents: 23000,
        fulfillmentMode: "WAREHOUSE",
      },
    ],
    pricingBreakdown: [{ listingId: "LST-CONF-1", unitPriceCents: 11500 }],
    delivery: { method: "SHIP", receiver: "王采购", phone: "13957106688", address: "杭州市滨江区江南大道588号" },
    goodsCents: 23000,
    freightCents: 0,
    totalCents: 23000,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    ...overrides,
  };
}

describe("W2C-07b CheckoutModal Step 1 confirm behavior lock", () => {
  let viteServer;
  let shared;

  before(async () => {
    viteServer = await createServer({
      root: fileURLToPath(new URL("../../clients/admin-web", import.meta.url)),
      cacheDir: path.join(os.tmpdir(), `vite-test-confirm-${process.pid}`),
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
      plugins: [reactPlugin()],
    });
    const runner = createServerModuleRunner(viteServer.environments.ssr);
    const { CheckoutModal } = await runner.import("/src/pages/storefront/CheckoutModal.tsx");
    const { storefrontApi } = await runner.import("/src/pages/storefront/storefrontApi.ts");
    shared = { CheckoutModal, storefrontApi };
  });

  after(async () => {
    if (viteServer) await viteServer.close();
  });

  test("Step 1 delivery toggle (SHIP/PICKUP), pickup point selection, demo address fill, and 4 commercial disclosures", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const previewPayloads = [];

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async () => makeDetail(),
      loadBuyerOrders: async () => [],
      loadShop: async () => makeShop(),
      previewCheckout: async (payload) => {
        previewPayloads.push(payload);
        return makeQuote({
          delivery: payload.delivery,
          freightCents: payload.delivery.method === "PICKUP" ? 0 : 1500,
          totalCents: payload.delivery.method === "PICKUP" ? 23000 : 24500,
        });
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-C1", login: "buyerC1", roles: ["BUYER"] },
          selections: [{ listingId: "LST-CONF-1", quantity: 2, quotationId: "" }],
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    // 4 mandatory commercial disclosures rendered
    const disclosure = findAll(container, (el) => el.className.includes("sf-commercial-disclosure-card"))[0];
    assert.ok(disclosure, "commercial disclosure card must render");
    for (const label of ["销售与收款主体", "履约发货方", "运费计价规则", "发票开具规则"]) {
      assert.ok(disclosure.textContent.includes(label), `must display disclosure: ${label}`);
    }

    // Demo fill button fills shipping contact & triggers preview
    const demoFillBtn = findAll(container, (el) => el.className.includes("sf-demo-fill-chip"))[0];
    assert.ok(demoFillBtn, "demo address fill chip should render in liveMode=false");
    await act(async () => {
      getReactProps(demoFillBtn).onClick();
      await flushMicrotasks(12);
    });
    assert.ok(previewPayloads.some((p) => p.delivery.method === "SHIP" && p.delivery.phone === "13957106688"));

    // Toggle to PICKUP and verify sorted pickup points (primary PP-1 selected first), then select PP-2
    const pickupTab = findAll(container, (el) => el.getAttribute("role") === "tab" && el.textContent.includes("门店自提"))[0];
    assert.ok(pickupTab, "PICKUP tab must render");
    await act(async () => {
      getReactProps(pickupTab).onClick();
      await flushMicrotasks(12);
    });
    const storeCards = findAll(container, (el) => el.tagName === "BUTTON" && el.className.includes("sf-store-card"));
    assert.equal(storeCards.length, 2, "must render both pickup stores");
    assert.ok(storeCards[0].textContent.includes("滨江一号直提仓"), "一号 pickup point must be sorted first");
    assert.ok(storeCards[0].className.includes("is-selected"), "primary pickup point must be initially selected");

    await act(async () => {
      getReactProps(storeCards[1]).onClick();
      await flushMicrotasks(12);
    });
    assert.ok(
      previewPayloads.some((p) => p.delivery.method === "PICKUP" && p.delivery.pickupPointId === "PP-2"),
      "selecting second pickup store must trigger previewCheckout with pickupPointId=PP-2",
    );
  });

  test("Step 1 unavailable listing blocks checkout and surfaces return-to-cart / return-to-market actions", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    let returnedCartMsg = "";
    let returnedMarket = 0;
    let unavailableNotified = 0;

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async () => {
        const err = new Error("listing not published");
        err.code = "LISTING_NOT_PUBLISHED";
        err.status = 422;
        throw err;
      },
      loadBuyerOrders: async () => [],
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-C2", login: "buyerC2", roles: ["BUYER"] },
          selections: [{ listingId: "LST-GONE", quantity: 1, quotationId: "" }],
          fromCart: true,
          onClose: () => {},
          onListingUnavailable: () => { unavailableNotified += 1; },
          onReturnToCart: (msg) => { returnedCartMsg = msg; },
          onReturnToMarket: () => { returnedMarket += 1; },
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(12);
    });

    const unavailBox = findAll(container, (el) => el.getAttribute("data-testid") === "checkout-unavailable-state")[0];
    assert.ok(unavailBox, "checkout-unavailable-state must render on LISTING_NOT_PUBLISHED");
    assert.equal(unavailableNotified, 1);

    const backCartBtn = findAll(unavailBox, (el) => el.tagName === "BUTTON" && el.textContent.includes("返回进货单"))[0];
    const backMarketBtn = findAll(unavailBox, (el) => el.tagName === "BUTTON" && el.textContent.includes("返回商城首页"))[0];
    assert.ok(backCartBtn && backMarketBtn);
    await act(async () => {
      getReactProps(backCartBtn).onClick();
      getReactProps(backMarketBtn).onClick();
    });
    assert.ok(returnedCartMsg.length > 0);
    assert.equal(returnedMarket, 1);
  });

  test("Step 1 order.place COMMITTED transitions to cashier step and unmount during preview blocks late placeOrder", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    let createdOrderId = "";
    let removedIds = [];
    let placeOrderCalls = 0;

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async () => makeDetail(),
      loadBuyerOrders: async () => [
        {
          id: "ORD-HIST-1",
          version: 1,
          ownerId: "U-C3",
          merchantId: "M-SELF-1",
          scene: "WHOLESALE",
          lines: [],
          goodsCents: 1000,
          freightCents: 0,
          totalCents: 1000,
          delivery: { method: "SHIP", receiver: "历史联系人", phone: "13800138000", address: "杭州市西湖区文三路99号" },
          state: "COMPLETED",
          paymentState: "PAID",
        },
      ],
      loadShop: async () => makeShop(),
      loadBuyerPayments: async () => [],
      previewCheckout: async () => makeQuote(),
      placeOrder: async (quoteId) => {
        placeOrderCalls += 1;
        return {
          id: "ORD-PLACED-99",
          version: 1,
          ownerId: "U-C3",
          merchantId: "M-SELF-1",
          sellerType: "SELF_OPERATED",
          scene: "WHOLESALE",
          lines: makeQuote().lines,
          goodsCents: 23000,
          freightCents: 0,
          totalCents: 23000,
          delivery: { method: "SHIP", receiver: "历史联系人", phone: "13800138000", address: "杭州市西湖区文三路99号" },
          state: "PENDING_PAYMENT",
          paymentState: "UNPAID",
          quoteId,
        };
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-C3", login: "buyerC3", roles: ["BUYER"] },
          selections: [{ listingId: "LST-CONF-1", quantity: 2, quotationId: "" }],
          fromCart: true,
          onClose: () => {},
          onOrderCreated: (order, ids) => {
            createdOrderId = order.id;
            removedIds = ids;
          },
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(14);
    });

    // Historical address auto-hydrated and auto-previewed; submit order
    const savedCards = findAll(container, (el) => el.className.includes("sf-saved-addr-card"));
    assert.equal(savedCards.length, 1, "historical address should hydrate into saved address book");

    const submitBtn = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    assert.ok(submitBtn, "submit order button must render");
    await act(async () => {
      getReactProps(submitBtn).onClick();
      await flushMicrotasks(14);
    });

    assert.equal(placeOrderCalls, 1);
    assert.equal(createdOrderId, "ORD-PLACED-99");
    assert.deepEqual(removedIds, ["LST-CONF-1"]);
    assert.ok(
      container.textContent.includes("订单已生成，请完成付款"),
      "COMMITTED order.place must advance CheckoutModal to Step 2 cashier",
    );

    act(() => root.unmount());
    // Second mount: unmount while re-preview inside handlePlaceOrder is pending must NOT invoke placeOrder
    const hangingPreview = createDeferred();
    let secondPlaceCalls = 0;
    let previewCount = 0;
    patchObject(t, storefrontApi, {
      previewCheckout: async () => {
        previewCount += 1;
        if (previewCount === 1) {
          return makeQuote({ expiresAt: new Date(Date.now() - 10_000).toISOString() });
        }
        return hangingPreview.promise;
      },
      placeOrder: async () => {
        secondPlaceCalls += 1;
        throw new Error("must not be called after unmount");
      },
    });

    const root2 = createTrackedRoot();
    await act(async () => {
      root2.render(
        createElement(CheckoutModal, {
          user: { id: "U-C3B", login: "buyerC3B", roles: ["BUYER"] },
          selections: [{ listingId: "LST-CONF-1", quantity: 2, quotationId: "" }],
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(14);
    });

    const submitBtn2 = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    await act(async () => {
      getReactProps(submitBtn2).onClick();
      await flushMicrotasks(6);
    });
    assert.equal(previewCount, 2, "expired quote must trigger refresh preview before placeOrder");

    act(() => root2.unmount());
    await act(async () => {
      hangingPreview.resolve(makeQuote());
      await flushMicrotasks(12);
    });
    assert.equal(secondPlaceCalls, 0, "unmounting during handlePlaceOrder preview must NOT invoke placeOrder");
  });

  test("Step 1 SHIP order.place COMMITTED persists new shipping address to localStorage before CheckoutConfirmStep unmounts", async (t) => {
    const { host, container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async () => makeDetail(),
      loadBuyerOrders: async () => [],
      loadShop: async () => makeShop(),
      loadBuyerPayments: async () => [],
      previewCheckout: async (payload) => makeQuote({ delivery: payload.delivery }),
      placeOrder: async (quoteId) => ({
        id: "ORD-ADDR-1",
        version: 1,
        ownerId: "U-ADDR-PERSIST",
        merchantId: "M-SELF-1",
        sellerType: "SELF_OPERATED",
        scene: "WHOLESALE",
        lines: makeQuote().lines,
        goodsCents: 23000,
        freightCents: 0,
        totalCents: 23000,
        delivery: { method: "SHIP", receiver: "buyerAddr", phone: "13957106688", address: "杭州市滨江区江南大道588号企业集采收货处" },
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
        quoteId,
      }),
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-ADDR-PERSIST", login: "buyerAddr", roles: ["BUYER"] },
          selections: [{ listingId: "LST-CONF-1", quantity: 2, quotationId: "" }],
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(14);
    });

    // Fill demo shipping address (triggers previewCheckout) then submit SHIP order
    const demoFillBtn = findAll(container, (el) => el.className.includes("sf-demo-fill-chip"))[0];
    assert.ok(demoFillBtn, "demo fill button must render");
    await act(async () => {
      getReactProps(demoFillBtn).onClick();
      await flushMicrotasks(14);
    });

    const submitBtn = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    assert.ok(submitBtn, "submit button must render");
    await act(async () => {
      getReactProps(submitBtn).onClick();
      await flushMicrotasks(14);
    });

    assert.ok(
      container.textContent.includes("订单已生成，请完成付款"),
      "COMMITTED order must advance to Step 2 cashier",
    );
    const rawSaved = host.localStorage.getItem("yifulu.buyer.addresses.U-ADDR-PERSIST");
    assert.ok(rawSaved, "new shipping address must be persisted in localStorage before CheckoutConfirmStep unmounts");
    const parsed = JSON.parse(rawSaved);
    assert.equal(parsed[0]?.receiver, "buyerAddr");
    assert.equal(parsed[0]?.phone, "13957106688");
  });

  test("Issue #408: mixed ship-only and pickup-only items show delivery conflict blocking card without calling previewCheckout", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    let previewCalls = 0;
    const returnedMessages = [];

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async (id) =>
        id === "LST-SHIP-ONLY"
          ? makeDetail({ id, title: "仅快递商品", deliveryMethods: ["SHIP"] })
          : makeDetail({ id, title: "仅自提商品", deliveryMethods: ["PICKUP"] }),
      loadBuyerOrders: async () => [],
      loadShop: async () => makeShop(),
      previewCheckout: async () => {
        previewCalls += 1;
        return makeQuote();
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-408", login: "buyer408", roles: ["BUYER"] },
          selections: [
            { listingId: "LST-SHIP-ONLY", quantity: 2, quotationId: "" },
            { listingId: "LST-PICKUP-ONLY", quantity: 2, quotationId: "" },
          ],
          fromCart: true,
          onClose: () => {},
          onReturnToCart: (msg) => returnedMessages.push(msg),
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(16);
    });

    assert.equal(previewCalls, 0, "delivery conflict must NOT invoke checkout.preview");
    assert.equal(
      findAll(container, (el) => el.getAttribute("role") === "tablist").length,
      0,
      "delivery conflict must NOT render an empty delivery tablist",
    );
    const conflictCard = findAll(
      container,
      (el) => el.getAttribute("data-testid") === "checkout-delivery-conflict",
    )[0];
    assert.ok(conflictCard, "delivery conflict blocking card must render");
    assert.match(conflictCard.textContent, /所选商品配送方式冲突/);

    const submitBtn = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    assert.equal(submitBtn?.disabled, true, "primary submit button must be disabled on delivery conflict");

    const splitBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("返回进货单拆分结算"),
    )[0];
    assert.ok(splitBtn, "return-to-cart split button must render");
    await act(async () => {
      getReactProps(splitBtn).onClick();
      await flushMicrotasks(4);
    });
    assert.equal(returnedMessages.length, 1, "split button must invoke onReturnToCart");
  });

  test("Issue #411 & #413: switching SHIP/PICKUP avoids spurious price-diff banner, keeps maxLength bounds, and preserves real repricing detection", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    let goodsCents = 23000;

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async () => makeDetail(),
      loadBuyerOrders: async () => [],
      loadShop: async () => makeShop(),
      previewCheckout: async (payload) => {
        const freightCents = payload.delivery.method === "SHIP" ? 1500 : 0;
        return makeQuote({
          delivery: payload.delivery,
          goodsCents,
          freightCents,
          totalCents: goodsCents + freightCents,
        });
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-411", login: "buyer411", roles: ["BUYER"] },
          selections: [{ listingId: "LST-CONF-1", quantity: 2, quotationId: "" }],
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks(14);
    });

    // Verify Issue #413 SHIP input maxLength attributes (80 / 40 / 500)
    const shipInputs = findAll(container, (el) => el.tagName === "INPUT");
    assert.equal(shipInputs[0]?.getAttribute("maxlength"), "80", "receiver input must have maxLength=80");
    assert.equal(shipInputs[1]?.getAttribute("maxlength"), "40", "phone input must have maxLength=40");
    assert.equal(shipInputs[2]?.getAttribute("maxlength"), "500", "address input must have maxLength=500");

    // Fill demo address to get initial SHIP quote (23000 + 1500 = 24500)
    const demoFillBtn = findAll(container, (el) => el.className.includes("sf-demo-fill-chip"))[0];
    await act(async () => {
      getReactProps(demoFillBtn).onClick();
      await flushMicrotasks(14);
    });
    assert.equal(findAll(container, (el) => el.className.includes("sf-price-diff-banner")).length, 0);

    // Actively switch to PICKUP (freight drops 1500 -> 0): must NOT trigger price-diff banner
    const pickupTab = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.getAttribute("role") === "tab" && el.textContent.includes("门店自提"),
    )[0];
    assert.ok(pickupTab);
    await act(async () => {
      getReactProps(pickupTab).onClick();
      await flushMicrotasks(14);
    });
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-price-diff-banner")).length,
      0,
      "switching SHIP -> PICKUP must NOT show spurious price-diff banner",
    );
    const submitBtnAfterSwitch = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    assert.equal(submitBtnAfterSwitch?.textContent.trim(), "提交订单");

    // Verify Issue #413 PICKUP input maxLength attributes (80 / 40)
    const pickupInputs = findAll(container, (el) => el.tagName === "INPUT");
    assert.equal(pickupInputs[0]?.getAttribute("maxlength"), "80", "pickup receiver input must have maxLength=80");
    assert.equal(pickupInputs[1]?.getAttribute("maxlength"), "40", "pickup phone input must have maxLength=40");

    // External merchant repricing while staying on PICKUP MUST still trigger price-diff notice on blur
    goodsCents = 26000;
    await act(async () => {
      getReactProps(pickupInputs[0]).onBlur();
      await flushMicrotasks(14);
    });
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-price-diff-banner")).length,
      1,
      "external merchant repricing must still surface price-diff banner",
    );
  });

  test("Issue #412: in-flight order submission blocks backdrop click and disables close button", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    let resolvePlace;
    const placePromise = new Promise((resolve) => {
      resolvePlace = resolve;
    });
    let closeCalls = 0;
    const notes = [];

    patchObject(t, storefrontApi, {
      health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
      loadCatalogDetail: async () => makeDetail(),
      loadBuyerOrders: async () => [],
      loadShop: async () => makeShop(),
      previewCheckout: async (payload) => makeQuote({ delivery: payload.delivery }),
      placeOrder: () => placePromise,
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-412", login: "buyer412", roles: ["BUYER"] },
          selections: [{ listingId: "LST-CONF-1", quantity: 2, quotationId: "" }],
          onClose: () => { closeCalls += 1; },
          onViewOrderInCenter: () => {},
          onNotify: (text, tone) => notes.push({ text, tone }),
        }),
      );
      await flushMicrotasks(14);
    });

    const demoFillBtn = findAll(container, (el) => el.className.includes("sf-demo-fill-chip"))[0];
    await act(async () => {
      getReactProps(demoFillBtn).onClick();
      await flushMicrotasks(14);
    });

    const submitBtn = findAll(container, (el) => el.className.includes("sf-btn-submit-order"))[0];
    await act(async () => {
      getReactProps(submitBtn).onClick();
      await flushMicrotasks(6);
    });

    const closeBtn = findAll(container, (el) => el.className.includes("sf-modal-close"))[0];
    const backdrop = findAll(container, (el) => el.className.includes("sf-modal-backdrop"))[0];
    assert.equal(closeBtn?.disabled, true, "close button must be disabled while order.place is in flight");

    await act(async () => {
      getReactProps(backdrop).onClick();
      await flushMicrotasks(4);
    });
    assert.equal(closeCalls, 0, "backdrop click must NOT close modal during in-flight order submission");
    assert.ok(notes.some((n) => n.text.includes("请求正在处理中")), "blocked close should toast polite info notice");

    // Cleanly settle pending promise
    await act(async () => {
      resolvePlace({
        id: "ORD-412",
        version: 1,
        ownerId: "U-412",
        merchantId: "M-SELF-1",
        sellerType: "SELF_OPERATED",
        scene: "WHOLESALE",
        lines: makeQuote().lines,
        goodsCents: 23000,
        freightCents: 0,
        totalCents: 23000,
        delivery: { method: "SHIP", receiver: "buyer412", phone: "13957106688", address: "杭州市滨江区江南大道588号企业集采收货处" },
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
      });
      await flushMicrotasks(12);
    });
  });
});
