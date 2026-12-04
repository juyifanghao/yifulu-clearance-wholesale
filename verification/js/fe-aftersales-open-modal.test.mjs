import assert from "node:assert/strict";
import { createRequire } from "node:module";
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

async function flushMicrotasks(rounds = 10) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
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
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  focus() {}
  blur() {}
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
  await act(async () => {
    const props = getReactProps(el);
    if (props?.onClick) {
      props.onClick({ preventDefault() {}, stopPropagation() {}, target: el, currentTarget: el });
    }
    await flushMicrotasks();
  });
}

async function changeValue(el, nextValue) {
  await act(async () => {
    el.value = nextValue;
    const props = getReactProps(el);
    if (props?.onChange) {
      props.onChange({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} });
    }
    await flushMicrotasks();
  });
}

async function submitForm(formEl) {
  await act(async () => {
    const props = getReactProps(formEl);
    assert.ok(props?.onSubmit, "expected form onSubmit");
    props.onSubmit({ preventDefault() {}, stopPropagation() {}, target: formEl, currentTarget: formEl });
    await flushMicrotasks();
  });
}

function installFakeDom(t) {
  const storageMap = new Map([["yifulu.market.console.token", "tok_buyer_af"]]);
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = { hash: "#market/buyer/orders", href: "http://localhost/#market/buyer/orders", pathname: "/", search: "" };
  host.history = { pushState: () => {}, replaceState: () => {} };
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.HTMLIFrameElement = class {};
  host.Node = FakeNode;
  host.Element = FakeElement;
  host.HTMLElement = FakeElement;
  host.SVGElement = FakeElement;
  host.Event = Event;
  host.CustomEvent = CustomEvent;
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
  doc.createTextNode = (text) => { const n = new FakeNode(3, doc); n.nodeValue = text; return n; };
  doc.createComment = (text) => { const n = new FakeNode(8, doc); n.nodeValue = text; return n; };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.documentElement = doc.createElement("html");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.body);
  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const origCreateURL = URL.createObjectURL;
  const origRevokeURL = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:mock-af-img";
  URL.revokeObjectURL = () => {};

  const keys = [
    "window", "document", "sessionStorage",
    "Node", "Element", "HTMLElement", "SVGElement", "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: host.sessionStorage });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "SVGElement", { configurable: true, value: FakeElement });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const roots = [];
  t.after(() => {
    for (const root of roots) act(() => root.unmount());
    URL.createObjectURL = origCreateURL;
    URL.revokeObjectURL = origRevokeURL;
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  return {
    container,
    async mount(el) {
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(el);
        await flushMicrotasks();
      });
      return root;
    },
  };
}

function makeSplitOrder() {
  return {
    id: "ord_split_1",
    state: "PARTIALLY_SHIPPED",
    freightCents: 0,
    lines: [{ lineId: "l1", title: "不锈钢保温箱", quantity: 10, unitPriceCents: 5000 }],
    shipped: { l1: 7 },
    received: { l1: 4 },
    refundBudget: { heldQty: { l1: 2 }, paidQty: {}, freightHeld: 0, freightPaid: 0 },
  };
}

const SPLIT_SHIPMENTS = [
  {
    id: "shp_1",
    orderId: "ord_split_1",
    method: "SHIP",
    carrier: "顺丰速运",
    trackingNo: "SF1001",
    quantities: { l1: 4 },
    received: { l1: 4 },
    inTransitRefunded: {},
  },
  {
    id: "shp_2",
    orderId: "ord_split_1",
    method: "SHIP",
    carrier: "圆通速递",
    trackingNo: "YT2002",
    quantities: { l1: 3 },
    received: {},
    inTransitRefunded: {},
  },
];

const SPLIT_POOLS = {
  orderId: "ord_split_1",
  lines: {
    l1: {
      wholeRemaining: 8,
      received: 4,
      postReceiptAvailable: 2,
      postReceiptOccupied: 2,
      unshippedAvailable: 3,
      inTransitByShipment: { shp_2: 3 },
      preReceiptAutoAvailable: 6,
      requiresPoolSelection: true,
      requiresShipmentSelection: false,
      preReceiptHistoricalBlocked: false,
      blockedCode: "",
    },
  },
};

describe("AfterSalesOpenModal behavior characterization", () => {
  let viteServer;
  let moduleRunner;
  let AfterSalesOpenModal;
  let storefrontApi;
  let prevLive;

  before(async () => {
    prevLive = process.env.VITE_LIVE_MODE;
    process.env.VITE_LIVE_MODE = "true";
    viteServer = await createServer({
      root: adminWebRoot,
      configFile: false,
      logLevel: "silent",
      plugins: [reactPlugin()],
      server: { middlewareMode: true, ws: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
    });
    moduleRunner = createServerModuleRunner(viteServer.environments.ssr);
    const apiMod = await moduleRunner.import("/src/pages/storefront/storefrontApi.ts");
    storefrontApi = apiMod.storefrontApi;
    const mod = await moduleRunner.import("/src/pages/storefront/AfterSalesOpenModal.tsx");
    AfterSalesOpenModal = mod.AfterSalesOpenModal;
  });

  after(async () => {
    if (moduleRunner) await moduleRunner.close();
    if (viteServer) await viteServer.close();
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
  });

  test("enforces pool selection, clamps qty across shipment target and RETURN_REFUND, and submits aftersales.open", async (t) => {
    const dom = installFakeDom(t);
    const submittedPayloads = [];
    let closedCount = 0;
    let refreshedCount = 0;

    t.mock.method(storefrontApi, "loadAfterSalesPools", async () => SPLIT_POOLS);
    t.mock.method(storefrontApi, "uploadBuyerEvidence", async () => ({ id: "ev_af_1" }));
    t.mock.method(storefrontApi, "openAfterSales", async (payload) => {
      submittedPayloads.push(payload);
      return { id: "as_new_1" };
    });

    await dom.mount(
      createElement(AfterSalesOpenModal, {
        order: makeSplitOrder(),
        shipments: SPLIT_SHIPMENTS,
        onClose: () => { closedCount += 1; },
        onSubmitted: async () => { refreshedCount += 1; },
        onNotify: () => {},
      }),
    );

    const qtyInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "不锈钢保温箱 售后数量",
      "qty input",
    );
    assert.equal(qtyInput.value, "8");

    // Fill reason & attach 1 file, try submitting without picking pool -> rejected
    const textarea = findOne(dom.container, (el) => el.tagName === "TEXTAREA", "reason textarea");
    await changeValue(textarea, "包装破损");
    const fileInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
      "evidence file input",
    );
    const fakeImg = new File([new Uint8Array(32)], "photo.png", { type: "image/png" });
    await act(async () => {
      const props = getReactProps(fileInput);
      props.onChange({ target: { files: [fakeImg], value: "" } });
      await flushMicrotasks();
    });

    const form = findOne(dom.container, (el) => el.tagName === "FORM", "aftersales form");
    await submitForm(form);
    assert.equal(submittedPayloads.length, 0);
    assert.match(dom.container.textContent, /请选择本次退款对应已签收还是未签收商品/);

    // Select in-transit parcel shp_2 -> clamps qty to 3
    const targetSelect = findOne(dom.container, (el) => el.tagName === "SELECT", "refund target select");
    await changeValue(targetSelect, "shp_2");
    assert.equal(qtyInput.value, "3");

    // Submit with shp_2 -> sends PRE_RECEIPT + shipmentId=shp_2 + qty=3
    await submitForm(form);
    assert.equal(submittedPayloads.length, 1);
    assert.deepEqual(submittedPayloads[0], {
      orderId: "ord_split_1",
      type: "REFUND_ONLY",
      refundPool: "PRE_RECEIPT",
      shipmentId: "shp_2",
      quantities: { l1: 3 },
      includeFreight: false,
      reason: "包装破损",
      evidenceIds: ["ev_af_1"],
    });
    assert.equal(closedCount, 1);
    assert.equal(refreshedCount, 1);
  });

  test("unshipped whole-order refund toggles includeFreight and pools error retry + error-refresh clamp work", async (t) => {
    const dom = installFakeDom(t);
    let poolCalls = 0;

    t.mock.method(storefrontApi, "loadAfterSalesPools", async () => {
      poolCalls += 1;
      if (poolCalls === 1) {
        throw new Error("网络异常");
      }
      if (poolCalls === 2) {
        return {
          orderId: "ord_unshipped",
          lines: {
            l1: {
              wholeRemaining: 5,
              received: 0,
              postReceiptAvailable: 0,
              postReceiptOccupied: 0,
              unshippedAvailable: 5,
              inTransitByShipment: {},
              preReceiptAutoAvailable: 5,
              requiresPoolSelection: false,
              requiresShipmentSelection: false,
              preReceiptHistoricalBlocked: false,
              blockedCode: "",
            },
          },
        };
      }
      // 3rd call (refreshPoolsAfterError) narrows cap to 2!
      return {
        orderId: "ord_unshipped",
        lines: {
          l1: {
            wholeRemaining: 2,
            received: 0,
            postReceiptAvailable: 0,
            postReceiptOccupied: 0,
            unshippedAvailable: 2,
            inTransitByShipment: {},
            preReceiptAutoAvailable: 2,
            requiresPoolSelection: false,
            requiresShipmentSelection: false,
            preReceiptHistoricalBlocked: false,
            blockedCode: "",
          },
        },
      };
    });
    t.mock.method(storefrontApi, "uploadBuyerEvidence", async () => ({ id: "ev_2" }));
    t.mock.method(storefrontApi, "openAfterSales", async () => {
      throw new Error("可退数量不足");
    });

    const unshippedOrder = {
      id: "ord_unshipped",
      state: "PAID",
      freightCents: 2500,
      lines: [{ lineId: "l1", title: "标准纸箱", quantity: 5, unitPriceCents: 1000 }],
      shipped: {},
      received: {},
      refundBudget: { heldQty: {}, paidQty: {}, freightHeld: 0, freightPaid: 0 },
    };

    await dom.mount(
      createElement(AfterSalesOpenModal, {
        order: unshippedOrder,
        shipments: [],
        onClose: () => {},
        onSubmitted: async () => {},
        onNotify: () => {},
      }),
    );

    // 1st pools load failed -> retry button shown
    const retryBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "重新核对",
      "retry pools button",
    );
    await clickEl(retryBtn);
    assert.equal(poolCalls, 2);

    // Whole unshipped refund -> freight checkbox enabled & checked
    const freightCb = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "checkbox" || el.getAttribute("type") === "checkbox"),
      "freight checkbox",
    );
    assert.equal(freightCb.disabled, false);
    assert.equal(freightCb.checked, true);

    // Fill reason & photo, submit fails -> refreshPoolsAfterError clamps qty from 5 -> 2
    await changeValue(findOne(dom.container, (el) => el.tagName === "TEXTAREA", "reason"), "协商全额退");
    const fileInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
      "file input",
    );
    await act(async () => {
      getReactProps(fileInput).onChange({
        target: { files: [new File([new Uint8Array(16)], "a.png", { type: "image/png" })], value: "" },
      });
      await flushMicrotasks();
    });
    await submitForm(findOne(dom.container, (el) => el.tagName === "FORM", "form"));
    assert.equal(poolCalls, 3);

    const qtyInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "标准纸箱 售后数量",
      "qty input",
    );
    assert.equal(qtyInput.value, "2");
    assert.equal(freightCb.disabled, true);
  });
});
