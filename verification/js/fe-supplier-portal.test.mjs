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

async function loadSupplierPortalModules() {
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
    const supplierModel = await runner.import(srcPath("pages/supplier/supplierPortalModel.ts"));
    const { SupplierPortalPage } = await runner.import(srcPath("pages/SupplierPortalPage.tsx"));
    return { SupplierPortalPage, api, supplierModel, server, runner };
  } catch (err) {
    await runner.close();
    await server.close();
    throw err;
  }
}

const loaded = await loadSupplierPortalModules();
const { SupplierPortalPage, api, supplierModel } = loaded;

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
    querySelectorAll(selector) {
      const out = [];
      const tag = selector.toUpperCase();
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (c.tagName === tag) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
  }

  const storage = new Map([["yifulu.market.console.token", "tok_supplier_test"]]);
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
  const findAll = (pred) => {
    const out = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 1) {
          if (pred(c)) out.push(c);
          walk(c);
        }
      }
    };
    walk(container);
    return out;
  };
  const findButton = (text) =>
    container.querySelectorAll("button").find((b) => b.textContent.trim() === text);

  return { act, root, container, reactPropsOf, findAll, findButton };
}

function makeLiveUser() {
  return {
    id: "u_sup_1",
    name: "代发操作员",
    role: "SUPPLIER",
    suppliers: [
      { id: "sup_a", name: "华东代发仓" },
      { id: "sup_b", name: "华南源头厂" },
    ],
  };
}

function makeDispatch(overrides = {}) {
  return {
    id: "disp_a_1001",
    orderId: "ord_a_9001",
    merchantId: "m_1",
    supplierId: "sup_a",
    state: "PENDING",
    receiver: "华东收件人甲",
    phone: "13800001111",
    address: "杭州市滨江区一号仓",
    createdAt: "2026-12-01T08:00:00Z",
    lines: [
      {
        lineId: "ln_1",
        title: "加厚收纳箱",
        supplierSkuCode: "SKU-HD-01",
        quantity: 20,
      },
    ],
    quantities: { ln_1: 20 },
    shipped: { ln_1: 0 },
    pendingAttributionQty: { ln_1: 2 },
    pendingUnshippedQty: { ln_1: 1 },
    shippableQty: { ln_1: 19 },
    ...overrides,
  };
}

function makeShipment(overrides = {}) {
  return {
    id: "sh_a_5001",
    orderId: "ord_a_9001",
    dispatchId: "disp_a_1001",
    supplierId: "sup_a",
    carrier: "顺丰速运",
    carrierCode: "SF",
    trackingNo: "SF-A-10001",
    trackingSource: "SUPPLIER_PORTAL",
    trackingCorrectionCount: 0,
    previousTrackingNo: "",
    quantities: { ln_1: 5 },
    received: { ln_1: 0 },
    ...overrides,
  };
}

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  };
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("SupplierPortalPage cross-supplier isolation: switching supplier clears previous data/modals immediately and drops stale in-flight responses", async (t) => {
  const { act, root, container, reactPropsOf, findAll, findButton } = createMinimalReactDom(t);
  const liveMock = t.mock.method(api, "isLive", () => true);
  const healthMock = t.mock.method(api, "health", async () => ({
    waybillConfigured: true,
    waybillProvider: "SIMULATOR",
  }));

  const supADispatchInitial = [makeDispatch()];
  const supAShipmentInitial = [makeShipment()];
  const supBDispatch = [
    makeDispatch({
      id: "disp_b_2002",
      orderId: "ord_b_8002",
      supplierId: "sup_b",
      receiver: "华南收件人乙",
      phone: "13900002222",
      address: "广州市白云区二号厂",
      lines: [{ lineId: "ln_b1", title: "出口保温杯", supplierSkuCode: "SKU-HN-09", quantity: 10 }],
      quantities: { ln_b1: 10 },
      shipped: { ln_b1: 0 },
      pendingAttributionQty: { ln_b1: 0 },
      pendingUnshippedQty: { ln_b1: 0 },
      shippableQty: { ln_b1: 10 },
    }),
  ];
  const supBShipment = [
    makeShipment({
      id: "sh_b_6002",
      orderId: "ord_b_8002",
      dispatchId: "disp_b_2002",
      supplierId: "sup_b",
      carrier: "中通快递",
      trackingNo: "ZT-B-20002",
      quantities: { ln_b1: 4 },
      received: { ln_b1: 0 },
    }),
  ];

  let supADispatchCall = 0;
  let staleSupARefreshDeferred = null;
  let supBDispatchDeferred = null;

  const fetchMock = t.mock.method(globalThis, "fetch", (url) => {
    const u = String(url);
    if (u.includes("view=dispatches") && u.includes("supplierId=sup_a")) {
      supADispatchCall += 1;
      if (supADispatchCall === 1) {
        return Promise.resolve(jsonResponse({ items: supADispatchInitial, nextCursor: "cur_a_1" }));
      }
      staleSupARefreshDeferred = makeDeferred();
      return staleSupARefreshDeferred.promise;
    }
    if (u.includes("view=shipments") && u.includes("supplierId=sup_a")) {
      return Promise.resolve(jsonResponse({ items: supAShipmentInitial, nextCursor: null }));
    }
    if (u.includes("view=dispatches") && u.includes("supplierId=sup_b")) {
      supBDispatchDeferred = makeDeferred();
      return supBDispatchDeferred.promise;
    }
    if (u.includes("view=shipments") && u.includes("supplierId=sup_b")) {
      return Promise.resolve(jsonResponse({ items: supBShipment, nextCursor: null }));
    }
    return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
  });

  t.after(() => {
    liveMock.mock.restore();
    healthMock.mock.restore();
    fetchMock.mock.restore();
  });

  await act(async () => {
    root.render(
      React.createElement(SupplierPortalPage, {
        liveUser: makeLiveUser(),
        availableWorkspaces: ["supplier", "merchant"],
        onWorkspaceChange: () => {},
        onNotify: () => {},
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  assert.ok(container.textContent.includes("华东收件人甲"), "initial supplier A dispatch must render");
  assert.ok(container.textContent.includes("加厚收纳箱"));

  // Open ship modal on supplier A and enter a tracking number
  const shipBtn = findButton("录单发货");
  assert.ok(shipBtn, "ship CTA must exist for supplier A pending dispatch");
  await act(async () => {
    reactPropsOf(shipBtn).onClick();
  });
  assert.equal(findAll((n) => n.getAttribute("role") === "dialog").length, 1, "ship modal must open");

  // Trigger a refresh on supplier A (slow in-flight response)
  const refreshBtn = findButton("刷新派单");
  assert.ok(refreshBtn);
  await act(async () => {
    reactPropsOf(refreshBtn).onClick();
    await Promise.resolve();
  });
  assert.ok(staleSupARefreshDeferred, "slow supplier A refresh must be in-flight");

  // Switch supplier A -> supplier B BEFORE supplier A refresh resolves
  const supplierSelect = container
    .querySelectorAll("select")
    .find((s) => reactPropsOf(s)?.["aria-label"] === "选择代发供应商");
  assert.ok(supplierSelect, "supplier selector must exist");
  await act(async () => {
    reactPropsOf(supplierSelect).onChange({ target: { value: "sup_b" } });
    await Promise.resolve();
  });

  // Immediately after switch (before sup_b resolves): sup_a data and open modal MUST be cleared
  assert.equal(
    container.textContent.includes("华东收件人甲"),
    false,
    "supplier A dispatch must be cleared immediately on supplier switch",
  );
  assert.equal(
    findAll((n) => n.getAttribute("role") === "dialog").length,
    0,
    "open ship modal must be closed immediately on supplier switch",
  );

  // Now resolve supplier B first, THEN resolve the stale supplier A response out of order
  await act(async () => {
    supBDispatchDeferred.resolve(jsonResponse({ items: supBDispatch, nextCursor: null }));
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.ok(container.textContent.includes("华南收件人乙"), "supplier B dispatch must render");
  assert.ok(container.textContent.includes("出口保温杯"));

  await act(async () => {
    staleSupARefreshDeferred.resolve(jsonResponse({ items: supADispatchInitial, nextCursor: null }));
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(
    container.textContent.includes("华东收件人甲"),
    false,
    "stale supplier A response resolving after switch must NOT overwrite supplier B view",
  );
  assert.ok(
    container.textContent.includes("华南收件人乙"),
    "supplier B data must remain intact after stale supplier A response drops",
  );
});

test("SupplierPortalPage dispatches/shipments tabs, filters, ship modal & correct-tracking modal contracts", async (t) => {
  const { act, root, container, reactPropsOf, findAll, findButton } = createMinimalReactDom(t);
  const liveMock = t.mock.method(api, "isLive", () => true);
  const healthMock = t.mock.method(api, "health", async () => ({
    waybillConfigured: true,
    waybillProvider: "SIMULATOR",
  }));

  const dispatches = [
    makeDispatch({ id: "disp_p1", state: "PENDING", receiver: "待发客户" }),
    makeDispatch({
      id: "disp_part",
      orderId: "ord_part",
      state: "PARTIALLY_SHIPPED",
      receiver: "部分客户",
      shipped: { ln_1: 8 },
      shippableQty: { ln_1: 12 },
    }),
    makeDispatch({
      id: "disp_done",
      orderId: "ord_done",
      state: "SHIPPED",
      receiver: "完结客户",
      shipped: { ln_1: 20 },
      shippableQty: { ln_1: 0 },
    }),
    makeDispatch({
      id: "disp_cancel",
      orderId: "ord_cancel",
      state: "CANCELLED",
      receiver: "退款客户",
      shippableQty: { ln_1: 0 },
    }),
  ];
  const shipments = [
    makeShipment({
      id: "sh_editable",
      trackingNo: "SF-EDIT-1",
      trackingCorrectionCount: 0,
      received: { ln_1: 0 },
    }),
    makeShipment({
      id: "sh_received",
      trackingNo: "SF-RECV-2",
      trackingCorrectionCount: 0,
      received: { ln_1: 5 },
    }),
    makeShipment({
      id: "sh_corrected",
      trackingNo: "SF-CORR-3",
      previousTrackingNo: "SF-OLD-3",
      trackingCorrectionCount: 1,
      received: { ln_1: 0 },
    }),
  ];

  const fetchMock = t.mock.method(globalThis, "fetch", (url) => {
    const u = String(url);
    if (u.includes("view=dispatches")) {
      return Promise.resolve(jsonResponse({ items: dispatches, nextCursor: null }));
    }
    if (u.includes("view=shipments")) {
      return Promise.resolve(jsonResponse({ items: shipments, nextCursor: null }));
    }
    return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
  });

  const commandCalls = [];
  const cmdMock = t.mock.method(api, "runCommand", async (name, payload) => {
    commandCalls.push({ name, payload });
    return {};
  });
  const notices = [];

  t.after(() => {
    liveMock.mock.restore();
    healthMock.mock.restore();
    fetchMock.mock.restore();
    cmdMock.mock.restore();
  });

  await act(async () => {
    root.render(
      React.createElement(SupplierPortalPage, {
        liveUser: makeLiveUser(),
        availableWorkspaces: ["supplier"],
        onWorkspaceChange: () => {},
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  const text = container.textContent;
  assert.ok(text.includes("待发客户") && text.includes("部分客户") && text.includes("完结客户") && text.includes("退款客户"));
  assert.ok(text.includes("继续发货") && text.includes("录单发货") && text.includes("已发完") && text.includes("已取消（退款）"));
  assert.ok(text.includes("已发 0 / 应发 20 · 已付待核实 2 （可能占未发 1） · 安全可发 19"));

  // Filter by PARTIAL via select
  const filterSelect = container
    .querySelectorAll("select")
    .find((s) => reactPropsOf(s)?.["aria-label"] === "筛选派单状态");
  assert.ok(filterSelect);
  await act(async () => {
    reactPropsOf(filterSelect).onChange({ target: { value: "PARTIAL" } });
  });
  assert.ok(container.textContent.includes("部分客户"));
  assert.equal(container.textContent.includes("待发客户"), false);

  // Reset filter
  const resetBtn = findButton("重置筛选");
  assert.ok(resetBtn);
  await act(async () => {
    reactPropsOf(resetBtn).onClick();
  });
  assert.ok(container.textContent.includes("待发客户"));

  // Open ship modal, test dirty-close confirmation, then submit dispatch.ship
  await act(async () => {
    reactPropsOf(findButton("录单发货")).onClick();
  });
  const trackInput = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  assert.ok(trackInput);
  await act(async () => {
    reactPropsOf(trackInput).onChange({ target: { value: "SF-NEW-8888" } });
  });
  // Clicking cancel while dirty triggers inline confirm instead of immediate close
  await act(async () => {
    reactPropsOf(findButton("取消")).onClick();
  });
  assert.ok(container.textContent.includes("运单号尚未提交发货"));
  await act(async () => {
    reactPropsOf(findButton("继续填写")).onClick();
  });
  assert.equal(container.textContent.includes("运单号尚未提交发货"), false);

  // Submit form -> fires exact dispatch.ship command
  const shipForm = container.querySelectorAll("form")[0];
  assert.ok(shipForm);
  await act(async () => {
    await reactPropsOf(shipForm).onSubmit({ preventDefault: () => {} });
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(commandCalls.length, 1);
  assert.equal(commandCalls[0].name, "dispatch.ship");
  assert.deepEqual(commandCalls[0].payload, {
    dispatchId: "disp_p1",
    carrier: "顺丰速运",
    carrierCode: "SF",
    trackingNo: "SF-NEW-8888",
    quantities: { ln_1: 19 },
  });
  assert.equal(findAll((n) => n.getAttribute("role") === "dialog").length, 0);

  // Switch to shipments tab -> verify correction gates and submit shipment.correctTracking
  const shipmentsTabBtn = container
    .querySelectorAll("button")
    .find((b) => b.textContent.includes("已发包裹"));
  assert.ok(shipmentsTabBtn);
  await act(async () => {
    reactPropsOf(shipmentsTabBtn).onClick();
  });
  const shipTabText = container.textContent;
  assert.ok(shipTabText.includes("SF-EDIT-1"));
  assert.ok(shipTabText.includes("买家已签收"));
  assert.ok(shipTabText.includes("已更正过单号"));
  assert.ok(shipTabText.includes("更正前原单号：SF-OLD-3"));

  await act(async () => {
    reactPropsOf(findButton("更正单号")).onClick();
  });
  const modalInputs = findAll((n) => n.tagName === "INPUT" || n.tagName === "TEXTAREA");
  const corrTrackInput = modalInputs.find((n) => n.tagName === "INPUT" && reactPropsOf(n)?.["data-autofocus"] === "true");
  const corrReasonArea = modalInputs.find((n) => n.tagName === "TEXTAREA");
  assert.ok(corrTrackInput && corrReasonArea);
  await act(async () => {
    reactPropsOf(corrTrackInput).onChange({ target: { value: "SF-FIXED-999" } });
  });
  await act(async () => {
    reactPropsOf(corrReasonArea).onChange({ target: { value: "面单破损重打" } });
  });
  const corrForm = container.querySelectorAll("form")[0];
  await act(async () => {
    await reactPropsOf(corrForm).onSubmit({ preventDefault: () => {} });
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(commandCalls.length, 2);
  assert.equal(commandCalls[1].name, "shipment.correctTracking");
  assert.deepEqual(commandCalls[1].payload, {
    shipmentId: "sh_editable",
    carrier: "顺丰速运",
    carrierCode: "SF",
    trackingNo: "SF-FIXED-999",
    reason: "面单破损重打",
  });
});

test("SupplierPortalPage cross-tenant write guards: blocks stale supplier refetch after switch, isolates waybill responses, enforces double-submit mutex and rejects fractional quantities", async (t) => {
  const { act, root, container, reactPropsOf, findButton } = createMinimalReactDom(t);
  const liveMock = t.mock.method(api, "isLive", () => true);
  const healthMock = t.mock.method(api, "health", async () => ({
    waybillConfigured: true,
    waybillProvider: "SIMULATOR",
  }));

  const supADisp = [makeDispatch({ id: "disp_a_race", receiver: "华东收件人甲" })];
  const supBDisp = [
    makeDispatch({
      id: "disp_b_race",
      orderId: "ord_b_race",
      supplierId: "sup_b",
      receiver: "华南收件人乙",
      lines: [{ lineId: "ln_b1", title: "出口保温杯", quantity: 10 }],
      quantities: { ln_b1: 10 },
      shipped: { ln_b1: 0 },
      shippableQty: { ln_b1: 10 },
    }),
  ];

  let switchedToB = false;
  let supAFetchesAfterSwitchToB = 0;
  const fetchMock = t.mock.method(globalThis, "fetch", (url) => {
    const u = String(url);
    if (u.includes("supplierId=sup_a")) {
      if (switchedToB) supAFetchesAfterSwitchToB += 1;
      if (u.includes("view=dispatches")) return Promise.resolve(jsonResponse({ items: supADisp, nextCursor: null }));
      return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
    }
    if (u.includes("supplierId=sup_b")) {
      if (u.includes("view=dispatches")) return Promise.resolve(jsonResponse({ items: supBDisp, nextCursor: null }));
      return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
    }
    return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
  });

  const shipCmds = [];
  let pendingShipDeferred = null;
  const cmdMock = t.mock.method(api, "runCommand", (name, payload) => {
    shipCmds.push({ name, payload });
    if (payload.trackingNo === "SF-A-INFLIGHT" || payload.trackingNo === "SF-DOUBLE-CLICK") {
      pendingShipDeferred = makeDeferred();
      return pendingShipDeferred.promise;
    }
    return Promise.resolve({});
  });

  let pendingWaybillDeferred = null;
  const wbMock = t.mock.method(api, "issueWaybill", () => {
    pendingWaybillDeferred = makeDeferred();
    return pendingWaybillDeferred.promise;
  });

  const notices = [];
  t.after(() => {
    liveMock.mock.restore();
    healthMock.mock.restore();
    fetchMock.mock.restore();
    cmdMock.mock.restore();
    wbMock.mock.restore();
  });

  await act(async () => {
    root.render(
      React.createElement(SupplierPortalPage, {
        liveUser: makeLiveUser(),
        availableWorkspaces: ["supplier"],
        onWorkspaceChange: () => {},
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  // 1. P0: Submit dispatch.ship on sup_a, switch to sup_b mid-flight, resolve sup_a -> MUST NOT refetch sup_a or overwrite sup_b screen
  await act(async () => {
    reactPropsOf(findButton("录单发货")).onClick();
  });
  const trackInputA = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  await act(async () => {
    reactPropsOf(trackInputA).onChange({ target: { value: "SF-A-INFLIGHT" } });
  });
  let supAShipPromise;
  await act(async () => {
    supAShipPromise = reactPropsOf(container.querySelectorAll("form")[0]).onSubmit({ preventDefault: () => {} });
    await Promise.resolve();
  });
  assert.ok(pendingShipDeferred, "sup_a ship command must be in-flight");

  const supplierSelect = container
    .querySelectorAll("select")
    .find((s) => reactPropsOf(s)?.["aria-label"] === "选择代发供应商");
  switchedToB = true;
  await act(async () => {
    reactPropsOf(supplierSelect).onChange({ target: { value: "sup_b" } });
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.ok(container.textContent.includes("华南收件人乙"), "supplier B data must render after switch");

  const supADeferred = pendingShipDeferred;
  await act(async () => {
    supADeferred.resolve({});
    await supAShipPromise;
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(
    supAFetchesAfterSwitchToB,
    0,
    "stale sup_a ship completion must NOT invoke stale loadPortalData() for sup_a",
  );
  assert.equal(
    container.textContent.includes("华东收件人甲"),
    false,
    "supplier B view must NOT be contaminated by supplier A data after in-flight ship settles",
  );
  assert.equal(
    notices.filter((n) => n.text.includes("代发包裹已成功录入并发货")).length,
    0,
    "stale sup_a ship completion must NOT emit success toast after switching to sup_b",
  );

  // 2. Cross-op mutex (waybill in-flight blocks ship) + waybill cross-supplier isolation
  await act(async () => {
    reactPropsOf(findButton("录单发货")).onClick();
  });
  const trackInputB = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  await act(async () => {
    reactPropsOf(trackInputB).onChange({ target: { value: "SF-B-STALE" } });
  });
  const wbBtnB = container.querySelectorAll("button").find((b) => b.textContent.includes("电子面单"));
  assert.ok(wbBtnB, "waybill button must exist in ship modal");
  const countBeforeWbRace = shipCmds.length;
  let wbPromiseB;
  await act(async () => {
    wbPromiseB = reactPropsOf(wbBtnB).onClick();
    await reactPropsOf(container.querySelectorAll("form")[0]).onSubmit({ preventDefault: () => {} });
  });
  assert.equal(
    shipCmds.length,
    countBeforeWbRace,
    "submitShip must be blocked while issueWaybill is in-flight",
  );

  // Switch back to sup_a and open sup_a ship modal, then resolve sup_b's waybill -> MUST NOT leak into sup_a modal
  switchedToB = false;
  await act(async () => {
    reactPropsOf(supplierSelect).onChange({ target: { value: "sup_a" } });
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    reactPropsOf(findButton("录单发货")).onClick();
  });
  await act(async () => {
    pendingWaybillDeferred.resolve({ trackingNo: "WB-LEAK-FROM-B", provider: "SIMULATOR" });
    await wbPromiseB;
  });
  const trackInputAAgain = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  assert.equal(
    reactPropsOf(trackInputAAgain).value,
    "",
    "delayed sup_b waybill response must NOT populate sup_a trackingNo input",
  );

  // 3. Same-frame double submit on dispatch.ship must fire ONLY once
  await act(async () => {
    reactPropsOf(trackInputAAgain).onChange({ target: { value: "SF-DOUBLE-CLICK" } });
  });
  const countBeforeDouble = shipCmds.length;
  const shipForm = container.querySelectorAll("form")[0];
  let d1;
  let d2;
  await act(async () => {
    d1 = reactPropsOf(shipForm).onSubmit({ preventDefault: () => {} });
    d2 = reactPropsOf(shipForm).onSubmit({ preventDefault: () => {} });
    await Promise.resolve();
  });
  assert.equal(
    shipCmds.length - countBeforeDouble,
    1,
    "same-frame double submit of dispatch.ship must be blocked by synchronous ref mutex",
  );
  act(() => root.unmount());
  await act(async () => {
    pendingShipDeferred.resolve({});
    await Promise.all([d1, d2]);
  });

  // 4. Non-integer / negative quantities in multi-line dispatch must NOT be silently dropped
  const twoLineDispatch = makeDispatch({
    lines: [
      { lineId: "ln_1", title: "收纳箱", quantity: 10 },
      { lineId: "ln_2", title: "保温桶", quantity: 10 },
    ],
    shippableQty: { ln_1: 10, ln_2: 10 },
  });
  assert.ok(
    supplierModel.validateDispatchShipQuantities(twoLineDispatch, { ln_1: "2", ln_2: "1.5" }).error,
    "fractional ship quantity must be rejected instead of silently dropped",
  );
  assert.ok(
    supplierModel.validateDispatchShipQuantities(twoLineDispatch, { ln_1: "2", ln_2: "-1" }).error,
    "negative ship quantity must be rejected instead of silently dropped",
  );
});

test("SupplierPortalPage waybill close/reopen lifecycle: closing modal mid-waybill does not deadlock sibling dispatch and abandoned waybill cannot overwrite reopened dispatch", async (t) => {
  const { act, root, container, reactPropsOf, findButton } = createMinimalReactDom(t);
  const liveMock = t.mock.method(api, "isLive", () => true);
  const healthMock = t.mock.method(api, "health", async () => ({
    waybillConfigured: true,
    waybillProvider: "SIMULATOR",
  }));

  const dispatches = [
    makeDispatch({ id: "dsp_1", orderId: "ord_1", receiver: "客户一" }),
    makeDispatch({ id: "dsp_2", orderId: "ord_2", receiver: "客户二" }),
  ];
  const fetchMock = t.mock.method(globalThis, "fetch", (url) => {
    const u = String(url);
    if (u.includes("view=dispatches")) return Promise.resolve(jsonResponse({ items: dispatches, nextCursor: null }));
    return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
  });

  const waybillDeferreds = [];
  const wbMock = t.mock.method(api, "issueWaybill", () => {
    const d = makeDeferred();
    waybillDeferreds.push(d);
    return d.promise;
  });
  const shipCmds = [];
  const cmdMock = t.mock.method(api, "runCommand", async (name, payload) => {
    shipCmds.push({ name, payload });
    return {};
  });
  const notices = [];

  t.after(() => {
    liveMock.mock.restore();
    healthMock.mock.restore();
    fetchMock.mock.restore();
    wbMock.mock.restore();
    cmdMock.mock.restore();
  });

  await act(async () => {
    root.render(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(SupplierPortalPage, {
          liveUser: makeLiveUser(),
          availableWorkspaces: ["supplier"],
          onWorkspaceChange: () => {},
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      ),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  const shipBtns = container.querySelectorAll("button").filter((b) => b.textContent.trim() === "录单发货");
  assert.equal(shipBtns.length, 2);

  // 1. Open dsp_1, start slow issueWaybill, close modal via "取消", reopen dsp_1 and manually type trackingNo
  await act(async () => {
    reactPropsOf(shipBtns[0]).onClick();
  });
  let wb1Promise;
  await act(async () => {
    wb1Promise = reactPropsOf(container.querySelectorAll("button").find((b) => b.textContent.includes("电子面单"))).onClick();
    await Promise.resolve();
  });
  assert.equal(waybillDeferreds.length, 1);

  await act(async () => {
    reactPropsOf(findButton("取消")).onClick();
  });
  // Reopen dsp_1 and enter manual tracking number BEFORE abandoned wb1 settles
  await act(async () => {
    reactPropsOf(container.querySelectorAll("button").filter((b) => b.textContent.trim() === "录单发货")[0]).onClick();
  });
  const trackReopened = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  await act(async () => {
    reactPropsOf(trackReopened).onChange({ target: { value: "YT-MANUAL-888" } });
  });
  await act(async () => {
    waybillDeferreds[0].resolve({ trackingNo: "WB-STALE-ABANDONED", provider: "SIMULATOR" });
    await wb1Promise;
  });
  const trackAfterStale = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  assert.equal(
    reactPropsOf(trackAfterStale).value,
    "YT-MANUAL-888",
    "abandoned waybill from closed dsp_1 modal must NOT overwrite reopened dsp_1 manual trackingNo",
  );
  assert.equal(
    notices.filter((n) => n.text.includes("WB-STALE-ABANDONED")).length,
    0,
    "abandoned waybill must NOT emit stale toast",
  );

  // Close dirty dsp_1 modal via discard
  await act(async () => {
    reactPropsOf(findButton("取消")).onClick();
  });
  await act(async () => {
    reactPropsOf(findButton("放弃关闭")).onClick();
  });

  // 2. Open dsp_1, start slow issueWaybill #2, close modal, open sibling dsp_2 -> both issueWaybill and submitShip MUST work (no deadlock!)
  await act(async () => {
    reactPropsOf(container.querySelectorAll("button").filter((b) => b.textContent.trim() === "录单发货")[0]).onClick();
  });
  let wb2Promise;
  await act(async () => {
    wb2Promise = reactPropsOf(container.querySelectorAll("button").find((b) => b.textContent.includes("电子面单"))).onClick();
    await Promise.resolve();
  });
  assert.equal(waybillDeferreds.length, 2);
  await act(async () => {
    reactPropsOf(findButton("取消")).onClick();
  });

  // Open sibling dsp_2 -> verify waybill button works (no deadlock) then close & reopen dsp_2 and submit manual ship
  await act(async () => {
    reactPropsOf(container.querySelectorAll("button").filter((b) => b.textContent.trim() === "录单发货")[1]).onClick();
  });
  let wb3Promise;
  await act(async () => {
    wb3Promise = reactPropsOf(container.querySelectorAll("button").find((b) => b.textContent.includes("电子面单"))).onClick();
    await Promise.resolve();
  });
  assert.equal(waybillDeferreds.length, 3, "sibling dsp_2 issueWaybill must NOT be deadlocked by closed dsp_1 abandoned waybill");
  await act(async () => {
    waybillDeferreds[2].resolve({ trackingNo: "WB-DSP2-OK", provider: "SIMULATOR" });
    await wb3Promise;
  });
  const trackDsp2 = container
    .querySelectorAll("input")
    .find((i) => (reactPropsOf(i)?.placeholder ?? "").includes("粘贴或扫码录入运单号"));
  await act(async () => {
    reactPropsOf(trackDsp2).onChange({ target: { value: "SF-MANUAL-DSP2" } });
  });
  await act(async () => {
    await reactPropsOf(container.querySelectorAll("form")[0]).onSubmit({ preventDefault: () => {} });
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(
    shipCmds.filter((c) => c.payload.dispatchId === "dsp_2").length,
    1,
    "sibling dsp_2 submitShip must NOT be deadlocked by closed dsp_1 abandoned waybill",
  );
  await act(async () => {
    waybillDeferreds[1].resolve({ trackingNo: "WB-STALE-2", provider: "SIMULATOR" });
    await wb2Promise;
  });
});
