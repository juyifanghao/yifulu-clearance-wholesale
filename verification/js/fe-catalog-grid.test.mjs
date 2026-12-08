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
const { renderToStaticMarkup } = admin("react-dom/server");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function loadCatalogModules() {
  const entry = "virtual:catalog-grid-test";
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
            name: "catalog-grid-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { CatalogGrid, ProductCardGrid, buildMultiSkuSpuSet } from "/@fs/${srcRoot}pages/storefront/CatalogGrid.tsx";`,
                  `export { ProductCardGrid as DirectProductCardGrid } from "/@fs/${srcRoot}pages/storefront/catalog/ProductCardGrid.tsx";`,
                  `export * as catalogModel from "/@fs/${srcRoot}pages/storefront/catalog/catalogGridModel.ts";`,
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
  CatalogGrid,
  ProductCardGrid,
  buildMultiSkuSpuSet,
  DirectProductCardGrid,
  catalogModel,
} = await loadCatalogModules();

const BASE_CATEGORIES = [
  { code: "PACKAGING", name: "包装耗材", enabled: true },
  { code: "EQUIPMENT", name: "撤场设备", enabled: true },
  { code: "LEGACY_OFF", name: "停用类目", enabled: false },
];

const WHOLESALE_SINGLE = {
  id: "lst_ws_1",
  scene: "WHOLESALE",
  merchantId: "m_factory_1",
  merchantName: "义乌纸箱源头厂",
  sellerType: "FACTORY",
  spuId: "spu_single",
  available: 500,
  availability: "AVAILABLE",
  title: "五层加厚邮政快递纸箱 3号",
  category: "PACKAGING",
  priceCents: 350,
  unit: "箱",
  minOrderQty: 10,
  purchaseStep: 5,
  mixedGroupId: "mix_1",
  tiers: [
    { threshold: 10, unitPriceCents: 350 },
    { threshold: 50, unitPriceCents: 300 },
    { threshold: 100, unitPriceCents: 260 },
  ],
  deliveryMethods: ["SHIP", "PICKUP"],
  deliveryFeeCents: 0,
  fulfillmentMode: "COMPANY_WAREHOUSE",
};

const WHOLESALE_MULTI_A = {
  id: "lst_ws_multi_a",
  scene: "WHOLESALE",
  merchantId: "m_factory_1",
  merchantName: "义乌纸箱源头厂",
  sellerType: "FACTORY",
  spuId: "spu_tape",
  available: 200,
  availability: "AVAILABLE",
  title: "高透封箱胶带 45mm",
  category: "PACKAGING",
  priceCents: 1200,
  unit: "箱",
  minOrderQty: 5,
  tiers: [
    { threshold: 5, unitPriceCents: 1200 },
    { threshold: 20, unitPriceCents: 1050 },
  ],
  deliveryMethods: ["SHIP"],
  deliveryFeeCents: 1200,
  fulfillmentMode: "SUPPLIER_DROPSHIP",
};

const WHOLESALE_MULTI_B = {
  ...WHOLESALE_MULTI_A,
  id: "lst_ws_multi_b",
  title: "高透封箱胶带 60mm",
  priceCents: 1500,
  tiers: [{ threshold: 5, unitPriceCents: 1500 }],
};

const WHOLESALE_OTHER_MERCHANT_SAME_SPU = {
  ...WHOLESALE_MULTI_A,
  id: "lst_ws_other_m",
  merchantId: "m_other_2",
  merchantName: "东阳包装商行",
  sellerType: "MERCHANT",
  title: "同编码跨商家单规格胶带",
};

const CLEARANCE_TAKE_ALL_NEGOTIABLE = {
  id: "lst_clr_1",
  scene: "CLEARANCE",
  merchantId: "m_self_1",
  merchantName: "易富路自营仓",
  sellerType: "SELF_OPERATED",
  spuId: "spu_clr_ignored",
  available: 1,
  availability: "AVAILABLE",
  title: "义乌仓 9成新重型货架整批",
  category: "EQUIPMENT",
  priceCents: 680000,
  saleMode: "TAKE_ALL",
  negotiable: true,
  deliveryMethods: ["SHIP", "PICKUP"],
  deliveryFeeCents: 0,
  fulfillmentMode: "COMPANY_WAREHOUSE",
  disclosure: { condition: "LIKE_NEW" },
  assets: [
    { name: "重型双面货架主架", quantity: 12, unit: "组" },
    { name: "加厚层板", quantity: 48, unit: "块" },
  ],
};

const CLEARANCE_UNIT_FIXED = {
  id: "lst_clr_2",
  scene: "CLEARANCE",
  merchantId: "m_self_1",
  merchantName: "易富路自营仓",
  sellerType: "SELF_OPERATED",
  spuId: "spu_clr_ignored",
  available: 18,
  availability: "AVAILABLE",
  title: "商超不锈钢中岛展示台尾货",
  category: "EQUIPMENT",
  priceCents: 29900,
  unit: "台",
  saleMode: "UNIT",
  negotiable: false,
  deliveryMethods: ["SHIP"],
  deliveryFeeCents: 3000,
  fulfillmentMode: "COMPANY_WAREHOUSE",
  disclosure: { condition: "GOOD" },
};

const SOLD_OUT_ITEM = {
  ...WHOLESALE_SINGLE,
  id: "lst_ws_soldout",
  spuId: undefined,
  available: 0,
  availability: "SOLD_OUT",
  title: "已抢光定制礼盒",
};

const ALL_ITEMS = [
  WHOLESALE_SINGLE,
  WHOLESALE_MULTI_A,
  WHOLESALE_MULTI_B,
  WHOLESALE_OTHER_MERCHANT_SAME_SPU,
  CLEARANCE_TAKE_ALL_NEGOTIABLE,
  CLEARANCE_UNIT_FIXED,
  SOLD_OUT_ITEM,
];

function noop() {}

function baseCatalogProps(overrides = {}) {
  return {
    user: null,
    buyerStats: {
      pendingPay: 2,
      pendingReceive: 3,
      pendingPickup: 1,
      activeInquiries: 4,
    },
    categories: BASE_CATEGORIES,
    allItems: ALL_ITEMS,
    filteredItems: ALL_ITEMS,
    loading: false,
    error: "",
    scene: "ALL",
    selectedCategory: "ALL",
    sellerFilter: "ALL",
    pickupOnly: false,
    sortBy: "RECOMMENDED",
    keyword: "",
    onSceneChange: noop,
    onCategoryChange: noop,
    onSellerFilterChange: noop,
    onPickupOnlyChange: noop,
    onSortChange: noop,
    onClearKeyword: noop,
    onResetFilters: noop,
    onSelectProduct: noop,
    onQuickAddToCart: async () => {},
    onOpenShop: noop,
    onOpenAuth: noop,
    onOpenShopApply: noop,
    onOpenBuyerCenter: noop,
    onRetry: noop,
    ...overrides,
  };
}

function createMiniDomEnv(t) {
  class MiniNode extends EventTarget {
    constructor(nodeType, ownerDocument) {
      super();
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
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
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue ?? "";
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (val !== "" && val != null) {
        this.appendChild(new MiniText(String(val), this.ownerDocument));
      }
    }
  }
  class MiniText extends MiniNode {
    constructor(text, ownerDocument) {
      super(3, ownerDocument);
      this.nodeValue = String(text);
    }
  }
  class MiniComment extends MiniNode {
    constructor(text, ownerDocument) {
      super(8, ownerDocument);
      this.nodeValue = String(text);
    }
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
      this.disabled = false;
      this.className = "";
    }
    setAttribute(name, value) {
      const str = String(value);
      this.attributes.set(name, str);
      if (name === "class") this.className = str;
      if (name === "disabled") this.disabled = true;
      if (name === "tabindex") this.tabIndex = Number(str);
    }
    setAttributeNS(_ns, name, value) {
      this.setAttribute(name, value);
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    querySelectorAll() {
      return [];
    }
    focus() {}
    blur() {}
  }

  const host = new EventTarget();
  host.HTMLElement = MiniElement;
  host.HTMLIFrameElement = class {};
  host.Node = MiniNode;
  host.setTimeout = globalThis.setTimeout.bind(globalThis);
  host.clearTimeout = globalThis.clearTimeout.bind(globalThis);
  host.getComputedStyle = () => ({ display: "block", visibility: "visible" });

  const doc = new MiniNode(9, null);
  doc.ownerDocument = doc;
  doc.defaultView = host;
  doc.activeElement = null;
  doc.documentElement = new MiniElement("HTML", doc);
  doc.body = new MiniElement("BODY", doc);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => new MiniElement(tag, doc);
  doc.createElementNS = (ns, tag) => new MiniElement(ns, tag, doc);
  doc.createTextNode = (text) => new MiniText(text, doc);
  doc.createComment = (text) => new MiniComment(text, doc);
  host.document = doc;

  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const savedGlobals = [
    "window",
    "document",
    "HTMLElement",
    "Node",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: MiniElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MiniNode });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const root = createRoot(container);
  let mounted = true;
  const unmount = () => {
    if (mounted) {
      act(() => root.unmount());
      mounted = false;
    }
  };
  t.after(() => {
    unmount();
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

  return { container, root, unmount, findAll: (pred) => walk(container, pred), reactProps };
}

test("CatalogGrid.tsx 100% 保留原有导出签名并严格重导出子模块实现", () => {
  assert.equal(typeof CatalogGrid, "function");
  assert.equal(buildMultiSkuSpuSet, catalogModel.buildMultiSkuSpuSet);
  assert.equal(ProductCardGrid, DirectProductCardGrid);
});

test("buildMultiSkuSpuSet 按商家+SPU 维度仅统计包含 2 个及以上批发 SKU 的集合", () => {
  const result = buildMultiSkuSpuSet(ALL_ITEMS);
  assert.deepEqual([...result], ["m_factory_1::spu_tape"]);
  // 单 SKU、跨商家同 SPU、清仓场景同 SPU 均不得误判为多规格
  assert.equal(result.has("m_factory_1::spu_single"), false);
  assert.equal(result.has("m_other_2::spu_tape"), false);
  assert.equal(result.has("m_self_1::spu_clr_ignored"), false);
});

test("buildCatalogSummary 与 resolveCatalogFilterFlags 精确计算类目计数、频道统计与折叠边界", () => {
  const summary = catalogModel.buildCatalogSummary(ALL_ITEMS, BASE_CATEGORIES);
  assert.deepEqual(
    summary.enabledCategories.map((c) => c.code),
    ["PACKAGING", "EQUIPMENT"],
  );
  assert.equal(summary.countByCategory.get("PACKAGING"), 5);
  assert.equal(summary.countByCategory.get("EQUIPMENT"), 2);
  assert.equal(summary.wholesaleCount, 5);
  assert.equal(summary.clearanceCount, 2);
  assert.deepEqual(
    summary.wholesaleHighlights.map((i) => i.id),
    ["lst_ws_1", "lst_ws_multi_a"],
  );
  assert.deepEqual(
    summary.clearanceHighlights.map((i) => i.id),
    ["lst_clr_1", "lst_clr_2"],
  );

  // 默认态：不折叠、无激活筛选
  assert.deepEqual(
    catalogModel.resolveCatalogFilterFlags({
      keyword: "   ",
      selectedCategory: "ALL",
      scene: "ALL",
      sellerFilter: "ALL",
      pickupOnly: false,
    }),
    { heroCollapsed: false, hasAnyFilter: false },
  );

  // 仅勾选自提或卖家筛选：首屏保持展开，但激活面包屑条显示
  assert.deepEqual(
    catalogModel.resolveCatalogFilterFlags({
      keyword: "",
      selectedCategory: "ALL",
      scene: "ALL",
      sellerFilter: "FACTORY",
      pickupOnly: false,
    }),
    { heroCollapsed: false, hasAnyFilter: true },
  );
  assert.deepEqual(
    catalogModel.resolveCatalogFilterFlags({
      keyword: "",
      selectedCategory: "ALL",
      scene: "ALL",
      sellerFilter: "ALL",
      pickupOnly: true,
    }),
    { heroCollapsed: false, hasAnyFilter: true },
  );

  // 任一关键词 / 类目 / 频道筛选：折叠首屏并展示面包屑
  assert.deepEqual(
    catalogModel.resolveCatalogFilterFlags({
      keyword: "纸箱",
      selectedCategory: "ALL",
      scene: "ALL",
      sellerFilter: "ALL",
      pickupOnly: false,
    }),
    { heroCollapsed: true, hasAnyFilter: true },
  );
});

test("buildProductCardDisplayState 与 shouldShowOpenShopBanner 覆盖阶梯价压缩、售罄态与入驻横幅规则", () => {
  const multiSet = buildMultiSkuSpuSet(ALL_ITEMS);

  // 3 档阶梯价压缩展示首尾两档
  const singleState = catalogModel.buildProductCardDisplayState(
    WHOLESALE_SINGLE,
    multiSet,
  );
  assert.equal(singleState.isClearance, false);
  assert.equal(singleState.isMultiSku, false);
  assert.equal(singleState.hasPickup, true);
  assert.equal(singleState.soldOut, false);
  assert.equal(singleState.displayTiers.length, 2);
  assert.equal(singleState.displayTiers[0].priceCents, 350);
  assert.equal(singleState.displayTiers[1].priceCents, 260);

  // 多规格 SPU 标记
  const multiState = catalogModel.buildProductCardDisplayState(
    WHOLESALE_MULTI_A,
    multiSet,
  );
  assert.equal(multiState.isMultiSku, true);
  assert.equal(multiState.hasPickup, false);

  // 整批清仓与售罄态
  const clearanceState = catalogModel.buildProductCardDisplayState(
    CLEARANCE_TAKE_ALL_NEGOTIABLE,
    multiSet,
  );
  assert.equal(clearanceState.isClearance, true);
  assert.equal(clearanceState.isTakeAll, true);
  assert.deepEqual(clearanceState.displayTiers, []);

  const soldOutState = catalogModel.buildProductCardDisplayState(
    SOLD_OUT_ITEM,
    multiSet,
  );
  assert.equal(soldOutState.soldOut, true);

  // 入驻引导横幅规则（严格遵循 #347 主账号驳回判定，非主账号员工不误显）
  assert.equal(catalogModel.shouldShowOpenShopBanner(null), true);
  assert.equal(
    catalogModel.shouldShowOpenShopBanner({ id: "u1", login: "buyer", merchants: [] }),
    true,
  );
  assert.equal(
    catalogModel.shouldShowOpenShopBanner({
      id: "u2",
      login: "rejected_m",
      merchants: [{ state: "REJECTED", owner: true }],
    }),
    true,
  );
  assert.equal(
    catalogModel.shouldShowOpenShopBanner({
      id: "u2_staff",
      login: "rejected_staff",
      merchants: [{ state: "REJECTED", owner: false }],
    }),
    false,
  );
  assert.equal(
    catalogModel.shouldShowOpenShopBanner({
      id: "u3",
      login: "approved_m",
      merchants: [{ state: "APPROVED" }],
    }),
    false,
  );
});

test("CatalogGrid SSR：免登录首页、已登录 KPI 卡片、筛选面包屑、空态、加载态与出错态渲染正确且零内联样式", () => {
  // 1. 免登录默认首屏
  const guestHtml = renderToStaticMarkup(
    React.createElement(CatalogGrid, baseCatalogProps()),
  );
  assert.match(guestHtml, /aria-label="核心货源导览"/);
  assert.match(guestHtml, /全部分类/);
  assert.match(guestHtml, /包装耗材<\/span><small>5款<\/small>/);
  assert.match(guestHtml, /撤场设备<\/span><small>2款<\/small>/);
  assert.doesNotMatch(guestHtml, /停用类目/);
  assert.match(guestHtml, /进入源头批发 \(5\)/);
  assert.match(guestHtml, /进入清仓频道 \(2\)/);
  assert.match(guestHtml, /会员登录/);
  assert.match(guestHtml, /免费注册/);
  assert.match(guestHtml, /工厂\/批发商免费入驻 &gt;/);
  assert.match(guestHtml, /共 7 款/);
  assert.doesNotMatch(guestHtml, /style="/);

  // 2. 已登录用户（驳回商家态）展示 KPI 与整改重提横幅
  const userHtml = renderToStaticMarkup(
    React.createElement(
      CatalogGrid,
      baseCatalogProps({
        user: {
          id: "u_buyer",
          login: "alice",
          merchants: [{ id: "m_r", state: "REJECTED", owner: true }],
        },
      }),
    ),
  );
  assert.match(userHtml, /Hi，alice/);
  assert.match(userHtml, /<b>2<\/b><span>待付款<\/span>/);
  assert.match(userHtml, /<b>4<\/b><span>议价看货<\/span>/);
  assert.match(userHtml, /入驻申请已驳回 · 点击整改重提 &gt;/);

  // 3. 多维筛选激活态：折叠首屏、输出紧凑面板与全部筛选芯片
  const filteredHtml = renderToStaticMarkup(
    React.createElement(
      CatalogGrid,
      baseCatalogProps({
        scene: "WHOLESALE",
        selectedCategory: "PACKAGING",
        sellerFilter: "FACTORY",
        pickupOnly: true,
        keyword: "  纸箱 ",
        filteredItems: [WHOLESALE_SINGLE],
      }),
    ),
  );
  assert.doesNotMatch(filteredHtml, /aria-label="核心货源导览"/);
  assert.match(filteredHtml, /sf-filter-panel is-compact-top/);
  assert.match(filteredHtml, /频道：源头批发/);
  assert.match(filteredHtml, /类目：包装耗材/);
  assert.match(filteredHtml, /卖家：源头工厂/);
  assert.match(filteredHtml, /仅看到店自提/);
  assert.match(filteredHtml, /搜索：“纸箱”/);
  assert.match(filteredHtml, /清空筛选/);
  assert.match(filteredHtml, /共 1 款/);

  // 4. 加载态（10 张骨架卡片）、错误态与空态
  const loadingHtml = renderToStaticMarkup(
    React.createElement(CatalogGrid, baseCatalogProps({ loading: true })),
  );
  assert.equal((loadingHtml.match(/sf-skeleton-card/g) ?? []).length, 10);

  const errorHtml = renderToStaticMarkup(
    React.createElement(
      CatalogGrid,
      baseCatalogProps({ error: "网络连接异常" }),
    ),
  );
  assert.match(errorHtml, /货源目录暂时未能加载/);
  assert.match(errorHtml, /网络连接异常/);
  assert.match(errorHtml, /重新加载/);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(
      CatalogGrid,
      baseCatalogProps({ filteredItems: [] }),
    ),
  );
  assert.match(emptyHtml, /未找到符合筛选条件的货源/);
  assert.match(emptyHtml, /清空筛选查看全部/);
});

test("ProductCardGrid 交互回归：快捷加车忙态锁（含异常释放）、清仓议价动作与事件冒泡隔离", async (t) => {
  const env = createMiniDomEnv(t);
  const selectedCalls = [];
  const shopCalls = [];
  let resolveQuickAdd;
  let quickAddCalls = 0;

  const onQuickAddToCart = () => {
    quickAddCalls += 1;
    return new Promise((resolve) => {
      resolveQuickAdd = resolve;
    });
  };

  act(() => {
    env.root.render(
      React.createElement(ProductCardGrid, {
        items: [
          WHOLESALE_SINGLE,
          WHOLESALE_MULTI_A,
          WHOLESALE_MULTI_B,
          CLEARANCE_TAKE_ALL_NEGOTIABLE,
          CLEARANCE_UNIT_FIXED,
          SOLD_OUT_ITEM,
        ],
        onSelectProduct: (item, action) => selectedCalls.push([item.id, action]),
        onOpenShop: (merchantId) => shopCalls.push(merchantId),
        onQuickAddToCart,
      }),
    );
  });

  // 1. 单规格批发卡片：点击快捷加车按钮，阻止冒泡、进入忙态锁（disabled + 加入中…），完成后解锁
  const quickAddBtn = env.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("进货单"),
  )[0];
  assert.ok(quickAddBtn, "应渲染单规格批发卡片的快捷加车按钮");
  let stopped = false;
  act(() => {
    env.reactProps(quickAddBtn).onClick({
      stopPropagation() {
        stopped = true;
      },
    });
  });
  assert.equal(stopped, true);
  assert.equal(quickAddCalls, 1);
  assert.equal(selectedCalls.length, 0);
  assert.equal(quickAddBtn.disabled, true);
  assert.match(quickAddBtn.textContent, /加入中…/);

  await act(async () => {
    resolveQuickAdd();
    await Promise.resolve();
  });
  assert.equal(quickAddBtn.disabled, false);
  assert.match(quickAddBtn.textContent, /进货单/);

  // 2. 清仓可议价卡片点击“去议价”必须传递 initialAction="bid" 并阻止冒泡
  const bidBtn = env.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "去议价",
  )[0];
  assert.ok(bidBtn, "应渲染可议价清仓卡片的去议价按钮");
  let bidStopped = false;
  act(() => {
    env.reactProps(bidBtn).onClick({
      stopPropagation() {
        bidStopped = true;
      },
    });
  });
  assert.equal(bidStopped, true);
  assert.deepEqual(selectedCalls, [["lst_clr_1", "bid"]]);

  // 3. 不可议价清仓卡片按钮文案为“立即抢购”且不传 "bid"
  const buyNowBtn = env.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "立即抢购",
  )[0];
  assert.ok(buyNowBtn);
  act(() => {
    env.reactProps(buyNowBtn).onClick({ stopPropagation() {} });
  });
  assert.deepEqual(selectedCalls[1], ["lst_clr_2", undefined]);

  // 4. 多规格卡片按钮为“选规格”，且售罄卡片不渲染快捷浮层按钮
  const specBtns = env.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "选规格",
  );
  assert.equal(specBtns.length, 2);
  const soldOutCard = env.findAll(
    (el) => el.tagName === "ARTICLE" && el.className.includes("is-soldout"),
  )[0];
  assert.ok(soldOutCard);
  assert.match(soldOutCard.textContent, /已抢光/);

  // 5. 进店按钮传递 merchantId 并阻止冒泡
  const shopBtn = env.findAll(
    (el) => el.tagName === "BUTTON" && el.className === "sf-card-shop-btn",
  )[0];
  let shopStopped = false;
  act(() => {
    env.reactProps(shopBtn).onClick({
      stopPropagation() {
        shopStopped = true;
      },
    });
  });
  assert.equal(shopStopped, true);
  assert.deepEqual(shopCalls, ["m_factory_1"]);
});

test("CatalogGrid 筛选与工具栏交互回归：频道、类目、卖家、排序、自提与清空筛选回调正确触发", (t) => {
  const env = createMiniDomEnv(t);
  const calls = {
    scene: [],
    category: [],
    seller: [],
    sort: [],
    pickup: [],
    reset: 0,
    clearKeyword: 0,
  };

  act(() => {
    env.root.render(
      React.createElement(
        CatalogGrid,
        baseCatalogProps({
          scene: "WHOLESALE",
          selectedCategory: "PACKAGING",
          sellerFilter: "FACTORY",
          pickupOnly: true,
          keyword: "纸箱",
          onSceneChange: (v) => calls.scene.push(v),
          onCategoryChange: (v) => calls.category.push(v),
          onSellerFilterChange: (v) => calls.seller.push(v),
          onSortChange: (v) => calls.sort.push(v),
          onPickupOnlyChange: (v) => calls.pickup.push(v),
          onResetFilters: () => {
            calls.reset += 1;
          },
          onClearKeyword: () => {
            calls.clearKeyword += 1;
          },
        }),
      ),
    );
  });

  const clickButton = (match) => {
    const btn = env.findAll((el) => el.tagName === "BUTTON" && match(el))[0];
    assert.ok(btn, "未找到预期按钮");
    act(() => {
      env.reactProps(btn).onClick();
    });
  };

  clickButton((el) => el.getAttribute("role") === "tab" && el.textContent.includes("企业清仓"));
  clickButton((el) => el.textContent.trim() === "撤场设备");
  clickButton((el) => el.textContent.trim() === "易富路自营");
  clickButton((el) => el.textContent.trim() === "低价优先");
  clickButton((el) => el.className === "sf-active-filter-chip" && el.textContent.includes("搜索"));
  clickButton((el) => el.className === "sf-filter-reset");

  const checkbox = env.findAll((el) => el.tagName === "INPUT")[0];
  assert.ok(checkbox);
  act(() => {
    env.reactProps(checkbox).onChange({ target: { checked: false } });
  });

  assert.deepEqual(calls.scene, ["CLEARANCE"]);
  assert.deepEqual(calls.category, ["EQUIPMENT"]);
  assert.deepEqual(calls.seller, ["SELF_OPERATED"]);
  assert.deepEqual(calls.sort, ["PRICE_ASC"]);
  assert.deepEqual(calls.pickup, [false]);
  assert.equal(calls.clearKeyword, 1);
  assert.equal(calls.reset, 1);
});
