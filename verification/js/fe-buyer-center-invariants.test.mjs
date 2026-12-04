import assert from "node:assert/strict";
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

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeDom() {
  class FakeNode extends EventTarget {
    constructor(nodeType) {
      super();
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
      this.ownerDocument = null;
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
    get options() {
      return this.childNodes.filter((c) => c.tagName === "OPTION");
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
    focus() {}
    blur() {}
  }

  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  host.HTMLElement = FakeElement;
  host.Node = FakeNode;
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.navigator = {};
  host.location = { hash: "" };

  const doc = Object.assign(new FakeNode(9), {
    defaultView: host,
    createElement: (tag) => new FakeElement(tag, doc),
    createElementNS: (_ns, tag) => new FakeElement(tag, doc),
    createTextNode: (text) => new FakeTextNode(text, doc),
    createComment: () => new FakeTextNode("", doc),
    body: null,
    activeElement: null,
  });
  doc.ownerDocument = doc;
  doc.body = new FakeElement("body", doc);
  host.document = doc;

  const container = new FakeElement("div", doc);
  doc.body.appendChild(container);
  return { host, doc, container };
}

function walkElements(node, acc = []) {
  if (!node) return acc;
  if (node.nodeType === 1) acc.push(node);
  for (const child of node.childNodes ?? []) {
    walkElements(child, acc);
  }
  return acc;
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

function findButton(container, matcher) {
  const buttons = walkElements(container).filter((el) => el.tagName === "BUTTON");
  return buttons.find((btn) =>
    typeof matcher === "string"
      ? btn.textContent.includes(matcher)
      : matcher.test(btn.textContent),
  );
}

function findButtons(container, matcher) {
  const buttons = walkElements(container).filter((el) => el.tagName === "BUTTON");
  return buttons.filter((btn) =>
    typeof matcher === "string"
      ? btn.textContent.includes(matcher)
      : matcher.test(btn.textContent),
  );
}

function findInputByPlaceholder(container, placeholderPart) {
  return walkElements(container).find(
    (el) =>
      el.tagName === "INPUT" &&
      String(el.getAttribute("placeholder") ?? "").includes(placeholderPart),
  );
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

async function loadBuyerCenterModules() {
  const entry = "virtual:buyer-center-invariants-test";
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
            name: "buyer-center-invariants-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { BuyerCenterView } from "/@fs/${srcRoot}pages/storefront/BuyerCenterView.tsx";`,
                  `export { storefrontApi } from "/@fs/${srcRoot}pages/storefront/storefrontApi.ts";`,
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

const { BuyerCenterView, storefrontApi } = await loadBuyerCenterModules();

function setupMountedBuyerCenter(t, initialProps) {
  const { host, doc, container } = createFakeDom();
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const root = createRoot(container);
  let mounted = true;
  let currentProps = { ...initialProps };

  const render = async (nextProps) => {
    currentProps = { ...currentProps, ...nextProps };
    await act(async () => {
      root.render(createElement(BuyerCenterView, currentProps));
      await flushMicrotasks();
    });
  };

  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  };

  t.after(async () => {
    await unmount();
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
    else delete globalThis.window;
    if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
    else delete globalThis.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
  });

  return { container, render, unmount };
}

function stubStorefrontReads(t, fixtures = {}) {
  const defaults = {
    orders: [],
    shipments: [],
    payments: [],
    vouchers: [],
    quotes: [],
    appointments: [],
    afterSales: [],
    profiles: [],
    invoices: [],
    shops: {},
  };
  const data = { ...defaults, ...fixtures };
  t.mock.method(storefrontApi, "loadBuyerOrders", async () => data.orders);
  t.mock.method(storefrontApi, "loadBuyerShipments", async () => data.shipments);
  t.mock.method(storefrontApi, "loadBuyerPayments", async () => data.payments);
  t.mock.method(storefrontApi, "loadBuyerVouchers", async () => data.vouchers);
  t.mock.method(storefrontApi, "loadBuyerQuotes", async () => data.quotes);
  t.mock.method(storefrontApi, "loadBuyerAppointments", async () => data.appointments);
  t.mock.method(storefrontApi, "loadBuyerAfterSales", async () => data.afterSales);
  t.mock.method(storefrontApi, "loadInvoiceProfiles", async () => data.profiles);
  t.mock.method(storefrontApi, "loadBuyerInvoices", async () => data.invoices);
  t.mock.method(storefrontApi, "loadShop", async (id) => data.shops[id] ?? {
    merchantId: id,
    shopName: "测试商行",
    sellerType: "MERCHANT",
  });
  t.mock.method(storefrontApi, "ensureListingImages", async () => {});
  t.mock.method(storefrontApi, "loadPickupCode", async () => "");
}

function baseBuyerCenterProps(overrides = {}) {
  return {
    userId: "buyer_1",
    activeTab: "orders",
    onTabChange: () => {},
    onBackToMarket: () => {},
    onOpenShop: () => {},
    onOpenProductById: () => {},
    onPayOrder: () => {},
    onCheckoutWithQuote: () => {},
    onReorder: async () => {},
    onDataChanged: () => {},
    onNotify: () => {},
    ...overrides,
  };
}

const SAMPLE_ORDERS = [
  {
    id: "ord_unpaid_1",
    scene: "WHOLESALE",
    merchantId: "m_1",
    state: "PENDING_PAYMENT",
    paymentState: "UNPAID",
    totalCents: 12000,
    freightCents: 0,
    createdAt: "2026-12-04T02:00:00Z",
    delivery: { method: "SHIP", receiver: "张三", phone: "13800000001", address: "浙江杭州" },
    lines: [{ lineId: "l_1", listingId: "lst_1", stockId: "stk_1", title: "加厚纸箱", quantity: 10, goodsCents: 12000 }],
  },
  {
    id: "ord_shipped_1",
    scene: "WHOLESALE",
    merchantId: "m_1",
    state: "ACTIVE",
    paymentState: "PAID",
    totalCents: 24000,
    freightCents: 0,
    createdAt: "2026-12-04T03:00:00Z",
    delivery: { method: "SHIP", receiver: "张三", phone: "13800000001", address: "浙江杭州" },
    lines: [{ lineId: "l_2", listingId: "lst_2", stockId: "stk_2", title: "封箱胶带", quantity: 20, goodsCents: 24000 }],
  },
];

const SAMPLE_SHIPMENTS = [
  {
    id: "sh_A",
    orderId: "ord_shipped_1",
    method: "SHIP",
    state: "SHIPPED",
    carrier: "顺丰速运",
    trackingNo: "SF-A-001",
    quantities: { l_2: 10 },
    received: {},
  },
  {
    id: "sh_B",
    orderId: "ord_shipped_1",
    method: "SHIP",
    state: "SHIPPED",
    carrier: "德邦快递",
    trackingNo: "DP-B-002",
    quantities: { l_2: 10 },
    received: {},
  },
];

test("F-01: out-of-order openTrackingModal response from Shipment A never overwrites Shipment B or a closed/tab-switched modal", async (t) => {
  stubStorefrontReads(t, {
    orders: SAMPLE_ORDERS,
    shipments: SAMPLE_SHIPMENTS,
  });

  const deferredA = createDeferred();
  const deferredB = createDeferred();
  t.mock.method(storefrontApi, "loadTracking", (shipmentId) => {
    if (shipmentId === "sh_A") return deferredA.promise;
    if (shipmentId === "sh_B") return deferredB.promise;
    throw new Error(`Unexpected shipmentId: ${shipmentId}`);
  });

  const view = setupMountedBuyerCenter(t, baseBuyerCenterProps({ activeTab: "orders" }));
  await view.render({});

  const trackButtons = findButtons(view.container, "物流轨迹");
  assert.equal(trackButtons.length, 2, "expected 2 tracking buttons for sh_A and sh_B");

  // 1. Open Shipment A (stays in flight)
  await act(async () => {
    getReactProps(trackButtons[0]).onClick();
    await flushMicrotasks();
  });
  assert.match(view.container.textContent, /SF-A-001/);
  assert.match(view.container.textContent, /正在查询最新物流节点/);

  // 2. Close modal and open Shipment B, which resolves FIRST
  const closeBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "关闭物流窗口",
  );
  assert.ok(closeBtn, "expected tracking close button");
  await act(async () => {
    getReactProps(closeBtn).onClick();
    getReactProps(trackButtons[1]).onClick();
    deferredB.resolve({
      provider: "SIMULATOR",
      events: [{ time: "2026-12-04T04:00:00Z", description: "包裹B已由德邦派送中", location: "杭州" }],
    });
    await flushMicrotasks();
  });
  assert.match(view.container.textContent, /DP-B-002/);
  assert.match(view.container.textContent, /包裹B已由德邦派送中/);

  // 3. Stale Shipment A response arrives late — MUST be discarded!
  await act(async () => {
    deferredA.resolve({
      provider: "SIMULATOR",
      events: [{ time: "2026-12-04T03:00:00Z", description: "包裹A过期轨迹污染", location: "义乌" }],
    });
    await flushMicrotasks();
  });
  assert.match(view.container.textContent, /包裹B已由德邦派送中/);
  assert.doesNotMatch(
    view.container.textContent,
    /包裹A过期轨迹污染/,
    "stale Shipment A tracking response must not overwrite Shipment B",
  );

  // 4. Open Shipment A again (pending), switch tab away -> stale resolve must not leak when returning and opening B (still pending)
  const deferredA2 = createDeferred();
  const deferredB2 = createDeferred();
  let callIdx = 0;
  storefrontApi.loadTracking.mock.mockImplementation(() => {
    callIdx += 1;
    return callIdx === 1 ? deferredA2.promise : deferredB2.promise;
  });

  const closeBtn2 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "关闭物流窗口",
  );
  await act(async () => {
    getReactProps(closeBtn2).onClick();
    getReactProps(trackButtons[0]).onClick();
    await flushMicrotasks();
  });

  // Switch tab to invoices while A2 is still in flight, then resolve A2
  await view.render({ activeTab: "invoices" });
  await act(async () => {
    deferredA2.resolve({
      provider: "SIMULATOR",
      events: [{ time: "2026-12-04T03:30:00Z", description: "切Tab后迟到的旧轨迹", location: "金华" }],
    });
    await flushMicrotasks();
  });

  // Switch back to orders and open B2 (pending) — must show loading, never A2's stale events
  await view.render({ activeTab: "orders" });
  const trackButtonsAfter = findButtons(view.container, "物流轨迹");
  await act(async () => {
    getReactProps(trackButtonsAfter[1]).onClick();
    await flushMicrotasks();
  });
  assert.match(view.container.textContent, /正在查询最新物流节点/);
  assert.doesNotMatch(
    view.container.textContent,
    /切Tab后迟到的旧轨迹/,
    "tracking data resolved after tab switch must be discarded",
  );
});

test("F-01: switching tabs resets open inline after-sales return/dispute forms and invoice profile creator form", async (t) => {
  stubStorefrontReads(t, {
    afterSales: [
      {
        id: "as_ret_1",
        orderId: "ord_shipped_1",
        merchantId: "m_1",
        type: "RETURN_REFUND",
        state: "RETURN_REQUIRED",
        reason: "规格不符",
        allocation: { cents: { l_2: 12000 }, freightCents: 0 },
      },
      {
        id: "as_rej_2",
        orderId: "ord_shipped_1",
        merchantId: "m_1",
        type: "REFUND_ONLY",
        state: "REJECTED",
        reason: "破损",
        allocation: { cents: { l_2: 5000 }, freightCents: 0 },
      },
    ],
  });

  const view = setupMountedBuyerCenter(t, baseBuyerCenterProps({ activeTab: "aftersales" }));
  await view.render({});

  // Open both inline after-sales forms and type drafts
  const openRetBtn = findButton(view.container, "填写退货运单号");
  const openDisputeBtn = findButton(view.container, "申请平台客服介入");
  assert.ok(openRetBtn && openDisputeBtn);
  await act(async () => {
    getReactProps(openRetBtn).onClick();
    getReactProps(openDisputeBtn).onClick();
    await flushMicrotasks();
  });

  const trackingInput = findInputByPlaceholder(view.container, "请输入快递单号");
  const disputeInput = findInputByPlaceholder(view.container, "请说明需要平台客服核实的情况");
  assert.ok(trackingInput && disputeInput);
  await act(async () => {
    getReactProps(trackingInput).onChange({ target: { value: "SF999888777" } });
    getReactProps(disputeInput).onChange({ target: { value: "商家拒收请仲裁" } });
    await flushMicrotasks();
  });

  // Switch away to invoices, open profile creator and type draft
  await view.render({ activeTab: "invoices" });
  const toggleProfileBtn = findButton(view.container, "新增开票抬头");
  assert.ok(toggleProfileBtn);
  await act(async () => {
    getReactProps(toggleProfileBtn).onClick();
    await flushMicrotasks();
  });
  const titleInput = findInputByPlaceholder(view.container, "杭州某某商业管理有限公司");
  assert.ok(titleInput);
  await act(async () => {
    getReactProps(titleInput).onChange({ target: { value: "待清理临时抬头" } });
    await flushMicrotasks();
  });

  // Switch back to aftersales — both inline forms must be closed and cleared
  await view.render({ activeTab: "aftersales" });
  assert.equal(
    Boolean(findInputByPlaceholder(view.container, "请输入快递单号")),
    false,
    "return shipment inline form must close on tab switch",
  );
  assert.equal(
    Boolean(findInputByPlaceholder(view.container, "请说明需要平台客服核实的情况")),
    false,
    "dispute inline form must close on tab switch",
  );
  // Reopening return/dispute forms must show empty inputs, not prior dirty drafts
  await act(async () => {
    getReactProps(findButton(view.container, "填写退货运单号")).onClick();
    getReactProps(findButton(view.container, "申请平台客服介入")).onClick();
    await flushMicrotasks();
  });
  assert.equal(
    findInputByPlaceholder(view.container, "请输入快递单号").value,
    "",
    "return tracking draft must be cleared after tab switch",
  );
  assert.equal(
    findInputByPlaceholder(view.container, "请说明需要平台客服核实的情况").value,
    "",
    "dispute reason draft must be cleared after tab switch",
  );

  // Switch back to invoices — profile creator must be closed and cleared
  await view.render({ activeTab: "invoices" });
  assert.equal(
    Boolean(findInputByPlaceholder(view.container, "杭州某某商业管理有限公司")),
    false,
    "invoice profile creator must close on tab switch",
  );
  await act(async () => {
    getReactProps(findButton(view.container, "新增开票抬头")).onClick();
    await flushMicrotasks();
  });
  assert.equal(
    findInputByPlaceholder(view.container, "杭州某某商业管理有限公司").value,
    "",
    "invoice profile title draft must be cleared after tab switch",
  );
});

test("F-02: synchronous double-clicks on order cancel, receive, and reorder execute each command strictly once", async (t) => {
  stubStorefrontReads(t, {
    orders: SAMPLE_ORDERS,
    shipments: [SAMPLE_SHIPMENTS[0]],
  });

  const cancelDeferred = createDeferred();
  const receiveDeferred = createDeferred();
  const reorderDeferred = createDeferred();
  let cancelCalls = 0;
  let receiveCalls = 0;
  let reorderCalls = 0;

  t.mock.method(storefrontApi, "cancelOrder", () => {
    cancelCalls += 1;
    return cancelDeferred.promise;
  });
  t.mock.method(storefrontApi, "receiveShipment", () => {
    receiveCalls += 1;
    return receiveDeferred.promise;
  });

  const view = setupMountedBuyerCenter(
    t,
    baseBuyerCenterProps({
      activeTab: "orders",
      onReorder: () => {
        reorderCalls += 1;
        return reorderDeferred.promise;
      },
    }),
  );
  await view.render({});

  // 1. Reorder: two synchronous clicks before React re-renders disabled
  const reorderBtn = findButtons(view.container, "再次采购")[0];
  assert.ok(reorderBtn);
  await act(async () => {
    const onClick = getReactProps(reorderBtn).onClick;
    onClick();
    onClick();
    await flushMicrotasks();
  });
  assert.equal(reorderCalls, 1, "onReorder must guard against synchronous double-click");

  // 2. Cancel order via InlinePopconfirm: open popconfirm then double-invoke confirm
  const cancelTrigger = findButton(view.container, "取消订单");
  assert.ok(cancelTrigger);
  await act(async () => {
    getReactProps(cancelTrigger).onClick();
    await flushMicrotasks();
  });
  const confirmCancel = findButton(view.container, "确定");
  assert.ok(confirmCancel);
  await act(async () => {
    const onClick = getReactProps(confirmCancel).onClick;
    onClick();
    onClick();
    await flushMicrotasks();
  });
  assert.equal(cancelCalls, 1, "cancelOrder must guard against synchronous double-click");

  // 3. Confirm receive via InlinePopconfirm: open popconfirm then double-invoke confirm
  const receiveTrigger = findButton(view.container, "确认收货");
  assert.ok(receiveTrigger);
  await act(async () => {
    getReactProps(receiveTrigger).onClick();
    await flushMicrotasks();
  });
  const confirmReceive = findButton(view.container, "确定");
  assert.ok(confirmReceive);
  await act(async () => {
    const onClick = getReactProps(confirmReceive).onClick;
    onClick();
    onClick();
    await flushMicrotasks();
  });
  assert.equal(receiveCalls, 1, "receiveShipment must guard against synchronous double-click");

  // Settle all in-flight promises cleanly
  await act(async () => {
    reorderDeferred.resolve();
    cancelDeferred.resolve();
    receiveDeferred.resolve();
    await flushMicrotasks();
  });
});

test("F-02: quote accept/withdraw mutual exclusion and appointment cancel re-entry guard", async (t) => {
  stubStorefrontReads(t, {
    quotes: [
      {
        id: "q_1",
        lotId: "lot_1",
        merchantId: "m_1",
        state: "ISSUED",
        quantity: 1,
        goodsTotalCents: 500000,
        expiresAt: "2099-12-31T00:00:00Z",
        _lotTitle: "整批清仓货架",
      },
    ],
    appointments: [
      {
        id: "apt_1",
        lotId: "lot_1",
        merchantId: "m_1",
        state: "REQUESTED",
        requestedAt: "2099-12-20T02:00:00Z",
      },
    ],
  });

  const acceptDeferred = createDeferred();
  const aptDeferred = createDeferred();
  let acceptCalls = 0;
  let withdrawCalls = 0;
  let cancelAptCalls = 0;

  t.mock.method(storefrontApi, "acceptQuotation", () => {
    acceptCalls += 1;
    return acceptDeferred.promise;
  });
  t.mock.method(storefrontApi, "withdrawQuote", () => {
    withdrawCalls += 1;
    return Promise.resolve();
  });
  t.mock.method(storefrontApi, "cancelAppointment", () => {
    cancelAptCalls += 1;
    return aptDeferred.promise;
  });

  const view = setupMountedBuyerCenter(
    t,
    baseBuyerCenterProps({ activeTab: "quotes", initialInquirySubTab: "quotes" }),
  );
  await view.render({});

  // Double-click accept quote + try to trigger withdraw on the same quote concurrently
  const acceptBtn = findButton(view.container, "接受报价并下单");
  const withdrawTrigger = findButton(view.container, "撤回询价");
  assert.ok(acceptBtn && withdrawTrigger);
  await act(async () => {
    getReactProps(withdrawTrigger).onClick();
    await flushMicrotasks();
  });
  const confirmWithdraw = findButton(view.container, "确定");
  assert.ok(confirmWithdraw);
  await act(async () => {
    const acceptClick = getReactProps(acceptBtn).onClick;
    const withdrawClick = getReactProps(confirmWithdraw).onClick;
    acceptClick();
    acceptClick();
    withdrawClick();
    await flushMicrotasks();
  });
  assert.equal(acceptCalls, 1, "acceptQuotation must fire only once on double-click");
  assert.equal(withdrawCalls, 0, "withdrawQuote must be mutually excluded while acceptQuotation is in flight");

  await act(async () => {
    acceptDeferred.resolve();
    await flushMicrotasks();
  });

  // Switch to appointments sub-tab and double-click cancel appointment
  const aptTabBtn = findButton(view.container, "预约看货记录");
  assert.ok(aptTabBtn);
  await act(async () => {
    getReactProps(aptTabBtn).onClick();
    await flushMicrotasks();
  });
  const cancelAptBtn = findButton(view.container, "取消预约");
  assert.ok(cancelAptBtn);
  await act(async () => {
    const onClick = getReactProps(cancelAptBtn).onClick;
    onClick();
    onClick();
    await flushMicrotasks();
  });
  assert.equal(cancelAptCalls, 1, "cancelAppointment must fire only once on double-click");

  await act(async () => {
    aptDeferred.resolve();
    await flushMicrotasks();
  });
});

test("F-02: inline after-sales forms and invoice profile save/delete block synchronous double submits", async (t) => {
  stubStorefrontReads(t, {
    afterSales: [
      {
        id: "as_ret_1",
        orderId: "ord_shipped_1",
        merchantId: "m_1",
        type: "RETURN_REFUND",
        state: "RETURN_REQUIRED",
        reason: "规格不符",
        allocation: { cents: { l_2: 12000 }, freightCents: 0 },
      },
      {
        id: "as_rej_2",
        orderId: "ord_shipped_1",
        merchantId: "m_1",
        type: "REFUND_ONLY",
        state: "REJECTED",
        reason: "破损",
        allocation: { cents: { l_2: 5000 }, freightCents: 0 },
      },
    ],
    profiles: [
      {
        id: "prof_1",
        invoiceType: "NORMAL",
        buyerKind: "ENTERPRISE",
        title: "杭州已保存抬头",
        taxId: "91330100MA27000011",
      },
    ],
  });

  const returnDeferred = createDeferred();
  const disputeDeferred = createDeferred();
  const saveProfileDeferred = createDeferred();
  const delProfileDeferred = createDeferred();
  let returnCalls = 0;
  let disputeCalls = 0;
  let saveProfileCalls = 0;
  let delProfileCalls = 0;

  t.mock.method(storefrontApi, "returnAfterSales", () => {
    returnCalls += 1;
    return returnDeferred.promise;
  });
  t.mock.method(storefrontApi, "disputeAfterSales", () => {
    disputeCalls += 1;
    return disputeDeferred.promise;
  });
  t.mock.method(storefrontApi, "saveInvoiceProfile", () => {
    saveProfileCalls += 1;
    return saveProfileDeferred.promise;
  });
  t.mock.method(storefrontApi, "deleteInvoiceProfile", () => {
    delProfileCalls += 1;
    return delProfileDeferred.promise;
  });

  const view = setupMountedBuyerCenter(t, baseBuyerCenterProps({ activeTab: "aftersales" }));
  await view.render({});

  await act(async () => {
    getReactProps(findButton(view.container, "填写退货运单号")).onClick();
    getReactProps(findButton(view.container, "申请平台客服介入")).onClick();
    await flushMicrotasks();
  });

  const forms = walkElements(view.container).filter((el) => el.tagName === "FORM");
  assert.equal(forms.length, 2, "expected return and dispute inline forms");
  await act(async () => {
    const submitReturn = getReactProps(forms[0]).onSubmit;
    const submitDispute = getReactProps(forms[1]).onSubmit;
    submitReturn({ preventDefault() {} });
    submitReturn({ preventDefault() {} });
    submitDispute({ preventDefault() {} });
    submitDispute({ preventDefault() {} });
    await flushMicrotasks();
  });
  assert.equal(returnCalls, 1, "returnAfterSales must fire only once on double-submit");
  assert.equal(disputeCalls, 1, "disputeAfterSales must fire only once on double-submit");

  // Invoices tab: double-submit profile save and double-confirm profile delete
  await view.render({ activeTab: "invoices" });
  await act(async () => {
    getReactProps(findButton(view.container, "新增开票抬头")).onClick();
    await flushMicrotasks();
  });
  const profileForm = walkElements(view.container).find((el) => el.tagName === "FORM");
  assert.ok(profileForm);
  await act(async () => {
    const onSubmit = getReactProps(profileForm).onSubmit;
    onSubmit({ preventDefault() {} });
    onSubmit({ preventDefault() {} });
    await flushMicrotasks();
  });
  assert.equal(saveProfileCalls, 1, "saveInvoiceProfile must fire only once on double-submit");

  const delTrigger = findButton(view.container, "删除");
  assert.ok(delTrigger);
  await act(async () => {
    getReactProps(delTrigger).onClick();
    await flushMicrotasks();
  });
  const confirmDel = findButton(view.container, "确定");
  assert.ok(confirmDel);
  await act(async () => {
    const onClick = getReactProps(confirmDel).onClick;
    onClick();
    onClick();
    await flushMicrotasks();
  });
  assert.equal(delProfileCalls, 1, "deleteInvoiceProfile must fire only once on double-confirm");

  await act(async () => {
    returnDeferred.resolve();
    disputeDeferred.resolve();
    saveProfileDeferred.resolve();
    delProfileDeferred.resolve();
    await flushMicrotasks();
  });
});

test("F-01 & F-02 edge guards: late tracking error never overrides new modal, withdrawAfterSales deduplicates, and user switch cancels stale quote checkout", async (t) => {
  stubStorefrontReads(t, {
    orders: SAMPLE_ORDERS,
    shipments: SAMPLE_SHIPMENTS,
    quotes: [
      {
        id: "q_cross_1",
        lotId: "lot_1",
        merchantId: "m_1",
        state: "ISSUED",
        quantity: 1,
        goodsTotalCents: 300000,
        expiresAt: "2099-12-31T00:00:00Z",
        _lotTitle: "跨会话测试货架",
      },
    ],
    afterSales: [
      {
        id: "as_wd_1",
        orderId: "ord_shipped_1",
        merchantId: "m_1",
        type: "REFUND_ONLY",
        state: "APPLIED",
        reason: "协商撤回",
        allocation: { cents: { l_2: 5000 }, freightCents: 0 },
      },
    ],
  });

  const errDeferredA = createDeferred();
  const pendingB = createDeferred();
  t.mock.method(storefrontApi, "loadTracking", (id) =>
    id === "sh_A" ? errDeferredA.promise : pendingB.promise,
  );

  let withdrawAfCalls = 0;
  const withdrawAfDeferred = createDeferred();
  t.mock.method(storefrontApi, "withdrawAfterSales", () => {
    withdrawAfCalls += 1;
    return withdrawAfDeferred.promise;
  });

  let acceptCalls = 0;
  const acceptDeferred = createDeferred();
  t.mock.method(storefrontApi, "acceptQuotation", () => {
    acceptCalls += 1;
    return acceptDeferred.promise;
  });

  let checkoutTriggered = 0;
  const view = setupMountedBuyerCenter(
    t,
    baseBuyerCenterProps({
      userId: "buyer_A",
      activeTab: "orders",
      onCheckoutWithQuote: () => {
        checkoutTriggered += 1;
      },
    }),
  );
  await view.render({});

  // 1. Shipment A tracking request fails late AFTER switching to Shipment B -> B stays loading, A's error never shown
  const trackBtns = findButtons(view.container, "物流轨迹");
  await act(async () => {
    getReactProps(trackBtns[0]).onClick();
    await flushMicrotasks();
  });
  const closeBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "关闭物流窗口",
  );
  await act(async () => {
    getReactProps(closeBtn).onClick();
    getReactProps(trackBtns[1]).onClick();
    errDeferredA.reject(new Error("STALE_TRACKING_NETWORK_FAILURE"));
    await flushMicrotasks();
  });
  assert.match(view.container.textContent, /正在查询最新物流节点/);
  assert.doesNotMatch(view.container.textContent, /STALE_TRACKING_NETWORK_FAILURE/);

  // 2. withdrawAfterSales double-confirm fires strictly once
  await view.render({ activeTab: "aftersales" });
  await act(async () => {
    getReactProps(findButton(view.container, "撤回申请")).onClick();
    await flushMicrotasks();
  });
  const confirmWithdrawAf = findButton(view.container, "确定");
  await act(async () => {
    const onClick = getReactProps(confirmWithdrawAf).onClick;
    onClick();
    onClick();
    await flushMicrotasks();
  });
  assert.equal(withdrawAfCalls, 1, "withdrawAfterSales must fire only once on double-confirm");

  // 3. Cross-user switch while acceptQuotation is in flight must suppress stale onCheckoutWithQuote and unlock buyer_B
  await view.render({ activeTab: "quotes" });
  await act(async () => {
    getReactProps(findButton(view.container, "接受报价并下单")).onClick();
    await flushMicrotasks();
  });
  assert.equal(acceptCalls, 1);

  await view.render({ userId: "buyer_B", activeTab: "quotes" });
  await act(async () => {
    acceptDeferred.resolve();
    withdrawAfDeferred.resolve();
    await flushMicrotasks();
  });
  assert.equal(
    checkoutTriggered,
    0,
    "stale acceptQuotation completion from buyer_A must not trigger checkout after switching to buyer_B",
  );
});
