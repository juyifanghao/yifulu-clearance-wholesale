import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const adminRequire = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const React = adminRequire("react");
const { act } = React;
const { createRoot } = adminRequire("react-dom/client");
const { renderToStaticMarkup } = adminRequire("react-dom/server");
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(adminRequire.resolve("vite"))
);

const webRoot = fileURLToPath(new URL("../../clients/admin-web", import.meta.url));

class MiniNode {
  constructor(nodeType, ownerDocument) {
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._listeners = new Map();
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null;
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
    child.parentNode = this;
    const i = this.childNodes.indexOf(ref);
    if (i < 0) this.childNodes.push(child);
    else this.childNodes.splice(i, 0, child);
    return child;
  }
  removeChild(child) {
    const i = this.childNodes.indexOf(child);
    if (i >= 0) {
      this.childNodes.splice(i, 1);
      child.parentNode = null;
    }
    return child;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
  dispatchEvent(evt) {
    for (const fn of this._listeners.get(evt.type) ?? []) fn(evt);
    return true;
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

class MiniText extends MiniNode {
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this.nodeValue = String(text);
  }
  get textContent() { return this.nodeValue; }
  set textContent(v) { this.nodeValue = String(v ?? ""); }
}

class MiniComment extends MiniNode {
  constructor(text, ownerDocument) {
    super(8, ownerDocument);
    this.nodeValue = String(text);
  }
}

class MiniElement extends MiniNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = {};
    this._value = "";
    this._checked = false;
    this.disabled = false;
    this.readOnly = false;
    this.type = "";
    this.selected = false;
    this.defaultSelected = false;
  }
  get options() {
    const out = [];
    const collect = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 1 && c.tagName === "OPTION") out.push(c);
        else if (c.nodeType === 1) collect(c);
      }
    };
    collect(this);
    return out;
  }
  get value() { return this._value; }
  set value(v) { this._value = String(v ?? ""); }
  get checked() { return this._checked; }
  set checked(v) { this._checked = Boolean(v); }
  get className() { return this.attributes.get("class") ?? ""; }
  set className(v) { this.attributes.set("class", String(v ?? "")); }
  setAttribute(k, v) {
    const s = String(v ?? "");
    this.attributes.set(k, s);
    if (k === "value") this._value = s;
    if (k === "type") this.type = s;
    if (k === "disabled") this.disabled = true;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  hasAttribute(k) { return this.attributes.has(k); }
  get textContent() {
    return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.nodeType === 1 ? c.textContent : "")).join("");
  }
  set textContent(v) {
    this.childNodes = [];
    if (v) this.appendChild(new MiniText(v, this.ownerDocument));
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() {}
  querySelectorAll() { return []; }
}

function createMiniDomEnv(t, apiMod) {
  const createdUrls = [];
  const revokedUrls = [];
  let blobSeq = 0;

  const host = {
    HTMLElement: MiniElement,
    Node: MiniNode,
    HTMLIFrameElement: class {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
  };
  const doc = new MiniNode(9, null);
  doc.ownerDocument = doc;
  doc.defaultView = host;
  doc.activeElement = null;
  doc.documentElement = new MiniElement("HTML", doc);
  doc.body = new MiniElement("BODY", doc);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => new MiniElement(tag, doc);
  doc.createElementNS = (ns, tag) => new MiniElement(tag, doc, ns);
  doc.createTextNode = (text) => new MiniText(text, doc);
  doc.createComment = (text) => new MiniComment(text, doc);
  host.document = doc;

  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const savedGlobals = [
    "window", "document", "HTMLElement", "Node", "sessionStorage", "IS_REACT_ACT_ENVIRONMENT",
  ].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: MiniElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MiniNode });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => "tok_qe", setItem() {}, removeItem() {}, clear() {} },
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  URL.createObjectURL = () => {
    blobSeq += 1;
    const url = `blob:qe-test-${blobSeq}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => { revokedUrls.push(url); };

  const root = createRoot(container);
  let mounted = true;
  const unmount = () => {
    if (mounted) {
      act(() => root.unmount());
      mounted = false;
    }
  };
  t.after(() => {
    unmount();
    apiMod.clearSession();
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    for (const [k, desc] of savedGlobals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const walk = (node, pred, out = []) => {
    if (node.nodeType === 1 && pred(node)) out.push(node);
    for (const c of node.childNodes) walk(c, pred, out);
    return out;
  };
  const reactProps = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };
  return {
    root, container, createdUrls, revokedUrls, unmount,
    findAll: (pred) => walk(container, pred),
    reactProps,
  };
}

function makeProduct(overrides = {}) {
  return {
    id: "off_qe_1",
    offerId: "off_qe_1",
    listingId: "lst_qe_1",
    stockId: "stk_qe_1",
    offerVersion: 3,
    contentVersion: 3,
    title: "加厚五层瓦楞纸箱",
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: "m_qe_1",
    merchantName: "富路包装厂",
    category: "PACKAGING",
    price: 12.5,
    stock: 200,
    sold: 10,
    updatedAt: "2026-12-01 10:00",
    cover: "加",
    accent: "mint",
    skuCode: "SKU-QE-01",
    specs: "材质：五层瓦楞 · 颜色：牛皮色",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 5,
    tiers: [
      { threshold: 1, unitPrice: 12.5 },
      { threshold: 50, unitPrice: 11.25 },
    ],
    quoteStatus: "NORMAL",
    stockSource: "SELF",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    evidenceId: "ev_qe_1",
    imageUrl: "blob:existing-1",
    ...overrides,
  };
}

function makeSuppliers() {
  return [
    {
      id: "sup_qe_1",
      version: 1,
      merchantId: "m_qe_1",
      name: "华东直发厂",
      state: "ACTIVE",
      memberUserIds: [],
    },
  ];
}

function makeProps(overrides = {}) {
  return {
    product: makeProduct(),
    initialTab: "pricing",
    hasStockAccess: true,
    canReadInventory: true,
    suppliers: makeSuppliers(),
    categoryLabel: "包装耗材",
    canEdit: true,
    canClone: true,
    onCloneVariant: () => {},
    onClose: () => {},
    onSaved: () => {},
    onNotify: () => {},
    ...overrides,
  };
}

describe("FT-06a QuoteEditor behavior lock", () => {
  let viteServer;
  let QuoteEditor;
  let api;

  before(async () => {
    viteServer = await createServer({
      root: webRoot,
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
    });
    const runner = createServerModuleRunner(viteServer.environments.ssr);
    const apiMod = await runner.import("/src/services/api.ts");
    const qeMod = await runner.import("/src/pages/merchant/offers/QuoteEditor.tsx");
    api = apiMod.api;
    QuoteEditor = qeMod.QuoteEditor;
  });

  after(async () => {
    if (viteServer) await viteServer.close();
  });

  test("SSR: renders pricing tab tiers, discount tags, resubmit action and readonly gate", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        QuoteEditor,
        makeProps({ onResubmit: () => {} }),
      ),
    );
    assert.ok(html.includes("编辑商品与报价"));
    assert.ok(html.includes("多档阶梯价"));
    assert.ok(html.includes("9折"));
    assert.ok(html.includes("直接重新提审"));
    assert.ok(html.includes("保存并重新审核"));

    const roHtml = renderToStaticMarkup(
      React.createElement(QuoteEditor, makeProps({ canEdit: false, canReadInventory: false, hasStockAccess: false })),
    );
    assert.ok(roHtml.includes("无库存权限"));
    assert.ok(roHtml.includes("无编辑权限"));
  });

  test("SSR: renders profile tab with published auto-suspend note, dropship SHIP-only lock and specs", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        QuoteEditor,
        makeProps({
          initialTab: "profile",
          product: makeProduct({ stockSource: "DROPSHIP", fulfillmentMode: "SUPPLIER_DROPSHIP" }),
          initialDetail: {
            id: "off_qe_1",
            version: 4,
            merchantId: "m_qe_1",
            spuId: "SPU-QE-1",
            skuCode: "SKU-QE-01",
            title: "代发五层纸箱",
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPriceCents: 1250 }],
            mixedGroupId: "",
            deliveryMethods: ["SHIP"],
            deliveryFeeCents: 600,
            description: "厂家直发",
            images: ["ev_qe_1"],
            specs: { 材质: "五层", 承重: "30kg" },
            fulfillmentMode: "SUPPLIER_DROPSHIP",
            supplierId: "sup_qe_1",
            supplierSkuCode: "SUP-SKU-9",
            supplierCostCents: 850,
          },
        }),
      ),
    );
    assert.ok(html.includes("保存修改将自动下架并重新送审"));
    assert.ok(html.includes("下架并保存修改"));
    assert.ok(html.includes("SPU-QE-1"));
    assert.ok(html.includes("发同款新规格 / 单位"));
    assert.ok(html.includes("merchant-check-chip is-disabled"));
  });

  test("Pricing tab: rejects non-monotonic tiers and saves valid pricing via api.repriceWholesale", async (t) => {
    const dom = createMiniDomEnv(t, api);
    t.mock.method(api, "isLive", () => false);
    const repriceCalls = [];
    const saved = [];
    const notices = [];
    t.mock.method(api, "repriceWholesale", async (prod, payload) => {
      repriceCalls.push(payload);
      return { ...prod, minOrderQty: payload.minOrderQty, purchaseStep: payload.purchaseStep, status: "PENDING_REVIEW" };
    });

    act(() => {
      dom.root.render(
        React.createElement(
          QuoteEditor,
          makeProps({
            onSaved: (p) => saved.push(p),
            onNotify: (msg) => notices.push(msg),
          }),
        ),
      );
    });

    // Make tier 2 price higher than tier 1 -> must fail validation without calling API
    const tier2PriceInput = dom.findAll(
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "第2档单价",
    )[0];
    assert.ok(tier2PriceInput);
    act(() => dom.reactProps(tier2PriceInput).onChange({ target: { value: "15.00" } }));

    const saveBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存并重新审核"),
    )[0];
    await act(async () => {
      await dom.reactProps(saveBtn).onClick();
    });
    assert.equal(repriceCalls.length, 0);
    assert.ok(dom.container.textContent.includes("阶梯单价不能高于前一档"));

    // Fix tier 2 price to valid lower price -> submits successfully
    act(() => dom.reactProps(tier2PriceInput).onChange({ target: { value: "10.00" } }));
    await act(async () => {
      await dom.reactProps(saveBtn).onClick();
    });
    assert.equal(repriceCalls.length, 1);
    assert.equal(repriceCalls[0].tiers[1].unitPriceCents, 1000);
    assert.equal(saved.length, 1);
    assert.ok(notices.some((n) => n.includes("报价已更新")));
  });

  test("Profile tab: live PUBLISHED revision suspends listing first then sends wholesale.revise with exact payload", async (t) => {
    const dom = createMiniDomEnv(t, api);
    t.mock.method(api, "isLive", () => true);

    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
      const href = String(url);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ href, body });
      if (href.includes("/api/resources/offers/off_qe_1")) {
        return Response.json({
          data: {
            id: "off_qe_1",
            version: 7,
            merchantId: "m_qe_1",
            spuId: "SPU-LIVE-7",
            skuCode: "SKU-QE-01",
            title: "服务端原标题",
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPriceCents: 1250 }],
            mixedGroupId: "",
            deliveryMethods: ["SHIP", "PICKUP"],
            deliveryFeeCents: 500,
            description: "原说明",
            images: ["ev_qe_1"],
            specs: { 颜色: "本色" },
            fulfillmentMode: "COMPANY_WAREHOUSE",
            supplierId: "",
            supplierSkuCode: "",
            supplierCostCents: null,
          },
        });
      }
      if (href.includes("/api/commands/listing.suspend")) {
        return Response.json({ data: { id: "lst_qe_1", state: "SUSPENDED" } });
      }
      if (href.includes("/api/commands/wholesale.revise")) {
        return Response.json({
          data: {
            id: "off_qe_1",
            version: 8,
            merchantId: "m_qe_1",
            spuId: "SPU-LIVE-7",
            skuCode: "SKU-QE-01",
            title: body.title,
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPriceCents: 1250 }],
            mixedGroupId: "",
            deliveryMethods: body.deliveryMethods,
            deliveryFeeCents: body.deliveryFeeCents,
            description: body.description,
            images: body.images,
            specs: body.specs,
            fulfillmentMode: body.fulfillmentMode,
            supplierId: body.supplierId,
            supplierSkuCode: body.supplierSkuCode,
            supplierCostCents: body.supplierCostCents,
          },
        });
      }
      return Response.json({ data: {} });
    });

    const saved = [];
    await act(async () => {
      dom.root.render(
        React.createElement(
          QuoteEditor,
          makeProps({
            initialTab: "profile",
            onSaved: (p, d) => saved.push({ p, d }),
          }),
        ),
      );
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.ok(dom.container.textContent.includes("SPU-LIVE-7"), "live detail hydration must populate spuId");

    const submitBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("下架并保存修改"),
    )[0];
    assert.ok(submitBtn);
    await act(async () => {
      await dom.reactProps(submitBtn).onClick();
    });

    const cmdOrder = calls
      .filter((c) => c.href.includes("/api/commands/"))
      .map((c) => c.href.split("/api/commands/")[1]);
    assert.deepEqual(cmdOrder, ["listing.suspend", "wholesale.revise"]);
    const reviseCall = calls.find((c) => c.href.includes("wholesale.revise"));
    assert.equal(reviseCall.body.expectedVersion, 7);
    assert.equal(reviseCall.body.title, "服务端原标题");
    assert.equal(saved.length, 1);
    assert.equal(saved[0].p.status, "PENDING_REVIEW");
    assert.equal(saved[0].d.version, 8);
  });

  test("FT-06a-fix RED/GREEN #1: revokes local blob URLs on remove/unmount and aborts remaining multi-file uploads after unmount", async (t) => {
    const dom = createMiniDomEnv(t, api);
    let uploadSeq = 0;
    t.mock.method(api, "uploadEvidence", async () => ({ id: `ev_qe_uncached_${++uploadSeq}` }));
    const makePng = (name) => new File([new Uint8Array(32).fill(1)], name, { type: "image/png" });

    act(() => {
      dom.root.render(React.createElement(QuoteEditor, makeProps({ initialTab: "profile" })));
    });
    const fileInput = dom.findAll(
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
    )[0];
    assert.ok(fileInput);

    await act(async () => {
      await dom.reactProps(fileInput).onChange({
        target: { files: [makePng("q1.png"), makePng("q2.png")], value: "" },
      });
    });
    assert.deepEqual(dom.createdUrls, ["blob:qe-test-1", "blob:qe-test-2"]);
    assert.deepEqual(dom.revokedUrls, []);

    const removeBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "移除第2张图片",
    )[0];
    assert.ok(removeBtn);
    act(() => dom.reactProps(removeBtn).onClick());
    assert.deepEqual(dom.revokedUrls, ["blob:qe-test-1"], "removing uploaded image must immediately revoke its blob URL");

    dom.unmount();
    assert.deepEqual(
      dom.revokedUrls,
      ["blob:qe-test-1", "blob:qe-test-2"],
      "unmounting drawer without saving must revoke remaining owned blob URLs",
    );
  });

  test("FT-06a-fix RED/GREEN #2: sync re-entry mutex blocks double savePricing and unmount during suspend aborts wholesale.revise", async (t) => {
    const dom = createMiniDomEnv(t, api);
    t.mock.method(api, "isLive", () => true);

    let repriceResolve;
    const repriceGate = new Promise((r) => { repriceResolve = r; });
    let repriceCalls = 0;
    t.mock.method(api, "repriceWholesale", async (prod) => {
      repriceCalls += 1;
      await repriceGate;
      return { ...prod, status: "PENDING_REVIEW" };
    });

    let suspendResolve;
    const suspendGate = new Promise((r) => { suspendResolve = r; });
    let suspendCalls = 0;
    let reviseCalls = 0;
    t.mock.method(globalThis, "fetch", async (url) => {
      const href = String(url);
      if (href.includes("/api/commands/listing.suspend")) {
        suspendCalls += 1;
        await suspendGate;
        return Response.json({ data: { id: "lst_qe_1", state: "SUSPENDED" } });
      }
      if (href.includes("/api/commands/wholesale.revise")) {
        reviseCalls += 1;
        return Response.json({ data: { id: "off_qe_1", version: 5 } });
      }
      return Response.json({ data: {} });
    });

    const saved = [];
    const notices = [];
    act(() => {
      dom.root.render(
        React.createElement(
          QuoteEditor,
          makeProps({
            initialDetail: {
              id: "off_qe_1", version: 4, merchantId: "m_qe_1", spuId: "SPU-1", skuCode: "SKU-1",
              title: "测试品", category: "PACKAGING", unit: "箱", minOrderQty: 10, purchaseStep: 5,
              tiers: [{ threshold: 1, unitPriceCents: 1250 }], mixedGroupId: "",
              deliveryMethods: ["SHIP"], deliveryFeeCents: 0, description: "说明",
              images: ["ev_qe_1"], specs: { 颜色: "本色" },
              fulfillmentMode: "COMPANY_WAREHOUSE", supplierId: "", supplierSkuCode: "", supplierCostCents: null,
            },
            onSaved: (p) => saved.push(p),
            onNotify: (m) => notices.push(m),
          }),
        ),
      );
    });

    const savePricingBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存并重新审核"),
    )[0];
    act(() => {
      dom.reactProps(savePricingBtn).onClick();
      dom.reactProps(savePricingBtn).onClick();
    });
    await act(async () => {
      repriceResolve();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(repriceCalls, 1, "rapid double-click on savePricing must send exactly 1 repriceWholesale");

    // Switch to profile tab and trigger PUBLISHED save, then unmount while suspend is in flight
    const profileTab = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("商品资料与代发"),
    )[0];
    act(() => dom.reactProps(profileTab).onClick());

    const saveProfileBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("下架并保存修改"),
    )[0];
    act(() => dom.reactProps(saveProfileBtn).onClick());
    assert.equal(suspendCalls, 1);

    const savedBeforeUnmount = saved.length;
    const noticesBeforeUnmount = notices.length;
    dom.unmount();
    await act(async () => {
      suspendResolve();
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.equal(reviseCalls, 0, "unmounting during listing.suspend must abort before wholesale.revise");
    assert.equal(saved.length, savedBeforeUnmount, "must not call onSaved after unmount");
    assert.equal(notices.length, noticesBeforeUnmount, "must not call onNotify after unmount");
  });

  test("FT-06a-fix RED/GREEN #3: late loadMerchantOfferDetail hydration must not clobber user profile edits", async (t) => {
    const dom = createMiniDomEnv(t, api);
    t.mock.method(api, "isLive", () => true);

    let detailResolve;
    const detailGate = new Promise((r) => { detailResolve = r; });
    t.mock.method(globalThis, "fetch", async (url) => {
      if (String(url).includes("/api/resources/offers/off_qe_1")) {
        await detailGate;
        return Response.json({
          data: {
            id: "off_qe_1", version: 9, merchantId: "m_qe_1", spuId: "SPU-9", skuCode: "SKU-QE-01",
            title: "服务端旧标题", category: "PACKAGING", unit: "箱", minOrderQty: 10, purchaseStep: 5,
            tiers: [{ threshold: 1, unitPriceCents: 1250 }], mixedGroupId: "",
            deliveryMethods: ["SHIP"], deliveryFeeCents: 0, description: "旧说明",
            images: ["ev_qe_1"], specs: { 颜色: "旧色" },
            fulfillmentMode: "COMPANY_WAREHOUSE", supplierId: "", supplierSkuCode: "", supplierCostCents: null,
          },
        });
      }
      return Response.json({ data: {} });
    });

    act(() => {
      dom.root.render(React.createElement(QuoteEditor, makeProps({ initialTab: "profile" })));
    });

    const titleInput = dom.findAll(
      (el) => el.tagName === "INPUT" && el.value === "加厚五层瓦楞纸箱",
    )[0];
    assert.ok(titleInput, "expected profile title input");
    act(() => dom.reactProps(titleInput).onChange({ target: { value: "商家手改新标题" } }));
    assert.equal(titleInput.value, "商家手改新标题");

    await act(async () => {
      detailResolve();
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.equal(titleInput.value, "商家手改新标题", "late detail hydration must not clobber user-edited title");
  });

  test("FT-06a-fix RED/GREEN #4: unmounting mid-multi-file upload aborts remaining evidence.upload calls", async (t) => {
    const dom = createMiniDomEnv(t, api);
    t.mock.method(api, "isLive", () => true);
    const makePng = (name) => new File([new Uint8Array(32).fill(1)], name, { type: "image/png" });

    let uploadCalls = 0;
    let firstResolve;
    const firstGate = new Promise((r) => { firstResolve = r; });
    t.mock.method(api, "uploadEvidence", async () => {
      uploadCalls += 1;
      if (uploadCalls === 1) await firstGate;
      return { id: `ev_qe_up_${uploadCalls}` };
    });

    act(() => {
      dom.root.render(React.createElement(QuoteEditor, makeProps({ initialTab: "profile" })));
    });
    const fileInput = dom.findAll(
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
    )[0];

    let upPromise;
    act(() => {
      upPromise = dom.reactProps(fileInput).onChange({
        target: { files: [makePng("a.png"), makePng("b.png")], value: "" },
      });
    });
    assert.equal(uploadCalls, 1);
    dom.unmount();

    await act(async () => {
      firstResolve();
      await upPromise;
    });
    assert.equal(uploadCalls, 1, "must NOT upload file 2 after QuoteEditor unmount");
    assert.deepEqual(dom.createdUrls, [], "must NOT allocate blob URL after unmount");
  });

  test("FT-06a-fix RED/GREEN #5: handleResubmit blocks same-frame double click, locks cancel/savePricing, and guards unmount", async (t) => {
    const dom = createMiniDomEnv(t, api);
    t.mock.method(api, "isLive", () => true);

    let resubmitCalls = 0;
    let repriceCalls = 0;
    let resubmitResolve;
    const resubmitGate = new Promise((r) => { resubmitResolve = r; });

    t.mock.method(api, "repriceWholesale", async () => {
      repriceCalls += 1;
      return {};
    });

    act(() => {
      dom.root.render(
        React.createElement(
          QuoteEditor,
          makeProps({
            product: makeProduct({ status: "SUSPENDED" }),
            initialDetail: {
              id: "off_qe_1", version: 4, merchantId: "m_qe_1", spuId: "SPU-1", skuCode: "SKU-1",
              title: "测试品", category: "PACKAGING", unit: "箱", minOrderQty: 10, purchaseStep: 5,
              tiers: [{ threshold: 1, unitPriceCents: 1250 }], mixedGroupId: "",
              deliveryMethods: ["SHIP"], deliveryFeeCents: 0, description: "说明",
              images: ["ev_qe_1"], specs: { 颜色: "本色" },
              fulfillmentMode: "COMPANY_WAREHOUSE", supplierId: "", supplierSkuCode: "", supplierCostCents: null,
            },
            onResubmit: async () => {
              resubmitCalls += 1;
              await resubmitGate;
            },
          }),
        ),
      );
    });

    const resubmitBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("直接重新提审"),
    )[0];
    const savePricingBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存并重新审核"),
    )[0];
    const cancelBtn = dom.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "取消",
    )[0];

    act(() => {
      dom.reactProps(resubmitBtn).onClick();
      dom.reactProps(resubmitBtn).onClick();
      dom.reactProps(savePricingBtn).onClick();
    });

    assert.equal(resubmitCalls, 1, "same-frame double-click on 直接重新提审 must fire exactly 1 onResubmit");
    assert.equal(repriceCalls, 0, "in-flight onResubmit must cross-mutex block savePricing");
    assert.equal(resubmitBtn.disabled, true, "直接重新提审 must be disabled while in flight");
    assert.equal(savePricingBtn.disabled, true, "保存并重新审核 must be disabled while in flight");
    assert.equal(cancelBtn.disabled, true, "取消 must be disabled while onResubmit is in flight");

    await act(async () => {
      resubmitResolve();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(resubmitBtn.disabled, false, "直接重新提审 must unlock after completion");
  });
});
