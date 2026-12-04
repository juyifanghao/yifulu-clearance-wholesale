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

const { BuyerCenterView, storefrontApi } = await loadModules();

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
