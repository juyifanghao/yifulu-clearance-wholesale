import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { act } = React;
const { createRoot } = admin("react-dom/client");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function loadModules() {
  const entry = "virtual:merchant-live-reset-race-test";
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
            name: "merchant-live-reset-race-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${srcRoot}services/api.ts";`,
                  `export { ClearanceLotsPage } from "/@fs/${srcRoot}pages/merchant/ClearanceLotsPage.tsx";`,
                  `export { MerchantAfterSalesPage } from "/@fs/${srcRoot}pages/merchant/MerchantAfterSalesPage.tsx";`,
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

const { api, ClearanceLotsPage, MerchantAfterSalesPage } = await loadModules();

function createMiniDomEnv(t) {
  class MiniNode extends EventTarget {
    constructor(nodeType, ownerDocument) {
      super();
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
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
    insertBefore(child, before) {
      if (!before) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(before);
      child.parentNode = this;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    contains(other) {
      for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
      return false;
    }
    get textContent() {
      return this.nodeType === 3 ? (this.nodeValue ?? "") : this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (val !== "" && val != null) this.appendChild(new MiniText(String(val), this.ownerDocument));
    }
  }
  class MiniText extends MiniNode {
    constructor(text, ownerDocument) { super(3, ownerDocument); this.nodeValue = String(text); }
  }
  class MiniComment extends MiniNode {
    constructor(text, ownerDocument) { super(8, ownerDocument); this.nodeValue = String(text); }
  }
  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
      super(1, ownerDocument);
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.namespaceURI = namespaceURI;
      this.attributes = new Map();
      this.style = {};
      this.hidden = false;
      this.tabIndex = -1;
      this.value = "";
      this.checked = false;
      this.selected = false;
      this.defaultSelected = false;
      this.disabled = false;
      this.className = "";
    }
    get options() {
      const list = [];
      const collect = (node) => {
        for (const ch of node.childNodes) (ch.tagName === "OPTION" ? list.push(ch) : ch.childNodes?.length && collect(ch));
      };
      collect(this);
      return list;
    }
    setAttribute(name, value) {
      const str = String(value);
      this.attributes.set(name, str);
      if (name === "class") this.className = str;
      if (name === "disabled") this.disabled = true;
      if (name === "tabindex") this.tabIndex = Number(str);
    }
    setAttributeNS(_ns, name, value) { this.setAttribute(name, value); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) { this.attributes.delete(name); if (name === "disabled") this.disabled = false; }
    querySelectorAll() { return []; }
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    blur() {}
  }

  const host = new EventTarget();
  Object.assign(host, {
    HTMLElement: MiniElement,
    HTMLIFrameElement: class {},
    Node: MiniNode,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
  });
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
  const savedGlobals = ["window", "document", "HTMLElement", "Node", "sessionStorage", "IS_REACT_ACT_ENVIRONMENT"]
    .map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: MiniElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MiniNode });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => "tok_live_320", setItem: () => {}, removeItem: () => {}, clear: () => {} },
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const root = createRoot(container);
  let mounted = true;
  const unmount = () => { if (mounted) { act(() => root.unmount()); mounted = false; } };
  t.after(() => {
    unmount();
    api.clearSession();
    for (const [k, desc] of savedGlobals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const walk = (node, pred, out = []) => {
    if (node.nodeType === 1 && pred(node)) out.push(node);
    for (const child of node.childNodes) walk(child, pred, out);
    return out;
  };
  const reactProps = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };
  const flush = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const kpiValue = (label) => {
    const btn = walk(container, (el) => el.tagName === "BUTTON" && el.textContent.includes(label))[0];
    assert.ok(btn, `expected KPI button containing "${label}"`);
    return walk(btn, (el) => el.tagName === "B")[0]?.textContent?.trim();
  };
  const hasSkeleton = () => walk(container, (el) => String(el.className).includes("supplier-table-skeleton")).length > 0;
  return { container, root, findAll: (pred) => walk(container, pred), reactProps, flush, kpiValue, hasSkeleton };
}

const makeAccess = (merchantId, permissions) => ({
  kind: "authenticated", scope: "merchant", userId: "usr_m_320", platformRoles: [],
  merchantId, merchantRoles: ["OWNER"], permissions,
});

const makeClearanceListing = ({ id, lotId, merchantId, title, category, state = "PUBLISHED", supplierId = "", onHand = 10, reserved = 2 }) => ({
  id, targetId: lotId, stockId: `stk_${lotId}`, scene: "CLEARANCE", state, version: 1, reviewReason: "",
  publishedAt: "2026-12-01T00:00:00Z", _effectiveState: state, _expired: false, _merchantActive: true,
  _detail: {
    id: lotId, version: 1, merchantId, title, category, saleMode: "PIECE",
    assets: [{ assetRef: "a1", name: title, quantity: 1, unit: "台" }],
    unitOrLotPriceCents: 29900, negotiable: false,
    disclosure: {
      condition: "DISPLAY_SAMPLE", defects: "轻微划痕", manufactureYear: 2025, publicLocation: "深圳总仓",
      images: [], handoverTerms: "自提或物流", afterSalesTerms: "现状交接", policyVersion: "vNext-D-2026",
      ownershipDeclaration: "合法完整处分权",
    },
    deliveryMethods: ["SHIP"], deliveryFeeCents: 0, expiresAt: "2027-12-31T00:00:00Z",
    fulfillmentMode: supplierId ? "SUPPLIER_DROPSHIP" : "COMPANY_WAREHOUSE",
    supplierId, supplierSkuCode: supplierId ? "SUP-SKU-1" : "", supplierCostCents: supplierId ? 18000 : null,
  },
  _inventory: { id: `stk_${lotId}`, version: 1, onHand, reserved, sold: 1 },
});

const makeAfterSales = ({ id, merchantId, orderId, state, version = 0, title = "商用不锈钢货架" }) => ({
  id, version, ownerId: "usr_buyer_1", merchantId, orderId, type: "RETURN_REFUND",
  allocation: { quantities: { line_1: 4 }, cents: { line_1: 48000 }, freightCents: 0 },
  reason: "尺寸不符申请退货", evidenceIds: [], state, decisionReason: "", returnCarrier: "", returnTracking: "",
  createdAt: "2026-12-05T08:00:00Z", reviewDeadline: "2026-12-08T08:00:00Z", timeline: [],
  _order: { id: orderId, totalCents: 48000, delivery: { receiver: "张采购", phone: "13800138000" }, lines: [{ lineId: "line_1", title, quantity: 4 }] },
  _refund: null,
});

test("issue #320 ClearanceLotsPage live mode: products refresh never resets lots/KPIs/metadata/editor, canReadInventory preserves metadata, and merchant switch reloads", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const suspendCalls = [];
  t.mock.method(api, "runCommand", async (name, payload) => {
    if (name === "listing.suspend") {
      suspendCalls.push(payload);
      return { id: payload.listingId, state: "SUSPENDED", version: 2 };
    }
    throw new Error(`unexpected command: ${name}`);
  });

  const listingsByMerchant = {
    m_clr_1: [
      makeClearanceListing({ id: "lst_clr_1", lotId: "lot_clr_1", merchantId: "m_clr_1", title: "一号仓商用展示冷柜", category: "EQUIPMENT", state: "PUBLISHED", supplierId: "sup_1", onHand: 15, reserved: 3 }),
      makeClearanceListing({ id: "lst_clr_2", lotId: "lot_clr_2", merchantId: "m_clr_1", title: "一号仓门店货架尾货", category: "DISPLAY", state: "PENDING_REVIEW", onHand: 5, reserved: 0 }),
    ],
    m_clr_2: [
      makeClearanceListing({ id: "lst_clr_3", lotId: "lot_clr_3", merchantId: "m_clr_2", title: "二号仓清仓冷柜", category: "DISPLAY", state: "PUBLISHED", supplierId: "sup_2", onHand: 8, reserved: 1 }),
    ],
  };

  const fetchCounts = { listings: 0, shops: 0, suppliers: 0 };
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=listings")) {
      fetchCounts.listings += 1;
      const mId = new URL(href, "http://local").searchParams.get("merchantId") || "m_clr_1";
      return Response.json({ data: { items: listingsByMerchant[mId] ?? [], nextCursor: null } });
    }
    if (href.includes("/api/categories?scene=CLEARANCE")) {
      return Response.json([
        { code: "EQUIPMENT", name: "商用设备", scenes: ["CLEARANCE"], enabled: true },
        { code: "DISPLAY", name: "展示陈列", scenes: ["CLEARANCE"], enabled: true },
        { code: "UNAPPROVED", name: "未准入类目", scenes: ["CLEARANCE"], enabled: true },
      ]);
    }
    if (href.includes("/api/shops/m_clr_1")) {
      fetchCounts.shops += 1;
      return Response.json({ merchantId: "m_clr_1", shopName: "一号清仓店", categories: ["EQUIPMENT"] });
    }
    if (href.includes("/api/shops/m_clr_2")) {
      fetchCounts.shops += 1;
      return Response.json({ merchantId: "m_clr_2", shopName: "二号清仓店", categories: ["DISPLAY"] });
    }
    if (href.includes("view=suppliers")) {
      fetchCounts.suppliers += 1;
      const mId = new URL(href, "http://local").searchParams.get("merchantId") || "m_clr_1";
      const items = mId === "m_clr_1"
        ? [{ id: "sup_1", version: 1, merchantId: "m_clr_1", name: "华南代发一厂", state: "ACTIVE", memberUserIds: [] }]
        : [{ id: "sup_2", version: 1, merchantId: "m_clr_2", name: "华东代发二厂", state: "ACTIVE", memberUserIds: [] }];
      return Response.json({ data: { items, nextCursor: null } });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  const fullPerms = ["merchant.clearance.create", "merchant.clearance.edit", "merchant.inventory.read", "merchant.inventory.adjust"];
  let currentProps = { merchantId: "m_clr_1", merchantState: "ACTIVE", products: [], access: makeAccess("m_clr_1", fullPerms), onNotify: () => {} };
  const makeProductStub = (id, merchantId, status) => ({
    id, title: "父级刷新占位", mode: "clearance", category: "EQUIPMENT", merchantName: "一号清仓店",
    merchantId, price: 299, stock: 12, sold: 1, updatedAt: "2026-12-06", cover: "清", accent: "orange", status,
  });
  const renderPage = (patch = {}) => {
    currentProps = { ...currentProps, ...patch };
    act(() => dom.root.render(React.createElement(ClearanceLotsPage, currentProps)));
  };
  currentProps.onRefreshProducts = async () => {
    currentProps = { ...currentProps, products: [makeProductStub(`prd_ref_${Date.now()}`, currentProps.merchantId, "SUSPENDED")] };
    dom.root.render(React.createElement(ClearanceLotsPage, currentProps));
  };

  renderPage();
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false, "initial live load must clear loading skeleton");
  assert.equal(dom.kpiValue("全部清仓批次"), "2");
  assert.equal(dom.kpiValue("在售中"), "1");
  assert.equal(dom.kpiValue("待平台审核"), "1");
  assert.equal(dom.kpiValue("当前可售库存"), "17");
  assert.ok(dom.container.textContent.includes("一号仓商用展示冷柜"));
  assert.ok(dom.container.textContent.includes("代发 · 华南代发一厂"), "suppliers must load");

  // Open edit drawer (editingLot !== null), then refresh products prop with a new array reference
  const editBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "编辑")[0];
  act(() => dom.reactProps(editBtn).onClick({ stopPropagation() {} }));
  assert.ok(dom.container.textContent.includes("编辑清仓批次"));

  const countsBeforeRefresh = { ...fetchCounts };
  renderPage({ products: [makeProductStub("prd_new_ref_1", "m_clr_1", "PUBLISHED")] });
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false, "products refresh in live mode must NOT deadlock loading=true");
  assert.equal(dom.kpiValue("全部清仓批次"), "2", "KPIs must NOT drop to 0");
  assert.ok(dom.container.textContent.includes("一号仓商用展示冷柜"), "lots must NOT be cleared");
  assert.ok(dom.container.textContent.includes("代发 · 华南代发一厂"), "suppliers must NOT be wiped");
  assert.ok(dom.container.textContent.includes("编辑清仓批次"), "editingLot drawer must NOT close");
  assert.deepEqual(fetchCounts, countsBeforeRefresh, "products ref change must not trigger spurious live refetches");

  // Verify approvedCategories survived (create drawer only lists EQUIPMENT)
  const closeEditBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "关闭")[0];
  act(() => dom.reactProps(closeEditBtn).onClick());
  const createBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.includes("发布清仓批次"))[0];
  act(() => dom.reactProps(createBtn).onClick());
  const createCategoryCodes = () =>
    dom.findAll((el) => el.tagName === "OPTION" && ["EQUIPMENT", "DISPLAY", "UNAPPROVED"].includes(el.getAttribute("value")))
      .map((opt) => opt.getAttribute("value"));
  assert.deepEqual(createCategoryCodes(), ["EQUIPMENT"], "approvedCategories must survive products refresh");
  const closeCreateBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "取消")[0];
  act(() => dom.reactProps(closeCreateBtn).onClick());

  // Real write callback (handleSuspend) -> awaits onRefreshProducts() -> brand-new products array ref
  const suspendBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "下架")[0];
  await act(async () => {
    dom.reactProps(suspendBtn).onClick({ stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(suspendCalls.length, 1);
  assert.equal(dom.hasSkeleton(), false, "write + onRefreshProducts must NOT hang in loading skeleton");
  assert.equal(dom.kpiValue("全部清仓批次"), "2");
  assert.equal(dom.kpiValue("在售中"), "0");
  assert.ok(dom.container.textContent.includes("已下架"));
  assert.ok(dom.container.textContent.includes("代发 · 华南代发一厂"));

  // Toggle canReadInventory on the same merchantId: lots reload, suppliers & approvedCategories stay intact
  renderPage({ access: makeAccess("m_clr_1", ["merchant.clearance.create", "merchant.clearance.edit"]) });
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.equal(dom.kpiValue("当前可售库存"), "—");
  assert.ok(dom.container.textContent.includes("代发 · 华南代发一厂"), "canReadInventory toggle must NOT wipe suppliers");
  act(() => dom.reactProps(createBtn).onClick());
  assert.deepEqual(createCategoryCodes(), ["EQUIPMENT"], "canReadInventory toggle must NOT wipe approvedCategories");

  // Switch merchantId -> resets drawer/state and loads m_clr_2 cleanly
  renderPage({ merchantId: "m_clr_2", access: makeAccess("m_clr_2", fullPerms) });
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.equal(dom.kpiValue("全部清仓批次"), "1");
  assert.ok(dom.container.textContent.includes("二号仓清仓冷柜"));
  assert.ok(dom.container.textContent.includes("代发 · 华东代发二厂"));
  assert.ok(!dom.container.textContent.includes("一号仓商用展示冷柜"));
  assert.equal(dom.findAll((el) => el.tagName === "ASIDE").length, 0, "merchant switch must close open drawer");
});

test("issue #320 ClearanceLotsPage mock mode: updating products prop still refreshes rendered mock lots", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => false);
  const mockA = { id: "mock_lot_a", title: "模拟清仓货架A", mode: "clearance", category: "EQUIPMENT", merchantName: "演示商行", merchantId: "m_mock_1", price: 199, stock: 6, sold: 0, updatedAt: "2026-12-06", cover: "清", accent: "orange", status: "PUBLISHED" };
  const mockB = { ...mockA, id: "mock_lot_b", title: "模拟清仓货架B" };
  const access = makeAccess("m_mock_1", ["merchant.inventory.read"]);

  act(() => dom.root.render(React.createElement(ClearanceLotsPage, { merchantId: "m_mock_1", products: [mockA], access, onNotify: () => {} })));
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.ok(dom.container.textContent.includes("模拟清仓货架A"));
  assert.ok(dom.container.textContent.includes("已加载 1 个清仓批次"));

  act(() => dom.root.render(React.createElement(ClearanceLotsPage, { merchantId: "m_mock_1", products: [mockA, mockB], access, onNotify: () => {} })));
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.ok(dom.container.textContent.includes("模拟清仓货架B"));
  assert.ok(dom.container.textContent.includes("已加载 2 个清仓批次"));
});

test("issue #320 MerchantAfterSalesPage live mode: write + fallbackItems refresh never resets cases/KPIs/storefront/drawer, while merchant switch reloads", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  let m1State = "APPLIED";
  let m1Version = 0;
  const reviewCalls = [];
  t.mock.method(api, "runCommand", async (name, payload) => {
    if (name === "aftersales.review") {
      reviewCalls.push(payload);
      m1State = "RETURN_REQUIRED";
      m1Version = 1;
      return { id: payload.afterSalesId, state: m1State, version: m1Version };
    }
    throw new Error(`unexpected command: ${name}`);
  });

  const fetchCounts = { aftersales: 0, shops: 0 };
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=aftersales")) {
      fetchCounts.aftersales += 1;
      const mId = new URL(href, "http://local").searchParams.get("merchantId") || "m_as_1";
      const items = mId === "m_as_1"
        ? [makeAfterSales({ id: "as_live_1", merchantId: "m_as_1", orderId: "ord_as_1", state: m1State, version: m1Version })]
        : [makeAfterSales({ id: "as_live_2", merchantId: "m_as_2", orderId: "ord_as_2", state: "APPLIED", title: "二号仓售后设备" })];
      return Response.json({ data: { items, nextCursor: null } });
    }
    if (href.includes("/api/shops/m_as_1")) {
      fetchCounts.shops += 1;
      return Response.json({ merchantId: "m_as_1", shopName: "赣南源头仓", servicePhone: "400-111-2222", pickupAddress: "赣州市章贡区退货仓8号", categories: ["EQUIPMENT"] });
    }
    if (href.includes("/api/shops/m_as_2")) {
      fetchCounts.shops += 1;
      return Response.json({ merchantId: "m_as_2", shopName: "华东二号退货仓", servicePhone: "400-333-4444", pickupAddress: "杭州市萧山区退货点2号", categories: ["DISPLAY"] });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  const perms = ["merchant.aftersales.review", "merchant.refund.request"];
  let currentProps = { merchantId: "m_as_1", fallbackItems: [], access: makeAccess("m_as_1", perms), onNotify: () => {} };
  const renderPage = (patch = {}) => {
    currentProps = { ...currentProps, ...patch };
    act(() => dom.root.render(React.createElement(MerchantAfterSalesPage, currentProps)));
  };
  currentProps.onRefreshAfterSales = async () => {
    currentProps = {
      ...currentProps,
      fallbackItems: [{ id: "as_live_1", order: "ord_as_1", buyer: "张采购", item: "商用不锈钢货架 × 4", amount: 480, reason: "尺寸不符申请退货", status: "处理中", time: "2026-12-05" }],
    };
    dom.root.render(React.createElement(MerchantAfterSalesPage, currentProps));
  };

  renderPage();
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.equal(dom.kpiValue("全部售后单"), "1");
  assert.equal(dom.kpiValue("待初审 / 仲裁"), "1");
  assert.ok(dom.container.textContent.includes("商用不锈钢货架 × 4"));

  const openBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "处理售后")[0];
  act(() => dom.reactProps(openBtn).onClick({ stopPropagation() {} }));
  assert.ok(dom.container.textContent.includes("赣南源头仓 · 400-111-2222 · 赣州市章贡区退货仓8号"), "storefront must load");

  // Real write action -> reload() -> onRefreshAfterSales() -> new fallbackItems array ref
  const approveReturnBtn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "同意退货申请")[0];
  await act(async () => {
    dom.reactProps(approveReturnBtn).onClick();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(reviewCalls.length, 1);
  assert.equal(dom.hasSkeleton(), false, "write + fallbackItems refresh must NOT hang on skeleton");
  assert.equal(dom.kpiValue("全部售后单"), "1", "KPIs must NOT drop to 0");
  assert.equal(dom.kpiValue("退货处理中"), "1");
  assert.ok(dom.container.textContent.includes("已加载 1 条售后工单"));
  assert.ok(dom.container.textContent.includes("待买家寄回退货"), "drawer must stay open with updated state");
  assert.ok(dom.container.textContent.includes("赣南源头仓 · 400-111-2222 · 赣州市章贡区退货仓8号"), "storefront must NOT be wiped");

  const countsAfterWrite = { ...fetchCounts };
  renderPage({ fallbackItems: [{ ...currentProps.fallbackItems[0] }] });
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.equal(dom.kpiValue("全部售后单"), "1");
  assert.deepEqual(fetchCounts, countsAfterWrite, "fallbackItems ref change must not trigger spurious live refetches");

  // Switch merchantId -> closes drawer, resets state & storefront, reloads m_as_2
  renderPage({ merchantId: "m_as_2", access: makeAccess("m_as_2", perms) });
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.equal(dom.findAll((el) => el.tagName === "ASIDE").length, 0, "merchant switch must close drawer");
  assert.ok(dom.container.textContent.includes("二号仓售后设备 × 4"));
  assert.ok(!dom.container.textContent.includes("商用不锈钢货架 × 4"));

  const openM2Btn = dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "处理售后")[0];
  act(() => dom.reactProps(openM2Btn).onClick({ stopPropagation() {} }));
  assert.ok(dom.container.textContent.includes("华东二号退货仓 · 400-333-4444 · 杭州市萧山区退货点2号"));
});

test("issue #320 MerchantAfterSalesPage mock mode: updating fallbackItems prop still updates rendered mock cases", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => false);
  const itemA = { id: "mock_as_1", order: "ORD-MOCK-1", buyer: "模拟买家A", item: "模拟售后商品A × 2", amount: 120, reason: "破损申请退款", status: "待处理", time: "2026-12-06" };
  const itemB = { ...itemA, id: "mock_as_2", order: "ORD-MOCK-2", item: "模拟售后商品B × 5" };
  const access = makeAccess("m_mock_1", ["merchant.aftersales.review"]);

  act(() => dom.root.render(React.createElement(MerchantAfterSalesPage, { merchantId: "m_mock_1", fallbackItems: [itemA], access, onNotify: () => {} })));
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.ok(dom.container.textContent.includes("模拟售后商品A × 2"));
  assert.ok(dom.container.textContent.includes("已加载 1 条售后工单"));

  act(() => dom.root.render(React.createElement(MerchantAfterSalesPage, { merchantId: "m_mock_1", fallbackItems: [itemA, itemB], access, onNotify: () => {} })));
  await dom.flush();
  assert.equal(dom.hasSkeleton(), false);
  assert.ok(dom.container.textContent.includes("模拟售后商品B × 5"));
  assert.ok(dom.container.textContent.includes("已加载 2 条售后工单"));
});
