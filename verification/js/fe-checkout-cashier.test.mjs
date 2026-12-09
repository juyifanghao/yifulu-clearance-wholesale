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
const reactPlugin = (await import(pathToFileURL(admin.resolve("@vitejs/plugin-react")))).default;
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

async function flushMicrotasks(rounds = 8) {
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
    this.width = 0;
    this.height = 0;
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
  getContext() { return null; }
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

function makeOrder(overrides = {}) {
  return {
    id: "ORD-CASHIER-01",
    merchantId: "M-SELF",
    sellerType: "SELF_OPERATED",
    paymentState: "UNPAID",
    fulfillmentState: "PENDING",
    state: "PENDING_PAYMENT",
    totalCents: 25800,
    goodsCents: 25800,
    freightCents: 0,
    createdAt: "2026-12-04T02:00:00Z",
    lines: [
      {
        lineId: "L-1",
        listingId: "ITEM-1",
        title: "仓库货架套装",
        quantity: 2,
        unitPriceCents: 12900,
        goodsCents: 25800,
      },
    ],
    delivery: {
      method: "PICKUP",
      pickupPointName: "杭州滨江自营仓自提点",
      address: "滨江区江南大道 588 号",
      receiver: "王采购",
      phone: "13957106688",
    },
    ...overrides,
  };
}

describe("CheckoutModal cashier & done step behavioral lock (W2C-07a)", () => {
  let viteServer;
  let moduleRunner;
  let shared;

  before(async () => {
    viteServer = await createServer({
      root: fileURLToPath(new URL("../../clients/admin-web", import.meta.url)),
      configFile: false,
      cacheDir: path.join(os.tmpdir(), `vite-checkout-cashier-test-${process.pid}`),
      logLevel: "silent",
      plugins: [reactPlugin()],
      server: { middlewareMode: true, ws: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
    });
    moduleRunner = createServerModuleRunner(viteServer.environments.ssr);
    const checkoutMod = await moduleRunner.import("/src/pages/storefront/CheckoutModal.tsx");
    const apiMod = await moduleRunner.import("/src/pages/storefront/storefrontApi.ts");
    shared = {
      CheckoutModal: checkoutMod.CheckoutModal,
      storefrontApi: apiMod.storefrontApi,
    };
  });

  after(async () => {
    if (moduleRunner) await moduleRunner.close();
    if (viteServer) await viteServer.close();
  });

  test("simulated WeChat payment marks paid, notifies, and renders PICKUP done view with pickup store details", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const order = makeOrder();
    const paidOrderIds = [];
    const notifications = [];
    const viewedOrderIds = [];
    let simPayArgs = null;

    patchObject(t, storefrontApi, {
      health: async () => ({
        liveMode: false,
        wechatPayments: false,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        bankTransfer: true,
      }),
      loadBuyerPayments: async () => [],
      loadShop: async () => ({
        id: "M-SELF",
        sellerType: "SELF_OPERATED",
        shopName: "易富路自营店",
        legalName: "浙江易富路供应链有限公司",
        pickupPoints: [],
      }),
      payBySimulatedWechat: async (orderId, existing) => {
        simPayArgs = { orderId, existing };
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: order,
          onClose: () => {},
          onOrderPaid: (id) => paidOrderIds.push(id),
          onViewOrderInCenter: (id) => viewedOrderIds.push(id),
          onNotify: (msg, tone) => notifications.push({ msg, tone }),
        }),
      );
      await flushMicrotasks();
    });

    const payBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("演示免扣款"),
    )[0];
    assert.ok(payBtn, "simulated WeChat payment button with 演示免扣款 must render");
    assert.ok(container.textContent.includes("不产生真实扣款"), "demo non-charging badge must render");

    await act(async () => {
      getReactProps(payBtn).onClick();
      await flushMicrotasks();
    });

    assert.deepEqual(simPayArgs, { orderId: order.id, existing: null });
    assert.deepEqual(paidOrderIds, [order.id]);
    assert.equal(notifications[0]?.tone, "success");
    assert.ok(container.textContent.includes("支付成功，订单已进入备货流程"));
    assert.ok(container.textContent.includes("杭州滨江自营仓自提点"));

    const viewBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("查看订单与自提码"),
    )[0];
    assert.ok(viewBtn, "pickup done view must show 查看订单与自提码");
    await act(async () => {
      getReactProps(viewBtn).onClick();
    });
    assert.deepEqual(viewedOrderIds, [order.id]);
  });

  test("self-operated bank transfer validates missing file and supports 1-click sandbox voucher submission", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const order = makeOrder({
      id: "ORD-BANK-01",
      delivery: { method: "SHIP", receiver: "张三", phone: "13800000000", address: "杭州市" },
    });
    const paidOrderIds = [];
    const viewedOrderIds = [];
    let voucherSubmitPayload = null;

    patchObject(t, storefrontApi, {
      health: async () => ({
        liveMode: false,
        wechatPayments: false,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        bankTransfer: true,
      }),
      loadBuyerPayments: async () => [],
      loadShop: async () => ({
        id: "M-SELF",
        sellerType: "SELF_OPERATED",
        shopName: "易富路自营店",
        legalName: "浙江易富路供应链有限公司",
        pickupPoints: [],
      }),
      submitBankVoucher: async (orderId, file, note, existing) => {
        voucherSubmitPayload = { orderId, fileName: file.name, fileType: file.type, note, existing };
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: order,
          onClose: () => {},
          onOrderPaid: (id) => paidOrderIds.push(id),
          onViewOrderInCenter: (id) => viewedOrderIds.push(id),
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    // Expand bank voucher form
    const toggleBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("上传电子回单"),
    )[0];
    assert.ok(toggleBtn, "bank voucher toggle must render for SELF_OPERATED order");
    await act(async () => {
      getReactProps(toggleBtn).onClick();
      await flushMicrotasks();
    });

    assert.ok(container.textContent.includes("浙江易富路自营供应链有限公司（演示沙箱户）"));

    // Submitting empty form shows validation error without calling API
    const form = findAll(container, (el) => el.className.includes("sf-voucher-form"))[0];
    await act(async () => {
      getReactProps(form).onSubmit({ preventDefault() {} });
      await flushMicrotasks();
    });
    assert.ok(container.textContent.includes("请上传银行电子回单图片"));
    assert.equal(voucherSubmitPayload, null);

    // Clicking sandbox 1-click button generates PNG file and submits
    const sandboxBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("一键生成模拟回单并提交核验"),
    )[0];
    assert.ok(sandboxBtn, "sandbox bank voucher button must render in demo mode");
    await act(async () => {
      getReactProps(sandboxBtn).onClick();
      await flushMicrotasks();
    });

    assert.equal(voucherSubmitPayload?.orderId, order.id);
    assert.equal(voucherSubmitPayload?.fileType, "image/png");
    assert.ok(voucherSubmitPayload?.note.includes("[模拟沙箱]"));
    assert.deepEqual(paidOrderIds, [order.id]);
    assert.deepEqual(viewedOrderIds, [order.id]);
  });

  test("existing BANK payment auto-expands voucher form and pay-later button navigates to order center", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const order = makeOrder({ id: "ORD-BANK-EXISTING" });
    const viewedOrderIds = [];

    patchObject(t, storefrontApi, {
      health: async () => ({
        liveMode: false,
        wechatPayments: false,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        bankTransfer: true,
      }),
      loadBuyerPayments: async () => [
        { id: "PAY-BANK-99", orderId: order.id, channel: "BANK", status: "PENDING" },
      ],
      loadShop: async () => ({
        id: "M-SELF",
        sellerType: "SELF_OPERATED",
        shopName: "易富路自营店",
        legalName: "浙江易富路供应链有限公司",
        pickupPoints: [],
      }),
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: order,
          onClose: () => {},
          onViewOrderInCenter: (id) => viewedOrderIds.push(id),
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    const forms = findAll(container, (el) => el.className.includes("sf-voucher-form"));
    assert.equal(forms.length, 1, "existing BANK payment must auto-expand voucher form");
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-wechat-pay-card")).length,
      0,
      "existing BANK payment must never render WeChat Pay card",
    );

    const laterBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("稍后付款，前往我的订单"),
    )[0];
    assert.ok(laterBtn);
    await act(async () => {
      getReactProps(laterBtn).onClick();
    });
    assert.deepEqual(viewedOrderIds, [order.id]);
  });

  test("T18-UX-02: rejected-voucher re-upload on BANK-locked order suppresses WeChat Pay (during async lookup and after) and submits re-uploaded receipt cleanly", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const order = makeOrder({ id: "ORD-BANK-REUPLOAD-230" });
    const existingBankPayment = {
      id: "pay_ORD-BANK-REUPLOAD-230",
      orderId: order.id,
      merchantId: "M-SELF",
      channel: "BANK",
      amountCents: order.totalCents,
      state: "PENDING",
    };
    let resolvePayments;
    const paymentsPromise = new Promise((resolve) => {
      resolvePayments = resolve;
    });
    const paidOrderIds = [];
    const viewedOrderIds = [];
    const notifications = [];
    let voucherSubmitPayload = null;
    let createPaymentCalls = 0;

    patchObject(t, storefrontApi, {
      health: async () => ({
        liveMode: false,
        wechatPayments: true,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        bankTransfer: true,
      }),
      loadBuyerPayments: () => paymentsPromise,
      loadShop: async () => ({
        id: "M-SELF",
        sellerType: "SELF_OPERATED",
        shopName: "易富路自营店",
        legalName: "浙江易富路供应链有限公司",
        pickupPoints: [],
      }),
      createPayment: async () => {
        createPaymentCalls += 1;
        throw new Error("PAYMENT_CHANNEL_ALREADY_SELECTED");
      },
      submitBankVoucher: async (orderId, file, note, existing) => {
        voucherSubmitPayload = {
          orderId,
          fileName: file.name,
          fileType: file.type,
          note,
          existing,
        };
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: order,
          onClose: () => {},
          onOrderPaid: (id) => paidOrderIds.push(id),
          onViewOrderInCenter: (id) => viewedOrderIds.push(id),
          onNotify: (msg, tone) => notifications.push({ msg, tone }),
        }),
      );
      await flushMicrotasks();
    });

    // 1. Async initialization race guard: before loadBuyerPayments settles, neither illegal WeChat button nor bank card flashes
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-wechat-pay-card")).length,
      0,
      "WeChat Pay card must not flash while existing payment channel lookup is pending",
    );
    assert.equal(
      findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("微信支付")).length,
      0,
      "WeChat Pay button must not flash while existing payment channel lookup is pending",
    );
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-bank-voucher-card")).length,
      0,
      "Bank voucher card must wait until existing payment channel lookup settles",
    );

    // 2. Resolve existing BANK payment (rejected-voucher re-upload keeps PaymentOrder in BANK + PENDING)
    await act(async () => {
      resolvePayments([existingBankPayment]);
      await flushMicrotasks();
    });

    assert.equal(
      findAll(container, (el) => el.className.includes("sf-wechat-pay-card")).length,
      0,
      "WeChat Pay card must NOT render once order is locked to BANK",
    );
    assert.equal(
      findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("微信支付")).length,
      0,
      "clickable WeChat Pay button must NOT render on BANK-locked order",
    );
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-voucher-form")).length,
      1,
      "bank voucher upload form must auto-expand for rejected-voucher re-upload",
    );

    // 3. Re-upload new bank receipt file and submit cleanly using existingBankPayment
    const fileInput = findAll(
      container,
      (el) => el.tagName === "INPUT" && (el.type || el.getAttribute("type")) === "file",
    )[0];
    assert.ok(fileInput, "bank receipt file input must render");
    const newReceipt = new File([new Uint8Array([137, 80, 78, 71])], "reupload-slip.png", {
      type: "image/png",
    });
    await act(async () => {
      getReactProps(fileInput).onChange({ target: { files: [newReceipt] } });
      await flushMicrotasks();
    });

    const noteInput = findAll(
      container,
      (el) =>
        el.tagName === "INPUT" &&
        (el.placeholder || el.getAttribute("placeholder") || "").includes("对公汇款"),
    )[0];
    await act(async () => {
      getReactProps(noteInput).onChange({ target: { value: "驳回后重新上传清晰水单" } });
      await flushMicrotasks();
    });

    const form = findAll(container, (el) => el.className.includes("sf-voucher-form"))[0];
    await act(async () => {
      getReactProps(form).onSubmit({ preventDefault() {} });
      await flushMicrotasks();
    });

    assert.equal(createPaymentCalls, 0, "re-uploading bank voucher must reuse existing BANK payment");
    assert.deepEqual(voucherSubmitPayload, {
      orderId: order.id,
      fileName: "reupload-slip.png",
      fileType: "image/png",
      note: "驳回后重新上传清晰水单",
      existing: existingBankPayment,
    });
    assert.deepEqual(paidOrderIds, [order.id]);
    assert.deepEqual(viewedOrderIds, [order.id]);
    assert.equal(notifications[0]?.tone, "success");
  });

  test("T18-UX-02: BANK-locked order under live WeChat health config hides live WeChat sync card and auto-expands bank voucher form", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const order = makeOrder({ id: "ORD-BANK-LIVE-230" });

    patchObject(t, storefrontApi, {
      health: async () => ({
        liveMode: true,
        wechatPayments: true,
        wechatPaySimulator: false,
        wechatPayMode: "LIVE",
        bankTransfer: true,
      }),
      loadBuyerPayments: async () => [
        {
          id: "pay_ORD-BANK-LIVE-230",
          orderId: order.id,
          merchantId: "M-SELF",
          channel: "BANK",
          amountCents: order.totalCents,
          state: "PENDING",
        },
      ],
      loadShop: async () => ({
        id: "M-SELF",
        sellerType: "SELF_OPERATED",
        shopName: "易富路自营店",
        legalName: "浙江易富路供应链有限公司",
        pickupPoints: [],
      }),
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: order,
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    assert.equal(
      findAll(container, (el) => el.className.includes("sf-wechat-pay-card")).length,
      0,
      "live WeChat card must NOT render when order is already locked to BANK",
    );
    assert.equal(
      findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("我已完成微信支付")).length,
      0,
      "live WeChat sync button must NOT render when order is already locked to BANK",
    );
    assert.ok(
      !container.textContent.includes("暂未开启在线收款通道"),
      "channel disabled notice must not appear while bank transfer is active",
    );
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-voucher-form")).length,
      1,
      "bank voucher form must auto-expand in live mode for BANK-locked order",
    );
  });

  test("T18-UX-02 symmetric invariant: SELF_OPERATED order locked to WECHAT hides bank voucher card while keeping WeChat action available", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const simOrder = makeOrder({ id: "ORD-WX-SIM-230", sellerType: "SELF_OPERATED" });
    const liveOrder = makeOrder({ id: "ORD-WX-LIVE-230", sellerType: "SELF_OPERATED" });
    const existingSimWechat = {
      id: "pay_ORD-WX-SIM-230",
      orderId: simOrder.id,
      merchantId: "M-SELF",
      channel: "WECHAT",
      amountCents: simOrder.totalCents,
      state: "PENDING",
    };
    const existingLiveWechat = {
      id: "pay_ORD-WX-LIVE-230",
      orderId: liveOrder.id,
      merchantId: "M-SELF",
      channel: "WECHAT",
      amountCents: liveOrder.totalCents,
      state: "PENDING",
    };
    let currentHealth = {
      liveMode: false,
      wechatPayments: false,
      wechatPaySimulator: true,
      wechatPayMode: "SIMULATOR",
      bankTransfer: true,
    };
    let simPayArgs = null;

    patchObject(t, storefrontApi, {
      health: async () => currentHealth,
      loadBuyerPayments: async () => [existingSimWechat, existingLiveWechat],
      loadShop: async () => ({
        id: "M-SELF",
        sellerType: "SELF_OPERATED",
        shopName: "易富路自营店",
        legalName: "浙江易富路供应链有限公司",
        pickupPoints: [],
      }),
      payBySimulatedWechat: async (orderId, existing) => {
        simPayArgs = { orderId, existing };
      },
    });

    // Subcase A: Simulator WeChat mode on SELF_OPERATED order locked to WECHAT
    const simRoot = createTrackedRoot();
    await act(async () => {
      simRoot.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: simOrder,
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    assert.equal(
      findAll(container, (el) => el.className.includes("sf-bank-voucher-card")).length,
      0,
      "SELF_OPERATED order already locked to WECHAT must NOT render bank voucher card in simulator mode",
    );
    const simPayBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("演示免扣款"),
    )[0];
    assert.ok(simPayBtn, "simulated WeChat button must remain available for WECHAT-locked order");
    await act(async () => {
      getReactProps(simPayBtn).onClick();
      await flushMicrotasks();
    });
    assert.deepEqual(simPayArgs, { orderId: simOrder.id, existing: existingSimWechat });
    await act(async () => {
      simRoot.unmount();
    });

    // Subcase B: Live WeChat mode on SELF_OPERATED order locked to WECHAT
    currentHealth = {
      liveMode: true,
      wechatPayments: true,
      wechatPaySimulator: false,
      wechatPayMode: "LIVE",
      bankTransfer: true,
    };
    const liveRoot = createTrackedRoot();
    await act(async () => {
      liveRoot.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: liveOrder,
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    assert.equal(
      findAll(container, (el) => el.className.includes("sf-bank-voucher-card")).length,
      0,
      "SELF_OPERATED order already locked to WECHAT must NOT render bank voucher card in live mode",
    );
    const liveSyncBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("我已完成微信支付 · 同步状态"),
    )[0];
    assert.ok(liveSyncBtn, "live WeChat sync button must remain available for WECHAT-locked order");
  });

  test("Issue #409 & #413: payer note enforces maxLength=500 pre-validation before API call and new-order BANK creation locks out WeChat button", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const { CheckoutPaymentStep } = await moduleRunner.import(
      "/src/pages/storefront/checkout/CheckoutPaymentStep.tsx",
    );
    const newOrder = makeOrder({
      id: "ORD-NEW-409",
      sellerType: "SELF_OPERATED",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    let submitCalls = 0;

    patchObject(t, storefrontApi, {
      submitBankVoucher: async (orderId, _file, _note, _existing, onPaymentCreated) => {
        submitCalls += 1;
        onPaymentCreated?.({
          id: "pay_ORD-NEW-409",
          orderId,
          merchantId: "M-SELF",
          channel: "BANK",
          amountCents: newOrder.totalCents,
          state: "PENDING",
        });
        const err = new Error("凭证上传失败");
        err.code = "INVALID_FILE_ENCODING";
        throw err;
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutPaymentStep, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: null,
          placedOrder: newOrder,
          health: {
            liveMode: false,
            wechatPaySimulator: true,
            wechatPayMode: "SIMULATOR",
            bankTransfer: true,
          },
          shop: null,
          fallbackSellerType: "SELF_OPERATED",
          onShopLoaded: () => {},
          onOrderUpdated: () => {},
          onPaymentCompleted: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    // Both WeChat and Bank are initially visible for a new self-operated order
    assert.equal(findAll(container, (el) => el.className.includes("sf-wechat-pay-card")).length, 1);

    // Expand bank voucher form
    const toggleBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("上传电子回单"),
    )[0];
    assert.ok(toggleBtn);
    await act(async () => {
      getReactProps(toggleBtn).onClick();
      await flushMicrotasks();
    });

    const noteInput = findAll(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("placeholder")?.includes("对公汇款"),
    )[0];
    assert.ok(noteInput, "payer note input must render");
    assert.equal(noteInput.getAttribute("maxlength"), "500", "payer note input must enforce maxLength=500");

    // Simulate >500-char payer note + valid file -> must fail client-side BEFORE calling submitBankVoucher
    const fileInput = findAll(
      container,
      (el) => el.tagName === "INPUT" && (el.type || el.getAttribute("type")) === "file",
    )[0];
    assert.ok(fileInput, "bank receipt file input must render");
    const fakeFile = new File([new Uint8Array([137, 80, 78, 71])], "receipt.png", { type: "image/png" });
    await act(async () => {
      getReactProps(fileInput).onChange({ target: { files: [fakeFile], value: "receipt.png" } });
      getReactProps(noteInput).onChange({ target: { value: "备".repeat(501) } });
      await flushMicrotasks();
    });
    const form = findAll(container, (el) => el.tagName === "FORM")[0];
    await act(async () => {
      getReactProps(form).onSubmit({ preventDefault() {} });
      await flushMicrotasks();
    });
    assert.equal(submitCalls, 0, "overlong payer note (>500) must be blocked before calling submitBankVoucher");
    assert.match(container.textContent, /付款户名与转账备注不能超过 500 个字符/);

    // Shorten note to <=500 chars and submit: BANK payment is created, upload fails -> WeChat card must disappear immediately!
    await act(async () => {
      getReactProps(noteInput).onChange({ target: { value: "合法备注" } });
      await flushMicrotasks();
    });
    await act(async () => {
      getReactProps(form).onSubmit({ preventDefault() {} });
      await flushMicrotasks();
    });
    assert.equal(submitCalls, 1);
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-wechat-pay-card")).length,
      0,
      "after BANK payment creation on a new order, conflicting WeChat Pay button must immediately hide",
    );
    assert.ok(CheckoutModal);
  });

  test("Issue #410 & #412: expired order disables all payment/voucher buttons with inline notice, and busy payment blocks modal close", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CheckoutModal, storefrontApi } = shared;
    const expiredOrder = makeOrder({
      id: "ORD-EXP-410",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    let payCalls = 0;

    patchObject(t, storefrontApi, {
      health: async () => ({
        liveMode: false,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        bankTransfer: true,
      }),
      loadBuyerPayments: async () => [],
      loadShop: async () => ({ id: "M-SELF", sellerType: "SELF_OPERATED", pickupPoints: [] }),
      payBySimulatedWechat: async () => { payCalls += 1; },
      submitBankVoucher: async () => { payCalls += 1; },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: expiredOrder,
          onClose: () => {},
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    const expiredNotice = findAll(
      container,
      (el) => el.getAttribute("data-testid") === "cashier-order-expired-notice",
    )[0];
    assert.ok(expiredNotice, "expired order must display inline expiry notice");
    assert.match(expiredNotice.textContent, /该订单支付时效已截止，库存锁定已失效，请返回重新下单/);

    const wechatBtn = findAll(container, (el) => el.className.includes("sf-btn-wechat-pay"))[0];
    assert.equal(wechatBtn?.disabled, true, "WeChat pay button must be disabled when order is expired");

    const toggleBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("上传电子回单"),
    )[0];
    await act(async () => {
      getReactProps(toggleBtn).onClick();
      await flushMicrotasks();
    });
    const sandboxBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("一键生成模拟回单"),
    )[0];
    const submitVoucherBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "提交回单",
    )[0];
    assert.equal(sandboxBtn?.disabled, true, "sandbox bank voucher button must be disabled when expired");
    assert.equal(submitVoucherBtn?.disabled, true, "bank voucher submit button must be disabled when expired");
    assert.equal(payCalls, 0);

    await act(async () => { root.unmount(); });

    // Issue #412 on payment step: in-flight payment blocks backdrop click and disables × button
    let resolveSimPay;
    const simPayPromise = new Promise((resolve) => { resolveSimPay = resolve; });
    let closeCalls = 0;
    const activeOrder = makeOrder({
      id: "ORD-ACT-412",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    patchObject(t, storefrontApi, {
      payBySimulatedWechat: () => simPayPromise,
    });

    const root2 = createTrackedRoot();
    await act(async () => {
      root2.render(
        createElement(CheckoutModal, {
          user: { id: "U-1", login: "buyer1", displayName: "buyer1", roles: ["BUYER"], merchants: [] },
          initialOrder: activeOrder,
          onClose: () => { closeCalls += 1; },
          onViewOrderInCenter: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    const activeWechatBtn = findAll(container, (el) => el.className.includes("sf-btn-wechat-pay"))[0];
    await act(async () => {
      getReactProps(activeWechatBtn).onClick();
      await flushMicrotasks(4);
    });
    const closeBtn = findAll(container, (el) => el.className.includes("sf-modal-close"))[0];
    const backdrop = findAll(container, (el) => el.className.includes("sf-modal-backdrop"))[0];
    assert.equal(closeBtn?.disabled, true, "close button must be disabled while payment is in flight");
    await act(async () => {
      getReactProps(backdrop).onClick();
      await flushMicrotasks(4);
    });
    assert.equal(closeCalls, 0, "backdrop click must NOT close checkout modal while payment is in flight");

    await act(async () => {
      resolveSimPay();
      await flushMicrotasks(10);
    });
  });
});
