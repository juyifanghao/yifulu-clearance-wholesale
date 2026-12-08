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
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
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
    assert.ok(props?.onSubmit, "expected form onSubmit handler");
    props.onSubmit({ preventDefault() {}, stopPropagation() {}, target: formEl, currentTarget: formEl });
    await flushMicrotasks();
  });
}

function installFakeDom(t) {
  const storageMap = new Map([["yifulu.market.console.token", "tok_platform_as"]]);
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = { hash: "#platform/aftersales", href: "http://localhost/#platform/aftersales", pathname: "/", search: "" };
  host.history = { pushState: () => {}, replaceState: () => {} };
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  host.cancelAnimationFrame = (id) => clearTimeout(id);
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

function makePlatformAccess(perms) {
  return {
    kind: "authenticated",
    scope: "platform",
    userId: "u_plat_1",
    platformRoles: [],
    permissions: perms,
    memberMerchantIds: [],
  };
}

const SAMPLE_ITEMS = [
  {
    id: "AS-1",
    order: "ORD-1",
    buyer: "宁波拾光便利店",
    item: "重型货架",
    reason: "退货商品破损争议",
    status: "平台介入",
    time: "2026-12-01 10:00",
    rawState: "DISPUTED",
    type: "RETURN_REFUND",
    amount: 320,
    ownerId: "u_buyer_1",
    merchantId: "mer_1",
    returnCarrier: "顺丰速运",
    returnTracking: "SF99887766",
    timeline: [
      { actorRole: "BUYER", action: "OPEN", targetState: "APPLIED", note: "包装破损", occurredAt: "2026-12-01 09:00" },
    ],
  },
  {
    id: "AS-2",
    order: "ORD-2",
    buyer: "青岛麦田咖啡",
    item: "咖啡豆礼盒",
    reason: "少发 2 箱",
    status: "处理中",
    time: "2026-12-02 11:00",
    rawState: "APPROVED",
    type: "REFUND_ONLY",
    amount: 150,
    ownerId: "u_buyer_2",
    merchantId: "mer_2",
  },
];

describe("AfterSalesPage behavior characterization", () => {
  let viteServer;
  let moduleRunner;
  let AfterSalesPage;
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
    const mod = await moduleRunner.import("/src/pages/management/AfterSalesPage.tsx");
    AfterSalesPage = mod.AfterSalesPage;
  });

  after(async () => {
    if (moduleRunner) await moduleRunner.close();
    if (viteServer) await viteServer.close();
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
  });

  test("filters by status tab, type select, search query, and triggers load more", async (t) => {
    const dom = installFakeDom(t);
    let loadMoreCount = 0;

    await dom.mount(
      createElement(AfterSalesPage, {
        isPlatform: true,
        items: SAMPLE_ITEMS,
        access: makePlatformAccess(["platform.aftersales.decide"]),
        hasMoreAfterSales: true,
        onLoadMoreAfterSales: () => { loadMoreCount += 1; },
      }),
    );

    assert.match(dom.container.textContent, /售后与纠纷仲裁/);
    assert.match(dom.container.textContent, /重型货架/);
    assert.match(dom.container.textContent, /咖啡豆礼盒/);

    // Filter by type select -> 仅退款
    const typeSelect = findOne(
      dom.container,
      (el) => el.tagName === "SELECT" && el.getAttribute("aria-label") === "按售后类型筛选",
      "type select",
    );
    await changeValue(typeSelect, "仅退款");
    assert.doesNotMatch(dom.container.textContent, /重型货架/);
    assert.match(dom.container.textContent, /咖啡豆礼盒/);

    await changeValue(typeSelect, "全部类型");

    // Click 待仲裁争议 header button -> switches tab to 平台介入
    const disputedQuickBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("待仲裁争议"),
      "disputed quick button",
    );
    await clickEl(disputedQuickBtn);
    assert.match(dom.container.textContent, /重型货架/);
    assert.doesNotMatch(dom.container.textContent, /咖啡豆礼盒/);

    // Load more callback
    const loadMoreBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("加载更多售后工单"),
      "load more button",
    );
    await clickEl(loadMoreBtn);
    assert.equal(loadMoreCount, 1);
  });

  test("platform arbitration submits aftersales.review with returnDisposition and OrderPackages loads shipments", async (t) => {
    const dom = installFakeDom(t);
    const commands = [];
    const updatedItems = [];
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url, init) => {
      const u = String(url);
      if (u.startsWith("/api/query?") && u.includes("shipments")) {
        return Response.json({
          data: {
            items: [{ id: "shp_1", method: "SHIP", carrier: "圆通速递", trackingNo: "YT5566", quantities: { l1: 3 } }],
            nextCursor: null,
          },
        });
      }
      if (u === "/api/resources/shipments/shp_1") {
        return Response.json({
          data: { id: "shp_1", method: "SHIP", carrier: "圆通速递", trackingNo: "YT5566", quantities: { l1: 3 } },
        });
      }
      if (u === "/api/commands/aftersales.review") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        commands.push(body);
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "AS-1",
            orderId: "ORD-1",
            buyerId: "u_buyer_1",
            buyerDisplay: "宁波拾光便利店",
            type: "RETURN_REFUND",
            state: "RETURN_REQUIRED",
            reason: "退货商品破损争议",
            decisionReason: body.reason,
            refundAmountCents: 32000,
            createdAt: "2026-12-01T10:00:00Z",
          },
        });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    await dom.mount(
      createElement(AfterSalesPage, {
        isPlatform: true,
        items: SAMPLE_ITEMS,
        access: makePlatformAccess(["platform.aftersales.decide", "platform.order.read"]),
        liveUserId: "u_plat_1",
        onAfterSalesUpdated: (item) => updatedItems.push(item),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    const openBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "仲裁裁决",
      "open arbitration drawer",
    );
    await clickEl(openBtn);

    // OrderPackages query & detail expansion
    const queryPkgBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "查询包裹",
      "query packages button",
    );
    await clickEl(queryPkgBtn);
    const pkgBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "shp_1",
      "shipment id button",
    );
    await clickEl(pkgBtn);
    assert.match(dom.container.textContent, /圆通速递 · YT5566/);

    // Select returnDisposition = REQUIRE_RESHIP and fill reason
    const selects = findElements(dom.container, (el) => el.tagName === "SELECT");
    const dispositionSelect = selects.find((s) => s.textContent.includes("要求买家在七天内重新寄回"));
    assert.ok(dispositionSelect, "expected return disposition select");
    await changeValue(dispositionSelect, "REQUIRE_RESHIP");

    const textarea = findOne(dom.container, (el) => el.tagName === "TEXTAREA", "decision reason textarea");
    await changeValue(textarea, "请买家重新加固寄回");

    const form = findOne(dom.container, (el) => el.tagName === "FORM", "arbitration form");
    await submitForm(form);

    assert.equal(commands.length, 1);
    assert.deepEqual(commands[0], {
      afterSalesId: "AS-1",
      approve: true,
      returnDisposition: "REQUIRE_RESHIP",
      reason: "请买家重新加固寄回",
    });
    assert.equal(updatedItems.length, 1);
    assert.equal(updatedItems[0].rawState, "RETURN_REQUIRED");
    assert.ok(notices.some((n) => n.text.includes("等待买家寄回退货商品")));
  });

  test("enforces self-arbitration SoD and supports APPROVED -> refund.request -> navigate finance", async (t) => {
    const dom = installFakeDom(t);
    const navigated = [];
    const commands = [];

    t.mock.method(globalThis, "fetch", async (url, init) => {
      const u = String(url);
      if (u === "/api/commands/refund.request") {
        commands.push(JSON.parse(String(init?.body ?? "{}")));
        return Response.json({ ok: true, txOutcome: "COMMITTED", data: {} });
      }
      if (u === "/api/resources/aftersales/AS-2") {
        return Response.json({
          data: {
            id: "AS-2",
            orderId: "ORD-2",
            buyerId: "u_buyer_2",
            buyerDisplay: "青岛麦田咖啡",
            type: "REFUND_ONLY",
            state: "REFUNDING",
            reason: "少发 2 箱",
            refundAmountCents: 15000,
            createdAt: "2026-12-02T11:00:00Z",
          },
        });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    await dom.mount(
      createElement(AfterSalesPage, {
        isPlatform: true,
        items: SAMPLE_ITEMS,
        access: makePlatformAccess(["platform.aftersales.decide", "platform.payment.verify"]),
        liveUserId: "u_plat_1",
        memberMerchantIds: ["mer_1"],
        onNavigate: (sec) => navigated.push(sec),
        onNotify: () => {},
      }),
    );

    // AS-1 belongs to memberMerchantIds mer_1 -> self arbitration blocked!
    await clickEl(findOne(dom.container, (el) => el.tagName === "BUTTON" && el.textContent === "仲裁裁决", "open AS-1"));
    assert.match(dom.container.textContent, /当前账号与本单存在关联，请由其他客服处理/);
    const submitArbitrationBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("确认支持买家"),
      "submit arbitration btn",
    );
    assert.equal(submitArbitrationBtn.disabled, true);

    // Close and open AS-2 (APPROVED, unrelated merchant mer_2) -> request refund -> navigate finance
    await clickEl(findOne(dom.container, (el) => el.tagName === "BUTTON" && el.textContent === "关闭", "close drawer"));
    await clickEl(findOne(dom.container, (el) => el.tagName === "BUTTON" && el.textContent === "发起退款", "open AS-2"));
    await clickEl(findOne(dom.container, (el) => el.tagName === "BUTTON" && el.textContent === "生成退款单", "request refund btn"));

    assert.equal(commands.length, 1);
    assert.deepEqual(commands[0], { afterSalesId: "AS-2" });

    const goFinanceBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "前往财务与对账",
      "go finance button",
    );
    await clickEl(goFinanceBtn);
    assert.deepEqual(navigated, ["finance"]);
  });
});

describe("MerchantAfterSalesPage & afterSalesModel regression coverage", () => {
  let viteServer;
  let moduleRunner;
  let MerchantAfterSalesPage;
  let model;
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
    const pageMod = await moduleRunner.import("/src/pages/merchant/MerchantAfterSalesPage.tsx");
    MerchantAfterSalesPage = pageMod.MerchantAfterSalesPage;
    model = await moduleRunner.import("/src/pages/merchant/after-sales/afterSalesModel.ts");
  });

  after(async () => {
    if (moduleRunner) await moduleRunner.close();
    if (viteServer) await viteServer.close();
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
  });

  const sampleCases = [
    {
      id: "as_m_01",
      version: 1,
      ownerId: "u_b1",
      buyerDisplay: "南昌恒远机电",
      merchantId: "mer_1",
      orderId: "ord_101",
      type: "REFUND_ONLY",
      quantities: { l1: 2 },
      lineCents: { l1: 12000 },
      freightCents: 0,
      totalRefundCents: 12000,
      reason: "少发两箱需要退款",
      evidenceIds: [],
      state: "APPLIED",
      decisionReason: "",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-01T08:00:00Z",
      reviewDeadline: "",
      timeline: [],
      orderLinesSummary: "安全帽 × 2",
      orderTotalCents: 12000,
    },
    {
      id: "as_m_02",
      version: 2,
      ownerId: "u_b2",
      buyerDisplay: "赣州万象商贸",
      merchantId: "mer_1",
      orderId: "ord_102",
      type: "RETURN_REFUND",
      quantities: { l2: 5 },
      lineCents: { l2: 25000 },
      freightCents: 1500,
      totalRefundCents: 26500,
      reason: "尺码偏差寄回验货",
      evidenceIds: [],
      state: "RETURN_IN_TRANSIT",
      decisionReason: "同意退货",
      returnCarrier: "顺丰速运",
      returnTracking: "SF100200300",
      createdAt: "2026-12-02T09:00:00Z",
      reviewDeadline: "",
      timeline: [],
      orderLinesSummary: "反光背心 × 5",
      orderTotalCents: 26500,
    },
    {
      id: "as_m_03",
      version: 3,
      ownerId: "u_b3",
      buyerDisplay: "九江宏达五金",
      merchantId: "mer_1",
      orderId: "ord_103",
      type: "REFUND_ONLY",
      quantities: { l3: 1 },
      lineCents: { l3: 8000 },
      freightCents: 0,
      totalRefundCents: 8000,
      reason: "协商一致退款",
      evidenceIds: [],
      state: "REFUNDED",
      decisionReason: "已处理",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-03T10:00:00Z",
      reviewDeadline: "",
      timeline: [],
      orderLinesSummary: "扳手套装 × 1",
      orderTotalCents: 8000,
    },
  ];

  test("afterSalesModel counts, filtering, cursor merge, formatting, and action metadata are deterministic", () => {
    const counts = model.computeAfterSalesCounts(sampleCases);
    assert.deepEqual(counts, {
      ALL: 3,
      PENDING: 1,
      RETURN: 1,
      APPROVED: 0,
      REFUND: 0,
      DONE: 1,
    });

    assert.deepEqual(
      model.filterAfterSalesCases(sampleCases, "RETURN", "").map((c) => c.id),
      ["as_m_02"],
    );
    assert.deepEqual(
      model.filterAfterSalesCases(sampleCases, "ALL", "  ORD_103 ").map((c) => c.id),
      ["as_m_03"],
    );
    assert.deepEqual(
      model.filterAfterSalesCases(sampleCases, "ALL", "安全帽").map((c) => c.id),
      ["as_m_01"],
    );

    const merged = model.mergeAfterSalesPages(
      [sampleCases[0], sampleCases[1]],
      [sampleCases[1], sampleCases[2]],
    );
    assert.deepEqual(merged.map((c) => c.id), ["as_m_01", "as_m_02", "as_m_03"]);

    assert.equal(model.formatTimelineNote(""), "");
    assert.equal(model.formatTimelineNote("普通备注"), "普通备注");
    assert.match(model.formatTimelineNote("refund_1234567890abcdef"), /^关联退款单 #/);

    assert.equal(model.formatReturnAddressSummary(null), "");
    assert.equal(
      model.formatReturnAddressSummary({
        shopName: "华东直发仓",
        servicePhone: "400-800-1234",
        pickupAddress: "江西省南昌市高新区 88 号",
      }),
      "华东直发仓 · 400-800-1234 · 江西省南昌市高新区 88 号",
    );

    assert.deepEqual(model.getAfterSalesRowActionMeta("APPLIED"), { label: "处理售后", isPrimary: true });
    assert.deepEqual(model.getAfterSalesRowActionMeta("RETURN_IN_TRANSIT"), { label: "退货验货", isPrimary: true });
    assert.deepEqual(model.getAfterSalesRowActionMeta("APPROVED"), { label: "发起退款", isPrimary: true });
    assert.deepEqual(model.getAfterSalesRowActionMeta("REFUNDED"), { label: "查看详情", isPrimary: false });
  });

  test("afterSalesModel review/inspect validation, fallback mock details, and mock mutations enforce invariants", () => {
    assert.deepEqual(
      model.resolveReviewSubmission({
        canReview: false,
        approve: true,
        alsoRequestRefund: false,
        reviewNote: "",
        type: "REFUND_ONLY",
      }),
      { ok: false, error: "当前岗位无售后审核权限" },
    );

    assert.deepEqual(
      model.resolveReviewSubmission({
        canReview: true,
        approve: false,
        alsoRequestRefund: false,
        reviewNote: "   ",
        type: "REFUND_ONLY",
      }),
      { ok: false, error: "驳回售后申请必须选择或填写明确的驳回原因" },
    );

    const approveRefund = model.resolveReviewSubmission({
      canReview: true,
      approve: true,
      alsoRequestRefund: true,
      reviewNote: "",
      type: "REFUND_ONLY",
    });
    assert.equal(approveRefund.ok, true);
    assert.equal(approveRefund.effectiveReason, "核实属实，同意处理");
    assert.equal(approveRefund.busyKey, "approve-refund");
    assert.equal(approveRefund.mockNextState, "REFUNDING");

    assert.deepEqual(
      model.resolveInspectSubmission({
        canReview: true,
        inspectNote: "   ",
        decision: "accept",
      }),
      { ok: false, error: "请填写退货实物验收记录" },
    );

    const inspectAndRefund = model.resolveInspectSubmission({
      canReview: true,
      inspectNote: "  开箱验收完好  ",
      decision: "acceptAndRefund",
    });
    assert.equal(inspectAndRefund.ok, true);
    assert.equal(inspectAndRefund.trimmedNote, "开箱验收完好");
    assert.equal(inspectAndRefund.alsoRequestRefund, true);
    assert.equal(inspectAndRefund.mockNextState, "REFUNDING");

    const mutated = model.applyMockCaseMutation(sampleCases, "as_m_01", "APPROVED", "核实通过");
    assert.equal(mutated[0].state, "APPROVED");
    assert.equal(mutated[0].version, 2);
    assert.equal(mutated[0].decisionReason, "核实通过");
    assert.equal(mutated[1].version, 2);

    const defaults = model.fallbackMockDetails([], "mer_demo");
    assert.equal(defaults.length, 2);
    assert.equal(defaults[0].merchantId, "mer_demo");

    const mapped = model.fallbackMockDetails(
      [{ id: "as_f1", order: "ord_f1", buyer: "测试买家", item: "托盘", reason: "破损", status: "处理中", time: "2026-12-01", amount: 99.5 }],
      "mer_demo",
    );
    assert.equal(mapped[0].state, "APPROVED");
    assert.equal(mapped[0].totalRefundCents, 9950);
  });

  test("MerchantAfterSalesPage enforces reject reason guard and submits approve-and-refund workflow", async (t) => {
    const dom = installFakeDom(t);
    const commands = [];
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url, init) => {
      const parsed = new URL(String(url), "http://localhost");
      const view = parsed.searchParams.get("view");
      if (parsed.pathname === "/api/query" && view === "aftersales") {
        return Response.json({
          data: {
            items: [
              {
                id: "as_live_1",
                version: 1,
                ownerId: "u_b1",
                merchantId: "mer_1",
                orderId: "ord_live_1",
                type: "REFUND_ONLY",
                allocation: { quantities: { l1: 1 }, cents: { l1: 15000 }, freightCents: 0 },
                reason: "外包装严重破损",
                evidenceIds: [],
                state: "APPLIED",
                createdAt: "2026-12-01T08:00:00Z",
                timeline: [],
                _order: {
                  totalCents: 15000,
                  lines: [{ lineId: "l1", title: "工业胶带", quantity: 1 }],
                  delivery: { receiver: "陈经理", phone: "13800138000" },
                },
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (parsed.pathname === "/api/commands/aftersales.review" || parsed.pathname === "/api/commands/refund.request") {
        commands.push({ path: parsed.pathname, body: JSON.parse(String(init?.body ?? "{}")) });
        return Response.json({ ok: true, txOutcome: "COMMITTED", data: {} });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    await dom.mount(
      createElement(MerchantAfterSalesPage, {
        merchantId: "mer_1",
        fallbackItems: [],
        access: {
          kind: "authenticated",
          scope: "merchant",
          userId: "u_mer_1",
          platformRoles: [],
          permissions: ["merchant.aftersales.review", "merchant.refund.request"],
          memberMerchantIds: ["mer_1"],
        },
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    assert.match(dom.container.textContent, /售后服务处理/);
    assert.match(dom.container.textContent, /工业胶带/);

    const openBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "处理售后",
      "open merchant aftersales drawer",
    );
    await clickEl(openBtn);
    assert.match(dom.container.textContent, /售后工单详情/);

    // Blank review note -> reject must fail locally without hitting backend
    const rejectBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "驳回售后申请",
      "reject button",
    );
    await clickEl(rejectBtn);
    assert.equal(commands.length, 0);
    assert.match(dom.container.textContent, /驳回售后申请必须选择或填写明确的驳回原因/);

    // Approve & immediately request refund
    const approveRefundBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "同意并立即退款",
      "approve and refund button",
    );
    await clickEl(approveRefundBtn);

    assert.deepEqual(commands, [
      {
        path: "/api/commands/aftersales.review",
        body: {
          afterSalesId: "as_live_1",
          approve: true,
          reason: "核实属实，同意处理",
        },
      },
      {
        path: "/api/commands/refund.request",
        body: { afterSalesId: "as_live_1" },
      },
    ]);
    assert.ok(notices.some((n) => n.text.includes("已同意售后并生成正式退款单")));
  });
});
