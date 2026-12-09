import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

async function loadModules() {
  const src = fileURLToPath(
    new URL("../../clients/admin-web/src/", import.meta.url),
  ).replaceAll("\\", "/");
  const entry = "virtual:app-shell-refactor-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    return (
      await runnerImport(entry, {
        plugins: [
          {
            name: "app-shell-refactor-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export * from "/@fs/${src}hooks/workspace/workspaceDatasetsModel.ts";`,
                  `export { computePlatformPendingCounts as reexportedPendingCounts, replaceById as reexportedReplaceById } from "/@fs/${src}hooks/useWorkspaceDatasets.ts";`,
                  `export * from "/@fs/${src}app/AppWorkspaceHelpers.ts";`,
                  `export { PlatformWorkspaceContent } from "/@fs/${src}app/PlatformWorkspaceContent.tsx";`,
                  `export { MerchantWorkspaceContent } from "/@fs/${src}app/MerchantWorkspaceContent.tsx";`,
                  `export { WorkspaceLoadingFallback } from "/@fs/${src}app/workspaceLazyPages.ts";`,
                  `export { api } from "/@fs/${src}services/api.ts";`,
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

const {
  buildWorkspaceScopeKey,
  replaceById,
  replaceMerchantProductsInList,
  applyMerchantSummaryToProducts,
  applyResolvedShopName,
  extractNextCursor,
  findUnexpectedWorkspaceFailure,
  resolveWorkspaceReadPermissions,
  computePlatformPendingCounts,
  reexportedPendingCounts,
  reexportedReplaceById,
  syncHashForWorkspace,
  hashFromRouterLocation,
  hashToRouterPath,
  buildWorkspaceSectionPath,
  normalizeRouterHashUrl,
  createHashRouterWindow,
  resolveBackofficeFallbackWorkspace,
  resolvePostLoginWorkspace,
  resolveWorkspaceSwitchDecision,
  createQuickSearchSeed,
  resolveWorkspaceIdentity,
  resolvePendingOrderCount,
  PlatformWorkspaceContent,
  MerchantWorkspaceContent,
  WorkspaceLoadingFallback,
  api,
} = await loadModules();

// 轻量最小 DOM 宿主，用于在 Node 单测中挂载组件并读取渲染文本
function createMinimalDom() {
  class MiniNode extends EventTarget {
    constructor(nodeType, ownerDocument) {
      super();
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
    }
    appendChild(child) {
      return this.insertBefore(child, null);
    }
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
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
    get textContent() {
      return this.childNodes.map((n) => n.textContent ?? "").join("");
    }
    set textContent(v) {
      this.childNodes = [];
      if (v) this.appendChild(new MiniText(String(v), this.ownerDocument));
    }
  }
  class MiniText extends MiniNode {
    constructor(data, ownerDocument) {
      super(3, ownerDocument);
      this.nodeValue = data;
    }
    get textContent() {
      return this.nodeValue;
    }
    set textContent(v) {
      this.nodeValue = String(v ?? "");
    }
  }
  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument);
      this.tagName = String(tagName).toUpperCase();
      this.attributes = new Map();
      this.style = {};
    }
    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
    }
    removeAttribute(name) {
      this.attributes.delete(String(name));
    }
    get className() {
      return this.attributes.get("class") ?? "";
    }
    set className(v) {
      this.attributes.set("class", String(v ?? ""));
    }
  }
  const win = new EventTarget();
  win.HTMLIFrameElement = class {};
  const doc = new MiniNode(9, null);
  doc.defaultView = win;
  doc.createElement = (tag) => new MiniElement(tag, doc);
  doc.createElementNS = (_ns, tag) => new MiniElement(tag, doc);
  doc.createTextNode = (text) => new MiniText(String(text ?? ""), doc);
  doc.createComment = () => new MiniNode(8, doc);
  const container = new MiniElement("div", doc);
  return { win, doc, container };
}

test("useWorkspaceDatasets 原样重导出核心纯函数，确保上游零破坏", () => {
  assert.equal(reexportedPendingCounts, computePlatformPendingCounts);
  assert.equal(reexportedReplaceById, replaceById);
});

test("computePlatformPendingCounts：优先使用看板摘要（含 0 值），缺失时降级统计本地列表", () => {
  const base = {
    enrichedMerchants: [
      { id: "m1", status: "PENDING" },
      { id: "m2", status: "ACTIVE" },
    ],
    products: [
      { id: "p1", mode: "clearance", status: "PENDING_REVIEW" },
      { id: "p2", mode: "wholesale", status: "PENDING_REVIEW" },
      { id: "p3", mode: "wholesale", status: "PUBLISHED" },
    ],
    pendingOrderCount: 6,
    afterSalesList: [
      { id: "a1", status: "平台介入" },
      { id: "a2", rawState: "DISPUTED" },
      { id: "a3", rawState: "CLOSED" },
    ],
  };

  assert.deepEqual(
    computePlatformPendingCounts({ ...base, dashboardSummary: null }),
    { merchants: 1, clearance: 1, wholesale: 1, orders: 6, aftersales: 2, finance: 0 },
  );
  assert.deepEqual(
    computePlatformPendingCounts({
      ...base,
      dashboardSummary: {
        pendingMerchantReviews: 0,
        pendingClearanceReviews: 4,
        pendingWholesaleReviews: 0,
        disputedAfterSales: 0,
        pendingPayments: 2,
        pendingRefunds: 3,
        pendingInvoices: 4,
      },
    }),
    { merchants: 0, clearance: 4, wholesale: 0, orders: 6, aftersales: 0, finance: 9 },
  );
});

test("replaceById / replaceMerchantProductsInList / applyMerchantSummaryToProducts / applyResolvedShopName 保持不可变更新语义", () => {
  const a = { id: "1", title: "A", merchantId: "m1", merchantName: "旧店名", sellerType: "MERCHANT" };
  const b = { id: "2", title: "B", merchantId: "m2", merchantName: "别家店", sellerType: "FACTORY" };
  const frozen = Object.freeze([a, b]);

  const replaced = replaceById(frozen, { ...a, title: "A-新" });
  assert.equal(replaced[0].title, "A-新");
  assert.equal(replaced[1], b);
  assert.equal(frozen[0], a);

  const mergedProducts = replaceMerchantProductsInList([a, b], "m1", [{ ...a, id: "3", title: "新货" }]);
  assert.deepEqual(mergedProducts.map((item) => item.id), ["2", "3"]);

  const syncedProducts = applyMerchantSummaryToProducts([a, b], {
    id: "m1",
    name: "义乌优选仓",
    sellerType: "SELF_OPERATED",
  });
  assert.equal(syncedProducts[0].merchantName, "义乌优选仓");
  assert.equal(syncedProducts[0].sellerType, "SELF_OPERATED");
  assert.equal(syncedProducts[1], b);

  const merchants = [{ id: "m1", name: "原名" }, { id: "m2", name: "二店" }];
  assert.deepEqual(
    applyResolvedShopName(merchants, { merchantId: "m1", shopName: "新招牌" }, false),
    [{ id: "m1", name: "新招牌" }, { id: "m2", name: "二店" }],
  );
  assert.equal(
    applyResolvedShopName(merchants, { merchantId: "m1", shopName: "新招牌" }, true),
    merchants,
  );
});

test("工作区模型辅助函数：作用域键、游标提取、403 过滤与资源读取权限判定", () => {
  assert.equal(buildWorkspaceScopeKey("u1", "merchant", "m1"), "u1:merchant:m1");
  assert.equal(buildWorkspaceScopeKey(undefined, "platform", undefined), "anon:platform:none");

  assert.equal(extractNextCursor({ status: "fulfilled", value: { nextCursor: "cur_2" } }), "cur_2");
  assert.equal(extractNextCursor({ status: "fulfilled", value: {} }), null);
  assert.equal(extractNextCursor({ status: "rejected", reason: new Error("x") }), null);

  assert.equal(
    findUnexpectedWorkspaceFailure([
      { status: "rejected", reason: { status: 403 } },
      { status: "rejected", reason: { code: "FORBIDDEN" } },
      { status: "fulfilled", value: [] },
    ]),
    undefined,
  );
  const netErr = new Error("gateway down");
  assert.equal(
    findUnexpectedWorkspaceFailure([
      { status: "rejected", reason: { status: 403 } },
      { status: "rejected", reason: netErr },
    ])?.reason,
    netErr,
  );

  const activeMerchantAccess = {
    kind: "authenticated",
    scope: "merchant",
    userId: "u1",
    merchantId: "m1",
    merchantState: "ACTIVE",
    isMerchantOwner: true,
    merchantRoles: ["OWNER"],
    permissions: ["merchant.order.read", "merchant.inventory.read"],
  };
  const permsActive = resolveWorkspaceReadPermissions(activeMerchantAccess, false, "m1", "ACTIVE");
  assert.equal(permsActive.canReadOrders, true);
  assert.equal(permsActive.canLoadShop, true);
  const permsSuspended = resolveWorkspaceReadPermissions(activeMerchantAccess, false, "m1", "SUSPENDED");
  assert.equal(permsSuspended.canLoadShop, false);
});

test("syncHashForWorkspace 与工作台切换/登录后落点/快捷搜索/身份信息纯逻辑回归", () => {
  const historyCalls = [];
  assert.equal(
    syncHashForWorkspace("platform", "#merchant/orders", (h) => historyCalls.push(h)),
    "#platform",
  );
  assert.deepEqual(historyCalls, ["#platform"]);
  assert.equal(
    syncHashForWorkspace("platform", "#platform/orders", (h) => historyCalls.push(h)),
    null,
  );
  assert.deepEqual(historyCalls, ["#platform"]);

  const merchantOnlyUser = {
    id: "u_m",
    login: "shop_owner",
    platformRoles: [],
    permissions: [],
    merchants: [{ id: "m_1", name: "华东五金", owner: true, roles: [], permissions: [] }],
    suppliers: [],
  };
  assert.equal(resolveBackofficeFallbackWorkspace(null), "platform");
  assert.equal(resolveBackofficeFallbackWorkspace(merchantOnlyUser), "merchant");

  assert.equal(
    resolvePostLoginWorkspace({
      user: merchantOnlyUser,
      currentWorkspace: "buyer",
      pcStorefrontEnabled: false,
    }),
    "merchant",
  );
  assert.equal(
    resolvePostLoginWorkspace({
      user: merchantOnlyUser,
      currentWorkspace: "merchant",
      pcStorefrontEnabled: true,
    }),
    "merchant",
  );

  assert.deepEqual(
    resolveWorkspaceSwitchDecision({
      next: "buyer",
      pcStorefrontEnabled: false,
      liveUser: merchantOnlyUser,
      availableWorkspaces: ["merchant"],
    }),
    { action: "switch", workspace: "merchant", resetSection: false },
  );
  assert.deepEqual(
    resolveWorkspaceSwitchDecision({
      next: "platform",
      pcStorefrontEnabled: true,
      liveUser: merchantOnlyUser,
      availableWorkspaces: ["merchant", "buyer"],
    }),
    { action: "deny", warningMessage: "当前账号没有该工作空间权限" },
  );
  assert.deepEqual(
    resolveWorkspaceSwitchDecision({
      next: "merchant",
      pcStorefrontEnabled: true,
      liveUser: merchantOnlyUser,
      availableWorkspaces: ["merchant", "buyer"],
    }),
    { action: "switch", workspace: "merchant", resetSection: true },
  );

  assert.deepEqual(createQuickSearchSeed("orders", "ORD-001", 12345), {
    section: "orders",
    keyword: "ORD-001",
    seq: 12345,
  });

  const identity = resolveWorkspaceIdentity({
    isPlatform: false,
    liveUser: merchantOnlyUser,
    currentMerchant: merchantOnlyUser.merchants[0],
    shopInfo: { merchantId: "m_1", shopName: "华东五金旗舰仓" },
  });
  assert.equal(identity.merchantId, "m_1");
  assert.equal(identity.merchantName, "华东五金旗舰仓");
  assert.equal(identity.userName, "shop_owner");
  assert.equal(identity.userRoleLabel, "企业主账号");
  assert.deepEqual(identity.memberMerchantIds, ["m_1"]);

  assert.equal(
    resolvePendingOrderCount({
      isPlatform: false,
      orderList: [],
      dashboardSummary: { pendingShipments: 7 },
    }),
    7,
  );
});

test("PlatformWorkspaceContent 与 WorkspaceLoadingFallback：无权模块渲染空态守卫且不越权渲染业务页", (t) => {
  const { win, doc, container } = createMinimalDom();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.method(api, "isLive", () => true);

  const root = createRoot(container);
  t.after(() => {
    act(() => root.unmount());
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
  });

  act(() => {
    root.render(createElement(WorkspaceLoadingFallback));
  });
  assert.match(container.textContent, /加载中…/);

  const deniedAccess = {
    kind: "authenticated",
    scope: "platform",
    userId: "u_p",
    platformRoles: ["SUPPORT"],
    permissions: ["platform.aftersales.decide"],
    memberMerchantIds: [],
  };

  act(() => {
    root.render(
      createElement(PlatformWorkspaceContent, {
        workspaceScopeKey: "u_p:platform:none",
        section: "finance",
        access: deniedAccess,
        liveUser: { id: "u_p", login: "support", platformRoles: ["SUPPORT"], permissions: ["platform.aftersales.decide"], merchants: [], suppliers: [] },
        currentMerchant: undefined,
        merchantName: "未命名商家",
        userName: "support",
        userRoleLabel: "售后与客服专员",
        memberMerchantIds: [],
        pendingOrderCount: 0,
        dashboardWindow: "7d",
        products: [],
        merchantProducts: [],
        enrichedMerchants: [],
        orderList: [],
        quoteList: [],
        afterSalesList: [],
        dashboardSummary: null,
        shopInfo: null,
        searchSeed: null,
        nextCursors: {},
        loadingMoreKey: null,
        workspaceLoadError: null,
        availableWorkspaces: ["platform"],
        onWorkspaceChange: () => {},
        onSectionChange: () => {},
        onDashboardWindowChange: () => {},
        onQuickSearchSelect: () => {},
        onRetryLoad: () => {},
        onLoadMoreResource: () => {},
        onSaveProduct: () => {},
        onUpdateStatus: async () => true,
        onUpdateOrder: () => {},
        onUpdateMerchant: () => {},
        onUpdateProduct: () => {},
        onUpdateAfterSales: () => {},
        onSyncAfterFinanceAction: () => {},
        onNotify: () => {},
      }),
    );
  });
  assert.match(container.textContent, /暂无该模块访问权限/);
  assert.equal(typeof MerchantWorkspaceContent, "function");
});

test("HashRouter 无斜杠 URL 适配与 Location/Section 路径双向映射保持 100% 兼容", () => {
  assert.equal(hashFromRouterLocation({ pathname: "/" }), "");
  assert.equal(hashFromRouterLocation({ pathname: "/market" }), "#market");
  assert.equal(
    hashFromRouterLocation({ pathname: "/platform/orders", search: "?q=1" }),
    "#platform/orders?q=1",
  );
  assert.equal(hashToRouterPath("#platform/finance"), "/platform/finance");
  assert.equal(hashToRouterPath("#/merchant/quotes"), "/merchant/quotes");
  assert.equal(hashToRouterPath(""), "/market");
  assert.equal(buildWorkspaceSectionPath("buyer", "orders"), "/market");
  assert.equal(buildWorkspaceSectionPath("supplier", "orders"), "/supplier");
  assert.equal(buildWorkspaceSectionPath("platform", "dashboard"), "/platform");
  assert.equal(buildWorkspaceSectionPath("platform", "orders"), "/platform/orders");
  assert.equal(buildWorkspaceSectionPath("merchant", "quotes"), "/merchant/quotes");

  assert.equal(normalizeRouterHashUrl("#/merchant"), "#merchant");
  assert.equal(normalizeRouterHashUrl("#/platform/orders"), "#platform/orders");
  assert.equal(normalizeRouterHashUrl("#/"), "#market");
  assert.equal(normalizeRouterHashUrl("http://localhost/#/supplier"), "http://localhost/#supplier");
  assert.equal(normalizeRouterHashUrl(undefined), undefined);

  const events = [];
  const baseWin = Object.assign(new EventTarget(), {
    location: { hash: "#market", href: "http://localhost/#market", pathname: "/", search: "" },
    history: {
      replaceState(_state, _title, url) {
        if (typeof url === "string") baseWin.location.hash = url;
      },
      pushState(_state, _title, url) {
        if (typeof url === "string") baseWin.location.hash = url;
      },
    },
  });
  const adapted = createHashRouterWindow(baseWin);
  assert.equal(adapted.location.origin, "http://localhost");
  adapted.history.replaceState({ idx: 0 }, "", "#/merchant");
  assert.equal(baseWin.location.hash, "#merchant");
  assert.deepEqual(adapted.history.state, { idx: 0 });
  const onPop = () => events.push(baseWin.location.hash);
  adapted.addEventListener("popstate", onPop);
  baseWin.location.hash = "#platform/orders";
  baseWin.dispatchEvent(new Event("hashchange"));
  assert.deepEqual(events, ["#platform/orders"]);
  adapted.removeEventListener("popstate", onPop);
  baseWin.dispatchEvent(new Event("hashchange"));
  assert.deepEqual(events, ["#platform/orders"]);
});
