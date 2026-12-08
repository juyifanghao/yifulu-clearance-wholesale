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
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

const srcRoot = new URL("../../clients/admin-web/src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function flushUi(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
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
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
  }
  get nodeValue() {
    return this._nodeValue;
  }
  set nodeValue(v) {
    this._nodeValue = v == null ? "" : String(v);
  }
  get data() {
    return this._nodeValue;
  }
  set data(v) {
    this._nodeValue = v == null ? "" : String(v);
  }
  get textContent() {
    if (this.nodeType === 3) return this._nodeValue;
    if (this.nodeType === 8) return "";
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this._nodeValue = v == null ? "" : String(v);
      return;
    }
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v != null && String(v) !== "") {
      this.appendChild(this.ownerDocument.createTextNode(String(v)));
    }
  }
  appendChild(child) {
    return this.insertBefore(child, null);
  }
  insertBefore(child, refNode) {
    if (child.nodeType === 11) {
      for (const k of [...child.childNodes]) this.insertBefore(k, refNode);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = refNode ? this.childNodes.indexOf(refNode) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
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
  contains(target) {
    let cur = target;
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
    this.tagName = String(tagName).toUpperCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = {};
    this.dataset = {};
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.selected = false;
    this.defaultSelected = false;
    this.tabIndex = 0;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get options() {
    return this.querySelectorAll("option");
  }
  get className() {
    return this.attributes.get("class") ?? "";
  }
  set className(v) {
    this.attributes.set("class", String(v ?? ""));
  }
  setAttribute(name, value) {
    const k = String(name).toLowerCase();
    const s = String(value ?? "");
    this.attributes.set(k, s);
    if (k === "disabled") this.disabled = true;
    if (k === "value") this.value = s;
  }
  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this.attributes.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(String(name).toLowerCase());
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
  querySelectorAll(selector) {
    const wanted = selector.trim().toUpperCase();
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (wanted === "*" || child.tagName === wanted) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

function findButtons(container, textSubstr) {
  return container
    .querySelectorAll("button")
    .filter((btn) => btn.textContent.includes(textSubstr));
}

function findExactButtons(container, exactText) {
  return container
    .querySelectorAll("button")
    .filter((btn) => btn.textContent.trim() === exactText);
}

function findByAria(container, ariaLabel) {
  return container
    .querySelectorAll("*")
    .find((el) => el.getAttribute("aria-label") === ariaLabel);
}

function clickButton(el) {
  const props = getReactProps(el);
  assert.ok(props?.onClick, `按钮缺少 React onClick: ${el.textContent}`);
  assert.equal(
    Boolean(el.disabled || props.disabled),
    false,
    `按钮处于禁用状态，不可点击: ${el.textContent}`,
  );
  props.onClick({
    preventDefault() {},
    stopPropagation() {},
    currentTarget: el,
    target: el,
  });
}

function changeControlValue(el, nextValue) {
  const props = getReactProps(el);
  assert.ok(props?.onChange, `控件缺少 React onChange: ${el.tagName}`);
  el.value = nextValue;
  props.onChange({
    target: { value: nextValue },
    currentTarget: { value: nextValue },
    preventDefault() {},
    stopPropagation() {},
  });
}

function makeLot(overrides = {}) {
  return {
    lotId: "lot_1",
    listingId: "lst_1",
    stockId: "stk_1",
    merchantId: "mer_1",
    title: "门店撤场立式冰柜 500L",
    category: "EQUIPMENT",
    saleMode: "PIECE",
    assets: [
      { assetRef: "AST-1", name: "立式双门冷柜", quantity: 8, unit: "台" },
    ],
    unitOrLotPriceCents: 185000,
    negotiable: true,
    disclosure: {
      condition: "DISPLAY_SAMPLE",
      defects: "轻微划痕",
      manufactureYear: 2024,
      publicLocation: "深圳总仓",
      images: ["ev_1"],
      handoverTerms: "现场点交",
      afterSalesTerms: "按现状交接",
      policyVersion: "vNext-D-2026",
      ownershipDeclaration: "商家承诺对处置物品享有合法完整处分权，无权属争议",
    },
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryFeeCents: 0,
    expiresAt: "2026-12-20T00:00:00.000Z",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    supplierSkuCode: "",
    supplierCostCents: null,
    lotVersion: 1,
    listingState: "PUBLISHED",
    listingVersion: 2,
    reviewReason: "",
    publishedAt: "2026-12-01T00:00:00.000Z",
    hasInventory: true,
    onHand: 10,
    reserved: 2,
    sold: 3,
    inventoryVersion: 1,
    ...overrides,
  };
}

const FULL_ACCESS = {
  kind: "authenticated",
  scope: "merchant",
  userId: "usr_owner",
  merchantId: "mer_1",
  isMerchantOwner: true,
  merchantRoles: ["OWNER"],
  permissions: [
    "merchant.clearance.create",
    "merchant.clearance.edit",
    "merchant.inventory.read",
    "merchant.inventory.adjust",
  ],
};

const READONLY_NO_INVENTORY_ACCESS = {
  kind: "authenticated",
  scope: "merchant",
  userId: "usr_viewer",
  merchantId: "mer_1",
  isMerchantOwner: false,
  merchantRoles: ["VIEWER"],
  permissions: [],
};

const GLOBAL_KEYS = [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "Node",
  "Element",
  "sessionStorage",
  "localStorage",
  "IS_REACT_ACT_ENVIRONMENT",
];

let viteServer;
let runner;
let doc;
let storage;
let savedGlobals;
let originalLiveEnv;
let model;
let ClearanceLotsPage;

describe("P4-6 ClearanceLotsPage 模型纯函数与页面交互权限回归", () => {
  before(async () => {
    originalLiveEnv = process.env.VITE_LIVE_MODE;
    process.env.VITE_LIVE_MODE = "true";
    savedGlobals = GLOBAL_KEYS.map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]);
    storage = new Map();

    doc = Object.assign(new FakeNode(9, null), {
      defaultView: null,
      activeElement: null,
      createElement(tag) {
        return new FakeElement(tag, doc);
      },
      createElementNS(ns, tag) {
        return new FakeElement(tag, doc, ns);
      },
      createTextNode(text) {
        const node = new FakeNode(3, doc);
        node.nodeValue = text;
        return node;
      },
      createComment(text) {
        const node = new FakeNode(8, doc);
        node.nodeValue = text;
        return node;
      },
      createDocumentFragment() {
        return new FakeNode(11, doc);
      },
      querySelectorAll(selector) {
        return doc.body.querySelectorAll(selector);
      },
      querySelector(selector) {
        return doc.body.querySelector(selector);
      },
    });
    doc.ownerDocument = doc;
    doc.documentElement = new FakeElement("html", doc);
    doc.body = new FakeElement("body", doc);
    doc.documentElement.appendChild(doc.body);
    doc.activeElement = doc.body;

    const win = Object.assign(new EventTarget(), {
      document: doc,
      location: { hash: "", pathname: "/", search: "", href: "http://localhost/" },
      history: { pushState() {}, replaceState() {} },
      navigator: { userAgent: "node-test" },
      HTMLIFrameElement: class {},
      HTMLElement: FakeElement,
      Node: FakeNode,
      Element: FakeElement,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: (cb) => globalThis.setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: (id) => globalThis.clearTimeout(id),
    });
    doc.defaultView = win;

    const storageImpl = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      clear: () => storage.clear(),
    };

    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: win });
    Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: doc });
    Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: win.navigator });
    Object.defineProperty(globalThis, "HTMLElement", { configurable: true, writable: true, value: FakeElement });
    Object.defineProperty(globalThis, "Node", { configurable: true, writable: true, value: FakeNode });
    Object.defineProperty(globalThis, "Element", { configurable: true, writable: true, value: FakeElement });
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: storageImpl });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: storageImpl });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    viteServer = await createServer({
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, ws: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
    });
    runner = createServerModuleRunner(viteServer.environments.ssr);

    [model, { ClearanceLotsPage }] = await Promise.all([
      runner.import(srcPath("pages/merchant/clearance/clearanceLotsModel.ts")),
      runner.import(srcPath("pages/merchant/ClearanceLotsPage.tsx")),
    ]);
  });

  after(async () => {
    if (runner) await runner.close();
    if (viteServer) await viteServer.close();
    if (originalLiveEnv === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = originalLiveEnv;
    for (const [k, desc] of savedGlobals ?? []) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  function mountPage(t, element) {
    storage.clear();
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    let mounted = true;
    const unmount = () => {
      if (!mounted) return;
      mounted = false;
      act(() => root.unmount());
      if (container.parentNode) container.parentNode.removeChild(container);
    };
    t.after(unmount);
    act(() => root.render(element));
    return {
      container,
      rerender(nextEl) {
        act(() => root.render(nextEl));
      },
      unmount,
    };
  }

  test("clearanceLotsModel: 状态计数、库存汇总、异常页签优先级与游标去重追加", () => {
    const nowMs = Date.parse("2026-12-10T00:00:00.000Z");
    const lots = [
      makeLot({ lotId: "l_pub", listingState: "PUBLISHED", expiresAt: "2026-12-20T00:00:00.000Z", onHand: 10, reserved: 2 }),
      makeLot({ lotId: "l_exp", listingState: "PUBLISHED", expiresAt: "2026-12-09T23:59:59.000Z", onHand: 4, reserved: 6 }),
      makeLot({ lotId: "l_pen", listingState: "PENDING_REVIEW", expiresAt: "2026-12-20T00:00:00.000Z", hasInventory: false, onHand: 99, reserved: 0 }),
      makeLot({ lotId: "l_sus", listingState: "SUSPENDED", expiresAt: "2026-12-01T00:00:00.000Z", onHand: 5, reserved: 1 }),
      makeLot({ lotId: "l_rej", listingState: "REJECTED", expiresAt: "2026-12-20T00:00:00.000Z", onHand: 3, reserved: 0 }),
    ];

    const counts = model.computeClearanceLotCounts(lots, nowMs);
    assert.deepEqual(counts, {
      all: 5,
      published: 1,
      expired: 1,
      pending: 1,
      suspended: 1,
      rejected: 1,
    });

    assert.equal(model.resolveAbnormalClearanceTab(counts), "expired");
    assert.equal(
      model.resolveAbnormalClearanceTab({ ...counts, expired: 0 }),
      "rejected",
    );
    assert.equal(
      model.resolveAbnormalClearanceTab({ ...counts, expired: 0, rejected: 0 }),
      "suspended",
    );

    const invAllowed = model.computeClearanceInventorySummary(lots, true);
    assert.deepEqual(invAllowed, {
      anyInventoryKnown: true,
      totalAvailableUnits: 8 + 0 + 0 + 4 + 3,
    });
    const invDenied = model.computeClearanceInventorySummary(lots, false);
    assert.equal(invDenied.anyInventoryKnown, false);

    const appended = model.appendUniqueClearanceLots(
      [lots[0], lots[1]],
      [lots[1], lots[2], lots[3]],
    );
    assert.deepEqual(
      appended.map((item) => item.lotId),
      ["l_pub", "l_exp", "l_pen", "l_sus"],
    );

    const suspendedPatch = model.applyClearanceLotSuspendPatch(lots[0]);
    assert.equal(suspendedPatch.listingState, "SUSPENDED");
    assert.equal(suspendedPatch.effectiveState, "SUSPENDED");
    assert.equal(suspendedPatch.listingVersion, lots[0].listingVersion + 1);
    assert.equal(lots[0].listingState, "PUBLISHED", "不得原地篡改入参对象");

    const resubmittedPatch = model.applyClearanceLotResubmitPatch(suspendedPatch);
    assert.equal(resubmittedPatch.listingState, "PENDING_REVIEW");
    assert.equal(resubmittedPatch.reviewReason, "");
    assert.equal(resubmittedPatch.listingVersion, suspendedPatch.listingVersion + 1);
  });

  test("clearanceLotsModel: 多维筛选（状态页签、整批/按件模式、类目/代发厂家/资产名搜索）", () => {
    const nowMs = Date.parse("2026-12-10T00:00:00.000Z");
    const lots = [
      makeLot({
        lotId: "lot_piece",
        title: "商用双门风幕柜",
        category: "EQUIPMENT",
        saleMode: "PIECE",
        fulfillmentMode: "SUPPLIER_DROPSHIP",
        supplierId: "sup_fs",
        assets: [{ assetRef: "A1", name: "压缩机展示柜", quantity: 5, unit: "台" }],
      }),
      makeLot({
        lotId: "lot_pack",
        title: "整店撤场货架打包",
        category: "DISPLAY",
        saleMode: "TAKE_ALL",
        listingState: "SUSPENDED",
        assets: [{ assetRef: "A2", name: "加厚不锈钢陈列架", quantity: 12, unit: "组" }],
      }),
    ];
    const options = {
      nowMs,
      categoryNameMap: new Map([
        ["EQUIPMENT", "商用设备"],
        ["DISPLAY", "展示陈列"],
      ]),
      supplierNameMap: new Map([["sup_fs", "佛山制冷直发厂"]]),
    };

    assert.deepEqual(
      model
        .filterClearanceLots(
          lots,
          { tab: "all", query: "佛山制冷", saleModeFilter: "ALL" },
          options,
        )
        .map((l) => l.lotId),
      ["lot_piece"],
    );
    assert.deepEqual(
      model
        .filterClearanceLots(
          lots,
          { tab: "all", query: "  不锈钢陈列架 ", saleModeFilter: "TAKE_ALL" },
          options,
        )
        .map((l) => l.lotId),
      ["lot_pack"],
    );
    assert.deepEqual(
      model
        .filterClearanceLots(
          lots,
          { tab: "suspended", query: "展示陈列", saleModeFilter: "ALL" },
          options,
        )
        .map((l) => l.lotId),
      ["lot_pack"],
    );
    assert.deepEqual(
      model.filterClearanceLots(
        lots,
        { tab: "published", query: "", saleModeFilter: "TAKE_ALL" },
        options,
      ),
      [],
    );
  });

  test("ClearanceLotsPage: 权限门禁（无发布/编辑/库存权限与停用店铺提示）", async (t) => {
    t.mock.method(globalThis, "fetch", async (url) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.searchParams.get("view") === "listings") {
        return jsonResponse({
          data: {
            items: [
              {
                id: "lst_perm_1",
                merchantId: "mer_1",
                scene: "CLEARANCE",
                targetId: "lot_perm_1",
                title: "权限验证清仓批次",
                category: "EQUIPMENT",
                state: "PUBLISHED",
                _detail: {
                  id: "lot_perm_1",
                  merchantId: "mer_1",
                  title: "权限验证清仓批次",
                  category: "EQUIPMENT",
                  saleMode: "PIECE",
                  unitOrLotPriceCents: 20000,
                  expiresAt: "2099-01-01T00:00:00.000Z",
                  disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
                },
                _inventory: { onHand: 9, reserved: 1, sold: 2 },
              },
            ],
            nextCursor: null,
          },
        });
      }
      return jsonResponse({ data: { items: [], nextCursor: null } });
    });

    const view = mountPage(
      t,
      createElement(ClearanceLotsPage, {
        merchantId: "mer_1",
        merchantState: "ACTIVE",
        products: [],
        access: READONLY_NO_INVENTORY_ACCESS,
        onNotify: () => {},
      }),
    );
    await flushUi();

    const createBtn = findButtons(view.container, "发布清仓批次")[0];
    assert.ok(createBtn);
    assert.equal(createBtn.disabled, true);
    assert.equal(createBtn.getAttribute("title"), "当前岗位无发布清仓批次权限");

    const suspendBtn = findExactButtons(view.container, "下架")[0];
    assert.ok(suspendBtn);
    assert.equal(suspendBtn.disabled, true, "无编辑权限时下架按钮必须禁用");
    assert.ok(view.container.textContent.includes("无库存权限"));
    assert.ok(!view.container.textContent.includes("可售 8"));

    // 切换为拥有发布权限但店铺未激活态，校验禁用与文案提示
    view.rerender(
      createElement(ClearanceLotsPage, {
        merchantId: "mer_1",
        merchantState: "PENDING_REVIEW",
        products: [],
        access: FULL_ACCESS,
        onNotify: () => {},
      }),
    );
    await flushUi();

    const inactiveCreateBtn = findButtons(view.container, "发布清仓批次")[0];
    assert.equal(inactiveCreateBtn.disabled, true);
    assert.equal(
      inactiveCreateBtn.getAttribute("title"),
      "店铺激活后即可发布清仓商品",
    );
  });

  test("ClearanceLotsPage: 筛选交互、下架/重新提审写操作与到期定时器自动翻转为已过期", async (t) => {
    const commandCalls = [];
    const soonIso = new Date(Date.now() + 80).toISOString();

    t.mock.method(globalThis, "fetch", async (url, init) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname.startsWith("/api/commands/")) {
        const cmd = parsed.pathname.slice("/api/commands/".length);
        commandCalls.push({ cmd, body: init?.body ? JSON.parse(init.body) : null });
        return jsonResponse({ data: { ok: true } });
      }
      if (parsed.searchParams.get("view") === "listings") {
        return jsonResponse({
          data: {
            items: [
              {
                id: "lst_act_1",
                merchantId: "mer_1",
                scene: "CLEARANCE",
                targetId: "lot_act_1",
                title: "即将到期清仓冰柜",
                category: "EQUIPMENT",
                state: "PUBLISHED",
                _detail: {
                  id: "lot_act_1",
                  merchantId: "mer_1",
                  title: "即将到期清仓冰柜",
                  category: "EQUIPMENT",
                  saleMode: "PIECE",
                  unitOrLotPriceCents: 150000,
                  expiresAt: soonIso,
                  disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
                },
                _inventory: { onHand: 6, reserved: 1, sold: 0 },
              },
              {
                id: "lst_act_2",
                merchantId: "mer_1",
                scene: "CLEARANCE",
                targetId: "lot_act_2",
                title: "整批撤场货架组合",
                category: "EQUIPMENT",
                state: "PUBLISHED",
                _detail: {
                  id: "lot_act_2",
                  merchantId: "mer_1",
                  title: "整批撤场货架组合",
                  category: "EQUIPMENT",
                  saleMode: "TAKE_ALL",
                  unitOrLotPriceCents: 380000,
                  expiresAt: "2099-01-01T00:00:00.000Z",
                  disclosure: { condition: "MIXED_ASSETS", defects: "", images: [] },
                },
                _inventory: { onHand: 1, reserved: 0, sold: 0 },
              },
            ],
            nextCursor: null,
          },
        });
      }
      return jsonResponse({ data: { items: [], nextCursor: null } });
    });

    const notifications = [];
    let refreshCount = 0;

    const view = mountPage(
      t,
      createElement(ClearanceLotsPage, {
        merchantId: "mer_1",
        merchantState: "ACTIVE",
        products: [],
        access: FULL_ACCESS,
        onRefreshProducts: async () => {
          refreshCount += 1;
        },
        onNotify: (msg, tone) => notifications.push({ msg, tone }),
      }),
    );
    await flushUi();

    assert.ok(view.container.textContent.includes("即将到期清仓冰柜"));
    assert.ok(view.container.textContent.includes("整批撤场货架组合"));

    // 1. 搜索与模式筛选 + 重置筛选按钮显隐
    const modeSelect = findByAria(view.container, "售卖模式筛选");
    assert.ok(modeSelect);
    act(() => changeControlValue(modeSelect, "TAKE_ALL"));
    await flushUi(3);
    assert.ok(!view.container.textContent.includes("即将到期清仓冰柜"));
    assert.ok(view.container.textContent.includes("整批撤场货架组合"));

    const resetBtn = findButtons(view.container, "重置筛选")[0];
    assert.ok(resetBtn, "筛选激活后必须展示重置筛选按钮");
    act(() => clickButton(resetBtn));
    await flushUi(3);
    assert.equal(findButtons(view.container, "重置筛选").length, 0);

    // 2. 下架第二条批次并验证重新提审
    const suspendBtns = findExactButtons(view.container, "下架");
    assert.equal(suspendBtns.length, 2);
    await act(async () => {
      clickButton(suspendBtns[1]);
      await Promise.resolve();
    });
    await flushUi();

    assert.equal(commandCalls[0]?.cmd, "listing.suspend");
    assert.equal(commandCalls[0]?.body?.listingId, "lst_act_2");
    assert.equal(refreshCount, 1);
    assert.ok(notifications.some((n) => n.msg === "清仓批次已下架"));

    const resubmitBtn = findExactButtons(view.container, "重新提审")[0];
    assert.ok(resubmitBtn, "下架后应立即展示重新提审按钮");
    await act(async () => {
      clickButton(resubmitBtn);
      await Promise.resolve();
    });
    await flushUi();

    assert.equal(commandCalls[1]?.cmd, "listing.resubmit");
    assert.equal(commandCalls[1]?.body?.listingId, "lst_act_2");
    assert.equal(refreshCount, 2);
    assert.ok(notifications.some((n) => n.msg === "清仓批次已重新提交平台审核"));

    // 3. 等待 nextExpiryDelayMs(+250ms 缓冲) 定时器自动将即将到期的在售批次翻转为“已过期”
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    await flushUi();

    const expiredTab = view.container
      .querySelectorAll("button")
      .find(
        (btn) =>
          btn.textContent.trim().startsWith("已过期") &&
          !btn.textContent.includes("/"),
      );
    assert.ok(expiredTab, "已过期页签必须存在");
    assert.ok(
      expiredTab.textContent.includes("1"),
      `到期定时器触发后“已过期”页签计数应更新为 1，实际: ${expiredTab.textContent}`,
    );
  });

  test("ClearanceLotsPage: 在线模式下 products 引用变化与 onRefreshProducts 不卡死骨架屏、不误关抽屉，切换商户仍清空并收起抽屉", async (t) => {
    let listingsFetchCount = 0;
    const makeListing = (merchantId, suffix, title) => ({
      id: `lst_live_${suffix}`,
      merchantId,
      scene: "CLEARANCE",
      targetId: `lot_live_${suffix}`,
      title,
      category: "EQUIPMENT",
      state: "PUBLISHED",
      _detail: {
        id: `lot_live_${suffix}`,
        merchantId,
        title,
        category: "EQUIPMENT",
        saleMode: "PIECE",
        unitOrLotPriceCents: 120000,
        expiresAt: "2099-01-01T00:00:00.000Z",
        disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
      },
      _inventory: { onHand: 5, reserved: 0, sold: 0 },
    });

    t.mock.method(globalThis, "fetch", async (url) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname.startsWith("/api/commands/")) {
        return jsonResponse({ data: { ok: true } });
      }
      if (parsed.searchParams.get("view") === "listings") {
        listingsFetchCount += 1;
        const mId = parsed.searchParams.get("merchantId") || "mer_1";
        return jsonResponse({
          data: {
            items:
              mId === "mer_2"
                ? [makeListing("mer_2", "2", "二号商户清仓货架")]
                : [makeListing("mer_1", "1", "一号商户在线清仓冰柜")],
            nextCursor: null,
          },
        });
      }
      return jsonResponse({ data: { items: [], nextCursor: null } });
    });

    const hasSkeleton = (container) => Boolean(findByAria(container, "数据加载中"));
    const hasClearanceDrawer = (container) =>
      container
        .querySelectorAll("*")
        .some((el) => el.className.includes("clearance-drawer"));

    let rerenderWithProducts;
    const renderProps = (merchantId, products) =>
      createElement(ClearanceLotsPage, {
        merchantId,
        merchantState: "ACTIVE",
        products,
        access: FULL_ACCESS,
        onRefreshProducts: async () => {
          // 模拟真实宿主 App.tsx / useWorkspaceDatasets 刷新后传入全新的 merchantProducts 数组引用
          rerenderWithProducts(merchantId, []);
        },
        onNotify: () => {},
      });

    const view = mountPage(t, renderProps("mer_1", []));
    rerenderWithProducts = (merchantId, products) => {
      view.rerender(renderProps(merchantId, products));
    };
    await flushUi();

    assert.equal(listingsFetchCount, 1);
    assert.ok(view.container.textContent.includes("一号商户在线清仓冰柜"));
    assert.equal(hasSkeleton(view.container), false);
    assert.equal(findExactButtons(view.container, "刷新")[0]?.disabled, false);

    // 1. 打开新建抽屉后，宿主传入同商户新的 products 数组引用：不得回退骨架屏、不得禁用刷新、不得误关抽屉
    const createBtn = findButtons(view.container, "发布清仓批次")[0];
    act(() => clickButton(createBtn));
    await flushUi(3);
    assert.equal(hasClearanceDrawer(view.container), true, "发布抽屉应已打开");

    rerenderWithProducts("mer_1", []);
    await flushUi();

    assert.equal(listingsFetchCount, 1, "同商户仅 products 引用变更不得触发无效重拉");
    assert.ok(
      view.container.textContent.includes("一号商户在线清仓冰柜"),
      "同商户 products 引用变更后列表内容不得被清空",
    );
    assert.equal(
      hasSkeleton(view.container),
      false,
      "同商户 products 引用变更后不得卡死在骨架屏",
    );
    assert.equal(
      findExactButtons(view.container, "刷新")[0]?.disabled,
      false,
      "同商户 products 引用变更后刷新按钮不得被永久禁用",
    );
    assert.equal(
      hasClearanceDrawer(view.container),
      true,
      "同商户 products 引用变更后已打开的抽屉不得被强制关闭",
    );

    // 2. 写操作（下架）触发 onRefreshProducts 导致宿主重传新 products 引用后，列表仍保留且刷新按钮可用
    const closeBtn = findButtons(view.container, "关闭")[0] ?? findByAria(view.container, "关闭");
    if (closeBtn) {
      act(() => clickButton(closeBtn));
      await flushUi(3);
    }
    const suspendBtn = findExactButtons(view.container, "下架")[0];
    assert.ok(suspendBtn, "应存在下架按钮");
    await act(async () => {
      clickButton(suspendBtn);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushUi();

    assert.equal(
      hasSkeleton(view.container),
      false,
      "写操作回调 onRefreshProducts 重渲染后不得回退骨架屏",
    );
    assert.ok(
      view.container.textContent.includes("一号商户在线清仓冰柜"),
      "写操作回调 onRefreshProducts 后批次记录必须保持可见",
    );
    assert.equal(
      findExactButtons(view.container, "重新提审").length,
      1,
      "下架后乐观更新与重新提审入口应保留",
    );
    assert.equal(
      findExactButtons(view.container, "刷新")[0]?.disabled,
      false,
      "写操作回调 onRefreshProducts 后刷新按钮必须保持可用",
    );

    // 3. 重新打开抽屉并切换商户：必须立刻收起抽屉、清空旧商户记录并加载新商户列表
    act(() => clickButton(findButtons(view.container, "发布清仓批次")[0]));
    await flushUi(3);
    assert.equal(hasClearanceDrawer(view.container), true);

    rerenderWithProducts("mer_2", []);
    await flushUi();

    assert.equal(
      hasClearanceDrawer(view.container),
      false,
      "切换商户后必须自动收起已打开的抽屉",
    );
    assert.equal(listingsFetchCount, 2, "切换商户必须触发新商户列表重载");
    assert.ok(
      !view.container.textContent.includes("一号商户在线清仓冰柜"),
      "切换商户后不得残留旧商户批次",
    );
    assert.ok(
      view.container.textContent.includes("二号商户清仓货架"),
      "切换商户后应渲染新商户批次",
    );
  });

  test("ClearanceLotsPage: 行级下架同帧双击互斥防重复提交，且切换商户后抑制过期通知", async (t) => {
    let suspendCalls = 0;
    let resolveSuspend;
    const suspendPromise = new Promise((resolve) => {
      resolveSuspend = resolve;
    });

    t.mock.method(globalThis, "fetch", async (url) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/commands/listing.suspend") {
        suspendCalls += 1;
        await suspendPromise;
        return jsonResponse({ data: { ok: true } });
      }
      if (parsed.searchParams.get("view") === "listings") {
        const mId = parsed.searchParams.get("merchantId") || "mer_1";
        return jsonResponse({
          data: {
            items:
              mId === "mer_1"
                ? [
                    {
                      id: "lst_dbl_1",
                      merchantId: "mer_1",
                      scene: "CLEARANCE",
                      targetId: "lot_dbl_1",
                      title: "防双击测试清仓批次",
                      category: "EQUIPMENT",
                      state: "PUBLISHED",
                      _detail: {
                        id: "lot_dbl_1",
                        merchantId: "mer_1",
                        title: "防双击测试清仓批次",
                        category: "EQUIPMENT",
                        saleMode: "PIECE",
                        unitOrLotPriceCents: 99000,
                        expiresAt: "2099-01-01T00:00:00.000Z",
                        disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
                      },
                      _inventory: { onHand: 3, reserved: 0, sold: 0 },
                    },
                  ]
                : [],
            nextCursor: null,
          },
        });
      }
      return jsonResponse({ data: { items: [], nextCursor: null } });
    });

    const notifications = [];
    const view = mountPage(
      t,
      createElement(ClearanceLotsPage, {
        merchantId: "mer_1",
        merchantState: "ACTIVE",
        products: [],
        access: FULL_ACCESS,
        onNotify: (msg, tone) => notifications.push({ msg, tone }),
      }),
    );
    await flushUi();

    const suspendBtn = findExactButtons(view.container, "下架")[0];
    assert.ok(suspendBtn);
    const props = getReactProps(suspendBtn);

    // 同帧内未等 React 刷新 disabled 状态连续触发两次 onClick
    act(() => {
      props.onClick({ preventDefault() {}, stopPropagation() {} });
      props.onClick({ preventDefault() {}, stopPropagation() {} });
    });
    await flushUi(3);

    assert.equal(suspendCalls, 1, "同帧双击必须被同步互斥锁拦截，仅发 1 次下架命令");

    // 下架请求仍在途时切换商户，随后放行旧请求：过期响应不得弹出旧商户提示
    view.rerender(
      createElement(ClearanceLotsPage, {
        merchantId: "mer_2",
        merchantState: "ACTIVE",
        products: [],
        access: FULL_ACCESS,
        onNotify: (msg, tone) => notifications.push({ msg, tone }),
      }),
    );
    await flushUi(3);

    await act(async () => {
      resolveSuspend();
      await Promise.resolve();
    });
    await flushUi();

    assert.equal(
      notifications.some((n) => n.msg === "清仓批次已下架"),
      false,
      "切换商户后旧商户在途写操作完成不得弹出过期通知",
    );
  });
});
