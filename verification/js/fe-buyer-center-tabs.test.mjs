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
  for (const child of node.childNodes ?? []) walkElements(child, acc);
  return acc;
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

async function loadModules() {
  const entry = "virtual:buyer-center-tabs-test";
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
            name: "buyer-center-tabs-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { BuyerCenterView } from "/@fs/${srcRoot}pages/storefront/BuyerCenterView.tsx";`,
                  `export { storefrontApi } from "/@fs/${srcRoot}pages/storefront/storefrontApi.ts";`,
                  `export { resolveBuyerOrderStatus, summarizeBuyerOrderStats } from "/@fs/${srcRoot}domain/buyerOrderView.ts";`,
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

const { BuyerCenterView, storefrontApi, resolveBuyerOrderStatus, summarizeBuyerOrderStats } = await loadModules();

function mountBuyerCenter(t, props) {
  const { host, doc, container } = createFakeDom();
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const root = createRoot(container);
  let mounted = true;
  let cur = { ...props };

  const render = async (patch = {}) => {
    cur = { ...cur, ...patch };
    await act(async () => {
      root.render(createElement(BuyerCenterView, cur));
      await flushMicrotasks();
    });
  };

  t.after(async () => {
    if (mounted) {
      mounted = false;
      await act(async () => {
        root.unmount();
        await flushMicrotasks();
      });
    }
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
    else delete globalThis.window;
    if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
    else delete globalThis.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
  });

  return { container, render };
}

function stubFullFixtures(t) {
  t.mock.method(storefrontApi, "loadBuyerOrders", async () => [
    {
      id: "ord_self_paid",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 35400,
      freightCents: 0,
      createdAt: "2026-12-04T02:00:00Z",
      delivery: { method: "PICKUP", receiver: "王采购", phone: "13800001234", pickupPointName: "义乌总仓自提点", address: "稠州北路 88 号" },
      lines: [{ lineId: "l_1", listingId: "lst_1", stockId: "stk_1", title: "自营加厚胶带", quantity: 10, goodsCents: 35400 }],
      refundBudget: { held: 0, refunded: 5400 },
    },
    {
      id: "ord_rej_voucher",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
      totalCents: 18000,
      freightCents: 0,
      createdAt: "2026-12-04T01:00:00Z",
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800001234", address: "浙江杭州" },
      lines: [{ lineId: "l_2", listingId: "lst_2", stockId: "stk_2", title: "标准纸箱", quantity: 5, goodsCents: 18000 }],
    },
  ]);
  t.mock.method(storefrontApi, "loadBuyerShipments", async () => [
    {
      id: "sh_pick_1",
      orderId: "ord_self_paid",
      method: "PICKUP",
      state: "READY",
      pickupLocation: "义乌总仓自提点",
      pickupExpiresAt: "2099-12-31T10:00:00Z",
      quantities: { l_1: 10 },
      received: {},
    },
  ]);
  t.mock.method(storefrontApi, "loadBuyerPayments", async () => [
    { id: "pay_2", orderId: "ord_rej_voucher", state: "PENDING", amountCents: 18000, refundedCents: 0 },
  ]);
  t.mock.method(storefrontApi, "loadBuyerVouchers", async () => [
    { id: "v_1", paymentId: "pay_2", state: "REJECTED", version: 2, bankReference: "REJECT: 回单模糊请重传", submittedAt: "2026-12-04T01:30:00Z" },
  ]);
  t.mock.method(storefrontApi, "loadBuyerQuotes", async () => [
    {
      id: "q_100",
      lotId: "lot_100",
      merchantId: "m_self",
      state: "ISSUED",
      quantity: 1,
      saleMode: "TAKE_ALL",
      goodsTotalCents: 420000,
      expiresAt: "2099-12-31T00:00:00Z",
      _lotTitle: "重型商超货架整批",
    },
  ]);
  t.mock.method(storefrontApi, "loadBuyerAppointments", async () => [
    {
      id: "apt_200",
      lotId: "lot_100",
      merchantId: "m_self",
      state: "ACCEPTED",
      requestedAt: "2099-12-20T02:00:00Z",
      message: "两人到仓验货",
      reply: "已安排仓管接待",
    },
  ]);
  t.mock.method(storefrontApi, "loadBuyerAfterSales", async () => [
    {
      id: "as_300",
      orderId: "ord_self_paid",
      merchantId: "m_self",
      type: "RETURN_REFUND",
      state: "RETURN_REQUIRED",
      reason: "外箱破损",
      decisionReason: "请寄回仓检验",
      allocation: { cents: { l_1: 5400 }, freightCents: 0 },
      timeline: [
        { actorRole: "MERCHANT", action: "MERCHANT_APPROVED_RETURN", note: "同意退货", occurredAt: "2026-12-04T03:00:00Z" },
      ],
    },
  ]);
  t.mock.method(storefrontApi, "loadInvoiceProfiles", async () => [
    {
      id: "prof_1",
      invoiceType: "SPECIAL",
      buyerKind: "ENTERPRISE",
      title: "浙江易富路采购测试公司",
      taxId: "91330100MA27888811",
      email: "fin@test.cn",
    },
  ]);
  t.mock.method(storefrontApi, "loadBuyerInvoices", async () => [
    {
      id: "inv_1",
      version: 2,
      orderId: "ord_self_paid",
      state: "RED_FLUSHED",
      invoiceType: "SPECIAL",
      title: "浙江易富路采购测试公司",
      amountCents: 35400,
      invoiceNo: "INV-2026-001",
      redFlushReason: "订单退款触发待红冲:refund_as_20261204_8888",
      rejectReason: "原开票申请已自动退回:refund_as_20261204_8888",
    },
  ]);
  t.mock.method(storefrontApi, "loadShop", async (id) => ({
    merchantId: id,
    shopName: "易富路自营供应链",
    sellerType: "SELF_OPERATED",
  }));
  t.mock.method(storefrontApi, "ensureListingImages", async () => {});
  t.mock.method(storefrontApi, "loadPickupCode", async () => "12345678");
}

function baseProps(activeTab) {
  return {
    userId: "buyer_char_1",
    activeTab,
    onTabChange: () => {},
    onBackToMarket: () => {},
    onOpenShop: () => {},
    onOpenProductById: () => {},
    onPayOrder: () => {},
    onCheckoutWithQuote: () => {},
    onReorder: async () => {},
    onDataChanged: () => {},
    onNotify: () => {},
  };
}

test("BuyerCenterView characterization: renders orders, inquiries, after-sales, and invoices tabs with sanitized reasons and badges", async (t) => {
  stubFullFixtures(t);
  const view = mountBuyerCenter(t, baseProps("orders"));
  await view.render({});

  // 1. Orders tab: pickup code spaced, rejected voucher banner, self-operated red-flushed resubmit badge, sidebar count
  const ordersText = view.container.textContent;
  assert.match(ordersText, /义乌总仓自提点/);
  assert.match(ordersText, /1234 5678/);
  assert.match(ordersText, /水单已驳回/);
  assert.match(ordersText, /回单模糊请重传/);
  assert.match(ordersText, /重新上传水单/);
  assert.match(ordersText, /已红冲 · 可重开/);
  assert.match(ordersText, /重新开票/);

  // 2. Quotes tab: ISSUED quote + switch to appointments sub-tab
  await view.render({ activeTab: "quotes" });
  const quotesText = view.container.textContent;
  assert.match(quotesText, /重型商超货架整批/);
  assert.match(quotesText, /接受报价并下单/);
  assert.match(quotesText, /撤回询价/);

  const aptTabBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("预约看货记录"),
  );
  assert.ok(aptTabBtn);
  await act(async () => {
    getReactProps(aptTabBtn).onClick();
    await flushMicrotasks();
  });
  const aptText = view.container.textContent;
  assert.match(aptText, /已安排仓管接待/);
  assert.match(aptText, /取消预约/);

  // 3. After-sales tab: allocation amount, timeline, return shipment button
  await view.render({ activeTab: "aftersales" });
  const afText = view.container.textContent;
  assert.match(afText, /外箱破损/);
  assert.match(afText, /54\.00/);
  assert.match(afText, /协商处理记录/);
  assert.match(afText, /填写退货运单号/);

  // 4. Invoices tab: profile card + sanitized buyer reasons (must never leak raw refund_as_* ID)
  await view.render({ activeTab: "invoices" });
  const invText = view.container.textContent;
  assert.match(invText, /浙江易富路采购测试公司/);
  assert.match(invText, /增值税专票/);
  assert.match(invText, /已红冲 · 可开 ¥300\.00/);
  assert.match(invText, /订单退款触发待红冲/);
  assert.doesNotMatch(
    invText,
    /refund_as_20261204_8888/,
    "buyer invoices tab must sanitize internal refund_as_* IDs",
  );
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("W2C-08a regression: accepting ISSUED quote across async Deferred reload still invokes onDataChanged and onCheckoutWithQuote", async (t) => {
  stubFullFixtures(t);
  let loadCount = 0;
  const reloadDeferred = createDeferred();
  const baseOrders = await storefrontApi.loadBuyerOrders();
  t.mock.method(storefrontApi, "loadBuyerOrders", () => {
    loadCount += 1;
    if (loadCount === 1) return Promise.resolve(baseOrders);
    return reloadDeferred.promise;
  });
  let acceptCalls = 0;
  t.mock.method(storefrontApi, "acceptQuotation", async () => {
    acceptCalls += 1;
    return {};
  });

  let dataChangedCalls = 0;
  const checkoutCalls = [];
  const view = mountBuyerCenter(t, {
    ...baseProps("quotes"),
    onDataChanged: () => {
      dataChangedCalls += 1;
    },
    onCheckoutWithQuote: (selections) => {
      checkoutCalls.push(selections);
    },
  });
  await view.render({});

  const acceptBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("接受报价并下单"),
  );
  assert.equal(Boolean(acceptBtn), true, "accept quote button must render");

  let acceptPromise;
  await act(async () => {
    acceptPromise = getReactProps(acceptBtn).onClick();
    await flushMicrotasks();
  });
  assert.equal(acceptCalls, 1);

  await act(async () => {
    reloadDeferred.resolve(baseOrders);
    await acceptPromise;
    await flushMicrotasks();
  });

  assert.equal(
    dataChangedCalls,
    1,
    "onDataChanged must fire after async reload completes",
  );
  assert.equal(
    checkoutCalls.length,
    1,
    "onCheckoutWithQuote must fire after async reload completes",
  );
});

test("W2C-08a regression: cancelling appointment across async Deferred reload preserves appointments sub-tab and invokes onDataChanged", async (t) => {
  stubFullFixtures(t);
  let loadCount = 0;
  const reloadDeferred = createDeferred();
  const baseOrders = await storefrontApi.loadBuyerOrders();
  t.mock.method(storefrontApi, "loadBuyerOrders", () => {
    loadCount += 1;
    if (loadCount === 1) return Promise.resolve(baseOrders);
    return reloadDeferred.promise;
  });
  t.mock.method(storefrontApi, "cancelAppointment", async () => ({}));

  let dataChangedCalls = 0;
  const view = mountBuyerCenter(t, {
    ...baseProps("quotes"),
    onDataChanged: () => {
      dataChangedCalls += 1;
    },
  });
  await view.render({});

  const aptTabBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("预约看货记录"),
  );
  await act(async () => {
    getReactProps(aptTabBtn).onClick();
    await flushMicrotasks();
  });

  const cancelBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("取消预约"),
  );
  assert.equal(Boolean(cancelBtn), true, "cancel appointment button must render");

  let cancelPromise;
  await act(async () => {
    cancelPromise = getReactProps(cancelBtn).onClick();
    await flushMicrotasks();
  });

  await act(async () => {
    reloadDeferred.resolve(baseOrders);
    await cancelPromise;
    await flushMicrotasks();
  });

  const aptTabAfter = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("预约看货记录"),
  );
  assert.equal(
    aptTabAfter?.getAttribute("aria-selected"),
    "true",
    "appointments sub-tab must stay selected after async reload",
  );
  assert.equal(
    dataChangedCalls,
    1,
    "onDataChanged must fire after cancelling appointment across async reload",
  );
});

test("W2C-08a regression: shared actionGate preserves in-flight mutex across tab switches and invoice form collapse/reopen", async (t) => {
  stubFullFixtures(t);
  const slowWithdraw = createDeferred();
  const slowSaveProfile = createDeferred();
  let withdrawCalls = 0;
  let saveProfileCalls = 0;
  t.mock.method(storefrontApi, "withdrawQuote", () => {
    withdrawCalls += 1;
    return slowWithdraw.promise;
  });
  t.mock.method(storefrontApi, "saveInvoiceProfile", () => {
    saveProfileCalls += 1;
    return slowSaveProfile.promise;
  });

  const view = mountBuyerCenter(t, baseProps("quotes"));
  await view.render({});

  // Start slow withdrawQuote on quotes tab
  const withdrawBtn1 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("撤回询价"),
  );
  await act(async () => {
    getReactProps(withdrawBtn1).onClick();
    await flushMicrotasks();
  });
  const confirmWithdraw1 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  let withdrawPromise;
  await act(async () => {
    withdrawPromise = getReactProps(confirmWithdraw1).onClick();
    await flushMicrotasks();
  });
  assert.equal(withdrawCalls, 1);

  // Switch tab quotes -> invoices -> quotes while withdrawQuote is still in flight
  await view.render({ activeTab: "invoices" });
  await view.render({ activeTab: "quotes" });

  const withdrawBtn2 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("撤回询价"),
  );
  await act(async () => {
    getReactProps(withdrawBtn2).onClick();
    await flushMicrotasks();
  });
  const confirmWithdraw2 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  await act(async () => {
    await getReactProps(confirmWithdraw2).onClick();
    await flushMicrotasks();
  });
  assert.equal(
    withdrawCalls,
    1,
    "in-flight withdrawQuote mutex must survive tab switches",
  );

  // Also test invoice profile form collapse + reopen during in-flight saveInvoiceProfile
  await view.render({ activeTab: "invoices" });
  const toggleBtn1 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("新增开票抬头"),
  );
  await act(async () => {
    getReactProps(toggleBtn1).onClick();
    await flushMicrotasks();
  });
  const form1 = walkElements(view.container).find((el) => el.tagName === "FORM");
  let savePromise;
  await act(async () => {
    savePromise = getReactProps(form1).onSubmit({ preventDefault() {} });
    await flushMicrotasks();
  });
  assert.equal(saveProfileCalls, 1);

  // Collapse and reopen profile creator while save is still in flight
  const collapseBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("收起新增表单"),
  );
  await act(async () => {
    getReactProps(collapseBtn).onClick();
    await flushMicrotasks();
  });
  const reopenBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("新增开票抬头"),
  );
  await act(async () => {
    getReactProps(reopenBtn).onClick();
    await flushMicrotasks();
  });
  const form2 = walkElements(view.container).find((el) => el.tagName === "FORM");
  await act(async () => {
    await getReactProps(form2).onSubmit({ preventDefault() {} });
    await flushMicrotasks();
  });
  assert.equal(
    saveProfileCalls,
    1,
    "in-flight saveInvoiceProfile mutex must survive form collapse/reopen",
  );

  await act(async () => {
    slowWithdraw.resolve({});
    slowSaveProfile.resolve({});
    await Promise.all([withdrawPromise, savePromise]);
    await flushMicrotasks();
  });
});

test("W2C-08b regression: cancelling order across async Deferred reload preserves bucket filter, search text, and invokes onDataChanged", async (t) => {
  stubFullFixtures(t);
  let loadCount = 0;
  const reloadDeferred = createDeferred();
  const baseOrders = await storefrontApi.loadBuyerOrders();
  t.mock.method(storefrontApi, "loadBuyerOrders", () => {
    loadCount += 1;
    if (loadCount === 1) return Promise.resolve(baseOrders);
    return reloadDeferred.promise;
  });
  let cancelCalls = 0;
  t.mock.method(storefrontApi, "cancelOrder", async () => {
    cancelCalls += 1;
    return {};
  });

  let dataChangedCalls = 0;
  const view = mountBuyerCenter(t, {
    ...baseProps("orders"),
    onDataChanged: () => {
      dataChangedCalls += 1;
    },
  });
  await view.render({});

  // Select PENDING_PAY bucket and type search query "纸箱"
  const pendingPayTab = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"),
  );
  assert.equal(Boolean(pendingPayTab), true, "PENDING_PAY bucket tab must render");
  await act(async () => {
    getReactProps(pendingPayTab).onClick();
    await flushMicrotasks();
  });

  const searchInput = walkElements(view.container).find(
    (el) =>
      el.tagName === "INPUT" &&
      el.getAttribute("aria-label") === "搜索采购订单",
  );
  assert.equal(Boolean(searchInput), true, "order search input must render");
  await act(async () => {
    getReactProps(searchInput).onChange({ target: { value: "纸箱" } });
    await flushMicrotasks();
  });

  // Trigger cancelOrder on the visible unpaid order
  const cancelBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("取消订单"),
  );
  assert.equal(Boolean(cancelBtn), true, "cancel order button must render");
  await act(async () => {
    getReactProps(cancelBtn).onClick();
    await flushMicrotasks();
  });
  const confirmCancel = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  assert.equal(Boolean(confirmCancel), true, "confirm cancel button must render");

  let cancelPromise;
  await act(async () => {
    cancelPromise = getReactProps(confirmCancel).onClick();
    await flushMicrotasks();
  });
  assert.equal(cancelCalls, 1);

  await act(async () => {
    reloadDeferred.resolve(baseOrders);
    await cancelPromise;
    await flushMicrotasks();
  });

  const pendingPayAfter = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"),
  );
  const searchAfter = walkElements(view.container).find(
    (el) =>
      el.tagName === "INPUT" &&
      el.getAttribute("aria-label") === "搜索采购订单",
  );
  assert.equal(
    pendingPayAfter?.getAttribute("aria-selected"),
    "true",
    "PENDING_PAY bucket selection must survive async reload",
  );
  assert.equal(
    searchAfter?.value,
    "纸箱",
    "order search query must survive async reload",
  );
  assert.equal(
    dataChangedCalls,
    1,
    "onDataChanged must fire after cancelOrder completes across async reload",
  );
});

test("W2C-08b regression: shared actionGate blocks duplicate cancelOrder across orders -> invoices -> orders tab switch", async (t) => {
  stubFullFixtures(t);
  const slowCancel = createDeferred();
  let cancelCalls = 0;
  t.mock.method(storefrontApi, "cancelOrder", () => {
    cancelCalls += 1;
    return slowCancel.promise;
  });

  const view = mountBuyerCenter(t, baseProps("orders"));
  await view.render({});

  const cancelBtn1 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("取消订单"),
  );
  await act(async () => {
    getReactProps(cancelBtn1).onClick();
    await flushMicrotasks();
  });
  const confirm1 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  let cancelPromise;
  await act(async () => {
    cancelPromise = getReactProps(confirm1).onClick();
    await flushMicrotasks();
  });
  assert.equal(cancelCalls, 1);

  // Switch tab orders -> invoices -> orders while cancelOrder is still pending
  await view.render({ activeTab: "invoices" });
  await view.render({ activeTab: "orders" });

  const cancelBtn2 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("取消订单"),
  );
  await act(async () => {
    getReactProps(cancelBtn2).onClick();
    await flushMicrotasks();
  });
  const confirm2 = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  await act(async () => {
    await getReactProps(confirm2).onClick();
    await flushMicrotasks();
  });
  assert.equal(
    cancelCalls,
    1,
    "in-flight cancelOrder mutex must survive orders -> invoices -> orders tab switches",
  );

  await act(async () => {
    slowCancel.resolve({});
    await cancelPromise;
    await flushMicrotasks();
  });
});

test("Issue #335: BuyerOrdersTab splits 待收货 and 待自提 with 待发货·待备货 and matches homepage KPI counts 1:1", async (t) => {
  stubFullFixtures(t);
  const fullOrderMatrix = [
    {
      id: "ord_unpaid",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
      totalCents: 10000,
      freightCents: 0,
      createdAt: "2026-12-06T06:00:00Z",
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800001234", address: "浙江杭州" },
      lines: [{ lineId: "l_1", listingId: "lst_1", stockId: "stk_1", title: "待付款标准箱", quantity: 5, goodsCents: 10000 }],
      shipped: {},
    },
    {
      id: "ord_ship_wait",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 12000,
      freightCents: 0,
      createdAt: "2026-12-06T05:00:00Z",
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800001234", address: "浙江杭州" },
      lines: [{ lineId: "l_2", listingId: "lst_2", stockId: "stk_2", title: "待卖家发货快递胶带", quantity: 10, goodsCents: 12000 }],
      shipped: {},
    },
    {
      id: "ord_pickup_wait",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 14000,
      freightCents: 0,
      createdAt: "2026-12-06T04:00:00Z",
      delivery: { method: "PICKUP", receiver: "王采购", phone: "13800001234", pickupPointName: "义乌一号仓", address: "稠州北路 88 号" },
      lines: [{ lineId: "l_3", listingId: "lst_3", stockId: "stk_3", title: "待门店备货未备妥自提货", quantity: 8, goodsCents: 14000 }],
      shipped: {},
    },
    {
      id: "ord_ship_sent_a",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 18000,
      freightCents: 0,
      createdAt: "2026-12-06T03:00:00Z",
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800001234", address: "浙江杭州" },
      lines: [{ lineId: "l_4", listingId: "lst_4", stockId: "stk_4", title: "在途快递包裹甲", quantity: 6, goodsCents: 18000 }],
      shipped: { l_4: 6 },
    },
    {
      id: "ord_ship_sent_b",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 19000,
      freightCents: 0,
      createdAt: "2026-12-06T02:00:00Z",
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800001234", address: "浙江杭州" },
      lines: [{ lineId: "l_5", listingId: "lst_5", stockId: "stk_5", title: "在途快递包裹乙", quantity: 4, goodsCents: 19000 }],
      shipped: { l_5: 4 },
    },
    {
      id: "ord_pickup_ready",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 22000,
      freightCents: 0,
      createdAt: "2026-12-06T01:00:00Z",
      delivery: { method: "PICKUP", receiver: "王采购", phone: "13800001234", pickupPointName: "义乌总仓自提点", address: "稠州北路 88 号" },
      lines: [{ lineId: "l_6", listingId: "lst_6", stockId: "stk_6", title: "已备妥门店自提货", quantity: 3, goodsCents: 22000 }],
      shipped: { l_6: 3 },
    },
    {
      id: "ord_done",
      scene: "WHOLESALE",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
      state: "COMPLETED",
      paymentState: "PAID",
      totalCents: 30000,
      freightCents: 0,
      createdAt: "2026-12-05T12:00:00Z",
      delivery: { method: "SHIP", receiver: "王采购", phone: "13800001234", address: "浙江杭州" },
      lines: [{ lineId: "l_7", listingId: "lst_7", stockId: "stk_7", title: "已完成历史订单", quantity: 2, goodsCents: 30000 }],
      shipped: { l_7: 2 },
    },
  ];
  t.mock.method(storefrontApi, "loadBuyerOrders", async () => fullOrderMatrix);
  t.mock.method(storefrontApi, "loadBuyerShipments", async () => [
    {
      id: "sh_ready_pickup",
      orderId: "ord_pickup_ready",
      method: "PICKUP",
      state: "READY",
      pickupLocation: "义乌总仓自提点",
      pickupExpiresAt: "2099-12-31T10:00:00Z",
      quantities: { l_6: 3 },
      received: {},
    },
  ]);

  const kpi = summarizeBuyerOrderStats(fullOrderMatrix);
  assert.deepEqual(kpi, { pendingPay: 1, pendingReceive: 2, pendingPickup: 1 });

  const view = mountBuyerCenter(t, {
    ...baseProps("orders"),
    initialOrderBucket: "PENDING_PICKUP",
  });
  await view.render({});

  const tabButtons = walkElements(view.container).filter(
    (el) => el.tagName === "BUTTON" && el.getAttribute("role") === "tab",
  );
  const tabLabels = tabButtons.map((el) => el.textContent);
  assert.deepEqual(tabLabels, [
    "全部订单7",
    "待付款1",
    "待发货·待备货2",
    "待收货2",
    "待自提1",
    "已完成1",
  ]);
  assert.equal(tabLabels.some((tLabel) => tLabel.includes("待收货·待自提")), false);

  // Sidebar badge MUST include PENDING_PAY + PENDING_RECEIVE + PENDING_PICKUP (= 4)
  const navOrdersBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("我的订单"),
  );
  assert.equal(navOrdersBtn?.textContent, "我的订单4");

  const getOrderCards = () =>
    walkElements(view.container).filter(
      (el) =>
        el.tagName === "ARTICLE" &&
        String(el.className).split(/\s+/).includes("sf-order-card"),
    );

  // 1. Landing on PENDING_PICKUP shows ONLY the prepared pickup order (matches kpi.pendingPickup = 1)
  const pickupTab = tabButtons.find((el) => el.textContent.startsWith("待自提"));
  assert.equal(pickupTab?.getAttribute("aria-selected"), "true");
  const pickupCards = getOrderCards();
  assert.equal(pickupCards.length, kpi.pendingPickup);
  assert.match(pickupCards[0].textContent, /已备妥门店自提货/);
  assert.doesNotMatch(view.container.textContent, /待门店备货未备妥自提货/);
  assert.doesNotMatch(view.container.textContent, /在途快递包裹甲/);

  // 2. Switching to PENDING_RECEIVE shows ONLY the 2 shipped express orders (matches kpi.pendingReceive = 2)
  const receiveTab = tabButtons.find((el) => el.textContent.startsWith("待收货"));
  await act(async () => {
    getReactProps(receiveTab).onClick();
    await flushMicrotasks();
  });
  const receiveCards = getOrderCards();
  assert.equal(receiveCards.length, kpi.pendingReceive);
  assert.match(view.container.textContent, /在途快递包裹甲/);
  assert.match(view.container.textContent, /在途快递包裹乙/);
  assert.doesNotMatch(view.container.textContent, /已备妥门店自提货/);
  assert.doesNotMatch(view.container.textContent, /待门店备货未备妥自提货/);

  // 3. Switching to PENDING_SHIP (待发货·待备货) shows BOTH express waiting-ship AND pickup waiting-prep
  const shipTab = tabButtons.find((el) => el.textContent.startsWith("待发货·待备货"));
  await act(async () => {
    getReactProps(shipTab).onClick();
    await flushMicrotasks();
  });
  const shipCards = getOrderCards();
  assert.equal(shipCards.length, 2);
  assert.match(view.container.textContent, /待卖家发货快递胶带/);
  assert.match(view.container.textContent, /待门店备货未备妥自提货/);
  assert.doesNotMatch(view.container.textContent, /已备妥门店自提货/);
});

test("Issue #332: cancelling an unpaid order emits concise buyer toast '订单已取消' without internal stock jargon", async (t) => {
  stubFullFixtures(t);
  t.mock.method(storefrontApi, "cancelOrder", async () => ({}));
  const notifications = [];

  const view = mountBuyerCenter(t, {
    ...baseProps("orders"),
    onNotify: (text, tone) => {
      notifications.push({ text, tone });
    },
  });
  await view.render({});

  const cancelBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("取消订单"),
  );
  assert.ok(cancelBtn, "cancel order button must render");
  await act(async () => {
    getReactProps(cancelBtn).onClick();
    await flushMicrotasks();
  });
  const confirmBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  assert.ok(confirmBtn, "confirm cancel button must render");
  await act(async () => {
    await getReactProps(confirmBtn).onClick();
    await flushMicrotasks();
  });

  assert.deepEqual(notifications, [{ text: "订单已取消", tone: "info" }]);
  assert.equal(
    notifications.some((n) => n.text.includes("预占库存")),
    false,
  );
});

test("Issue #414-3: cancelling an order that enters CLOSING toasts verification message and renders neutral CLOSING notice", async (t) => {
  stubFullFixtures(t);
  t.mock.method(storefrontApi, "cancelOrder", async () => ({
    id: "ORD-UNPAID",
    state: "CLOSING",
    paymentState: "UNPAID",
  }));
  const notifications = [];

  const view = mountBuyerCenter(t, {
    ...baseProps("orders"),
    onNotify: (text, tone) => {
      notifications.push({ text, tone });
    },
  });
  await view.render({});

  const cancelBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("取消订单"),
  );
  assert.ok(cancelBtn, "cancel order button must render");
  await act(async () => {
    getReactProps(cancelBtn).onClick();
    await flushMicrotasks();
  });
  const confirmBtn = walkElements(view.container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确定",
  );
  assert.ok(confirmBtn, "confirm cancel button must render");
  await act(async () => {
    await getReactProps(confirmBtn).onClick();
    await flushMicrotasks();
  });

  assert.deepEqual(notifications, [
    { text: "已提交关单核实申请，待财务确认未到账后释放库存", tone: "info" },
  ]);

  // Also verify neutral CLOSING guidance copy in buyerOrderView
  const closingStatus = resolveBuyerOrderStatus({
    id: "ORD-CLS-414",
    state: "CLOSING",
    paymentState: "UNPAID",
    totalCents: 12000,
    lines: [],
    shipped: {},
    received: {},
  });
  assert.ok(
    closingStatus.paymentNotice?.text.includes("订单关闭核实中"),
    "CLOSING guidance should use neutral verification wording",
  );
  assert.equal(
    closingStatus.paymentNotice?.text.includes("付款期限已过"),
    false,
    "CLOSING guidance must not hardcode timeout-only wording",
  );
});
