import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const React = admin("react");
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);

const srcRoot = new URL("../../clients/admin-web/src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

async function loadShippingPageModules() {
  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  const runner = createServerModuleRunner(server.environments.ssr);
  try {
    const { api } = await runner.import(srcPath("services/api.ts"));
    const { ShippingPage } = await runner.import(srcPath("pages/merchant/ShippingPage.tsx"));
    return { ShippingPage, api, server, runner };
  } catch (err) {
    await runner.close();
    await server.close();
    throw err;
  }
}

const loaded = await loadShippingPageModules();
const { ShippingPage, api } = loaded;

test.after(async () => {
  await loaded.runner.close();
  await loaded.server.close();
});

function createMinimalReactDom(t) {
  const { act } = admin("react");
  const { createRoot } = admin("react-dom/client");
  const saved = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Node",
    "sessionStorage",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);

  class FakeNode extends EventTarget {
    constructor(nodeType, tagName = "") {
      super();
      this.nodeType = nodeType;
      this.tagName = tagName.toUpperCase();
      this.nodeName = this.tagName;
      this.childNodes = [];
      this.parentNode = null;
      this.ownerDocument = null;
      this.attributes = new Map();
      this.style = {};
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.className = "";
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes.at(-1) ?? null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get options() { return this.querySelectorAll("option"); }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue ?? "";
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.childNodes = [];
      if (v !== "" && v !== null && v !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(v)));
      }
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
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    focus() {}
    scrollIntoView() {}
    querySelectorAll(tag) {
      const want = tag.toUpperCase();
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (c.tagName === want) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
  }

  const storage = new Map([["yifulu.market.console.token", "tok_merchant_ship"]]);
  const sessionStorageMock = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };

  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.sessionStorage = sessionStorageMock;
  const doc = new FakeNode(9, "#document");
  doc.defaultView = host;
  doc.body = new FakeNode(1, "body");
  doc.body.ownerDocument = doc;
  doc.documentElement = new FakeNode(1, "html");
  doc.documentElement.ownerDocument = doc;
  doc.createElement = (tag) => { const el = new FakeNode(1, tag); el.ownerDocument = doc; return el; };
  doc.createElementNS = (_ns, tag) => { const el = new FakeNode(1, tag); el.ownerDocument = doc; return el; };
  doc.createTextNode = (text) => { const el = new FakeNode(3, "#text"); el.nodeValue = String(text); el.ownerDocument = doc; return el; };
  doc.createComment = (text) => { const el = new FakeNode(8, "#comment"); el.nodeValue = String(text); el.ownerDocument = doc; return el; };
  doc.activeElement = doc.body;
  host.document = doc;

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: sessionStorageMock });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);

  t.after(() => {
    act(() => root.unmount());
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const reactPropsOf = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };
  const findButton = (label) =>
    container.querySelectorAll("button").find((b) => b.textContent.trim() === label);

  return { act, root, container, reactPropsOf, findButton };
}

const fullAccess = {
  kind: "authenticated",
  scope: "merchant",
  userId: "u_m1",
  merchantId: "mer_1",
  merchantState: "APPROVED",
  isMerchantOwner: true,
  merchantRoles: ["OWNER"],
  permissions: ["merchant.order.read", "merchant.order.ship", "merchant.pickup.verify"],
};

function makeExpressOrder(overrides = {}) {
  return {
    id: "ord_ship_101",
    merchantId: "mer_1",
    merchant: "义乌直营总仓",
    buyerId: "u_b1",
    buyer: "张老板",
    item: "加厚不锈钢汤锅",
    amount: 1200,
    status: "待发货",
    state: "PAID",
    paid: true,
    delivery: "物流",
    warehouse: "义乌一号仓",
    createdAt: "2026-12-01 10:00",
    deliveryInfo: { receiver: "张老板", phone: "13800001111", address: "上海市浦东新区1号" },
    lines: [
      {
        id: "ln_e1",
        title: "加厚不锈钢汤锅",
        quantity: 10,
        shipped: 0,
        received: 0,
        amount: 1200,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

function makePickupOrder(overrides = {}) {
  return {
    id: "ord_pk_202",
    merchantId: "mer_1",
    merchant: "义乌直营总仓",
    buyerId: "u_b2",
    buyer: "钱掌柜",
    item: "商用保温桶",
    amount: 800,
    status: "待发货",
    state: "PAID",
    paid: true,
    delivery: "自提",
    warehouse: "城北自提仓",
    createdAt: "2026-12-01 11:00",
    deliveryInfo: {
      receiver: "钱掌柜",
      phone: "13900002222",
      address: "杭州市城北自提处",
      pickupPointName: "城北自提点",
    },
    lines: [
      {
        id: "ln_p1",
        title: "商用保温桶",
        quantity: 4,
        shipped: 0,
        received: 0,
        amount: 800,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

const sampleProducts = [
  { id: "p_1", merchantId: "mer_1", title: "加厚不锈钢汤锅", sku: "SKU-1", price: 120, stock: 50, images: [] },
];

test("ShippingPage characterization: filters, quick ready pickup, 2-step pickup station handover, drawer opening & merchant-switch reset", async (t) => {
  const { act, root, container, reactPropsOf, findButton } = createMinimalReactDom(t);
  const liveMock = t.mock.method(api, "isLive", () => false);
  const updatedOrders = [];
  const notices = [];

  t.after(() => {
    liveMock.mock.restore();
  });

  const orders = [makeExpressOrder(), makePickupOrder()];

  await act(async () => {
    root.render(
      React.createElement(ShippingPage, {
        orders,
        products: sampleProducts,
        merchantId: "mer_1",
        access: fullAccess,
        onOrderChange: (o) => updatedOrders.push(o),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
  });

  // 1. Both PAID orders render in WAIT tab; filter by delivery narrows to 自提 only
  assert.ok(container.textContent.includes("张老板"));
  assert.ok(container.textContent.includes("钱掌柜"));
  assert.ok(container.textContent.includes("去发货"));
  assert.ok(container.textContent.includes("备妥通知自提"));

  const deliverySelect = container
    .querySelectorAll("select")
    .find((s) => reactPropsOf(s)?.["aria-label"] === "发货方式");
  assert.ok(deliverySelect);
  await act(async () => {
    reactPropsOf(deliverySelect).onChange({ target: { value: "自提" } });
  });
  assert.equal(container.textContent.includes("张老板"), false);
  assert.ok(container.textContent.includes("钱掌柜"));

  await act(async () => {
    reactPropsOf(deliverySelect).onChange({ target: { value: "全部方式" } });
  });
  assert.ok(container.textContent.includes("张老板"));

  // 2. Quick ready pickup transitions to PICKUP_WAIT with inline pickup verify input
  await act(async () => {
    reactPropsOf(findButton("备妥通知自提")).onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(updatedOrders.length, 1);
  assert.equal(updatedOrders[0].id, "ord_pk_202");
  assert.ok(
    notices.some((n) => n.text.includes("已备妥并通知买家到店自提")),
    `expected ready pickup notice, got: ${JSON.stringify(notices)}`,
  );
  const inlineCodeInput = container
    .querySelectorAll("input")
    .find((i) => reactPropsOf(i)?.["aria-label"] === "列表快捷提货码输入");
  assert.ok(inlineCodeInput, "ready pickup row must expose inline pickup code input");
  assert.ok(findButton("核对交付数量"), "ready pickup row must expose verify qty button");

  // 3. Pickup verification station 2-step lookup + confirm handover completes order -> DONE tab
  const stationInput = container
    .querySelectorAll("input")
    .find((i) => reactPropsOf(i)?.["aria-label"] === "自提核销台提货码");
  assert.ok(stationInput);
  await act(async () => {
    reactPropsOf(stationInput).onChange({ target: { value: "12345678" } });
  });
  await act(async () => {
    reactPropsOf(findButton("核查提货单")).onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.ok(container.textContent.includes("提货人：钱掌柜"), "lookup preview must show receiver");
  assert.ok(container.textContent.includes("核销后整单完结"));

  await act(async () => {
    reactPropsOf(findButton("确认当面交付并核销")).onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(updatedOrders.length, 2);
  assert.equal(updatedOrders[1].state, "COMPLETED");
  assert.ok(notices.some((n) => n.text.includes("核销成功 · 整单已完成")));

  // 4. Open OrderDrawer in ship mode, then switch merchantId -> drawer and station reset
  const waitTabBtn = container.querySelectorAll("button").find((b) => b.textContent.includes("待发货订单"));
  await act(async () => {
    reactPropsOf(waitTabBtn).onClick();
  });
  await act(async () => {
    reactPropsOf(findButton("去发货")).onClick();
  });
  assert.ok(container.textContent.includes("录单发货"), "clicking 去发货 must open OrderDrawer in ship mode");

  await act(async () => {
    root.render(
      React.createElement(ShippingPage, {
        orders: [],
        products: [],
        merchantId: "mer_2",
        access: fullAccess,
        onOrderChange: (o) => updatedOrders.push(o),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
  });
  assert.equal(container.textContent.includes("录单发货"), false, "merchant switch must close open OrderDrawer");
  assert.equal(container.textContent.includes("张老板"), false, "merchant switch must clear previous merchant orders");
});
