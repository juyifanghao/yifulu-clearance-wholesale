import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { renderToStaticMarkup } = admin("react-dom/server");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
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
    setAttribute(name, value) {
      const key = String(name).toLowerCase();
      const val = String(value);
      this.attributes.set(key, val);
      if (key === "class") this.className = val;
      if (key === "value") this.value = val;
      if (key === "type") this.type = val;
      if (key === "disabled") this.disabled = true;
    }
    getAttribute(name) {
      const key = String(name).toLowerCase();
      if (key === "type" && this.type) return this.type;
      return this.attributes.get(key) ?? null;
    }
    removeAttribute(name) {
      const key = String(name).toLowerCase();
      this.attributes.delete(key);
      if (key === "disabled") this.disabled = false;
    }
    hasAttribute(name) {
      return this.attributes.has(String(name).toLowerCase());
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

  const doc = new FakeNode(9);
  doc.defaultView = host;
  doc.documentElement = new FakeElement("HTML", doc);
  doc.body = new FakeElement("BODY", doc);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createElementNS = (_ns, tag) => new FakeElement(tag, doc);
  doc.createTextNode = (text) => new FakeTextNode(text, doc);
  doc.createComment = (text) => new FakeTextNode(text, doc);
  host.document = doc;
  return { window: host, document: doc, HTMLElement: FakeElement, Node: FakeNode };
}

function walkElements(root, predicate, out = []) {
  if (!root || !root.childNodes) return out;
  for (const child of root.childNodes) {
    if (child.nodeType === 1) {
      if (predicate(child)) out.push(child);
      walkElements(child, predicate, out);
    }
  }
  return out;
}

function reactPropsOf(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

async function withFakeDom(fn) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevNode = globalThis.Node;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;

  const dom = createFakeDom();
  globalThis.window = dom.window;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.Node = dom.Node;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await fn({ dom, container, root });
  } finally {
    await act(async () => {
      root.unmount();
    });
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevHTMLElement === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = prevHTMLElement;
    if (prevNode === undefined) delete globalThis.Node;
    else globalThis.Node = prevNode;
    if (prevAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    else globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
  }
}

const apiHarness = {
  loadCatalogDetail: async () => {
    throw new Error("loadCatalogDetail mock not configured");
  },
  requestQuotation: async () => ({ id: "quo_1" }),
  requestAppointment: async () => ({ id: "apt_1" }),
  loadShop: async () => null,
};
globalThis.__b03DetailHarness = apiHarness;

async function loadModules() {
  const entry = "virtual:b03-detail-issues-test";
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
            name: "b03-detail-harness",
            enforce: "pre",
            resolveId(id, importer) {
              if (id === entry) return "\0" + entry;
              if (
                importer &&
                importer.replaceAll("\\", "/").includes("/pages/storefront/") &&
                (id === "./storefrontApi" || id === "../storefrontApi")
              ) {
                return "\0mock-b03-storefront-api";
              }
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { ProductDetailModal } from "/@fs/${srcRoot}pages/storefront/ProductDetailModal.tsx";`,
                  `export * as detailMatrix from "/@fs/${srcRoot}pages/storefront/product-detail/productDetailMatrix.ts";`,
                  `export * as format from "/@fs/${srcRoot}pages/storefront/storefrontFormat.ts";`,
                  `export * as inquiryDrawer from "/@fs/${srcRoot}pages/storefront/product-detail/ProductInquiryDrawer.tsx";`,
                  `export * as errorCatalog from "/@fs/${srcRoot}domain/errorCatalog.ts";`,
                ].join("\n");
              }
              if (id === "\0mock-b03-storefront-api") {
                return [
                  `import { formatSurfaceError } from "/@fs/${srcRoot}domain/errorCatalog.ts";`,
                  `export const storefrontApi = {`,
                  `  loadCatalogDetail: (id) => globalThis.__b03DetailHarness.loadCatalogDetail(id),`,
                  `  requestQuotation: (...args) => globalThis.__b03DetailHarness.requestQuotation(...args),`,
                  `  requestAppointment: (...args) => globalThis.__b03DetailHarness.requestAppointment(...args),`,
                  `  loadShop: (...args) => globalThis.__b03DetailHarness.loadShop?.(...args) ?? Promise.resolve(null),`,
                  `};`,
                  `export function shopLogoUrl(merchantId) {`,
                  `  return \`/api/shops/\${encodeURIComponent(merchantId)}/logo\`;`,
                  `}`,
                  `export function translateStorefrontError(cause, fallback = "操作失败") {`,
                  `  return formatSurfaceError(cause, "buyer", fallback);`,
                  `}`,
                  `export function getCachedListingImage() { return null; }`,
                  `export async function loadListingImage() { return null; }`,
                  `export function resolveEvidenceImageUrl() { return ""; }`,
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

const { ProductDetailModal, detailMatrix, format, inquiryDrawer, errorCatalog } =
  await loadModules();

const CATEGORIES = [
  { code: "SHELVING", name: "商超货架", enabled: true },
  { code: "PACKAGING", name: "包装耗材", enabled: true },
];

function noop() {}

function baseProps(initialItem, overrides = {}) {
  return {
    initialItem,
    categories: CATEGORIES,
    isLoggedIn: true,
    onClose: noop,
    onGoHome: noop,
    onSelectCategory: noop,
    onOpenShop: noop,
    onBuyNow: noop,
    onAddBatchToCart: async () => {},
    onRequireLogin: noop,
    onOpenMyQuotes: noop,
    onNotify: noop,
    ...overrides,
  };
}

function findButton(container, label) {
  return walkElements(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes(label),
  )[0];
}

test("#371: sold-out initial SKU initializes draft to 0 and computeProductDetailMatrix ignores unpurchasable SKUs", () => {
  const soldOutSku = {
    listingId: "lst_soldout",
    offerId: "off_1",
    skuCode: "SKU-ZERO",
    title: "售罄款",
    specs: { 颜色: "红" },
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 5,
    tiers: [{ threshold: 1, unitPriceCents: 1000 }],
    priceCents: 1000,
    available: 0,
    availability: "SOLD_OUT",
  };
  const inStockSku = {
    ...soldOutSku,
    listingId: "lst_instock",
    offerId: "off_2",
    skuCode: "SKU-OK",
    title: "在售款",
    specs: { 颜色: "蓝" },
    available: 50,
    availability: "AVAILABLE",
  };
  const lowStockNonWaived = {
    ...soldOutSku,
    listingId: "lst_low",
    offerId: "off_3",
    skuCode: "SKU-LOW",
    title: "低于起批库存款",
    specs: { 颜色: "绿" },
    available: 4,
    availability: "AVAILABLE",
  };

  // Initial draft for sold-out item must be "0", not minOrderQty ("10")
  const soldOutInitial = {
    id: "lst_soldout",
    scene: "WHOLESALE",
    merchantId: "m_1",
    merchantName: "源头工厂",
    available: 0,
    availability: "SOLD_OUT",
    title: "多规格测试品",
    category: "PACKAGING",
    priceCents: 1000,
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 5,
    tiers: [{ threshold: 1, unitPriceCents: 1000 }],
    siblingSkus: [soldOutSku, inStockSku, lowStockNonWaived],
  };

  assert.deepEqual(detailMatrix.initialSkuDraftsForItem(soldOutInitial), {
    lst_soldout: "0",
  });
  assert.equal(
    detailMatrix.isWholesaleSkuPurchasable(lowStockNonWaived, undefined),
    false,
    "available < minOrderQty without waiver must be unpurchasable",
  );
  assert.equal(
    detailMatrix.isWholesaleSkuPurchasable(
      { ...lowStockNonWaived, purchaseStep: 2 },
      {
        id: "mix_1",
        enabled: true,
        thresholdType: "QUANTITY",
        minimum: 10,
        waiveSkuMinimum: true,
      },
    ),
    true,
    "available >= purchaseStep with waiveSkuMinimum must be purchasable",
  );

  // Even if stale draft has non-zero qty on sold-out/low-stock SKU, matrix must ignore it so in-stock sibling can order
  const summary = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: [soldOutSku, inStockSku, lowStockNonWaived],
    skuDrafts: { lst_soldout: "10", lst_low: "10", lst_instock: "10" },
    mixedPolicy: undefined,
    unit: "箱",
  });
  assert.equal(summary.selectedSkuCount, 1);
  assert.equal(summary.entries[0].sku.listingId, "lst_instock");
  assert.equal(summary.totalQty, 10);
  assert.equal(summary.buyNowError, "");
  assert.equal(summary.addCartError, "");

  // SSR render of sold-out initial multi-SKU item must have 0 selected SKUs, not 1
  const html = renderToStaticMarkup(
    createElement(ProductDetailModal, baseProps(soldOutInitial)),
  );
  assert.match(html, /已选 <b>0<\/b> 款规格/);
});

test("#372: clearance SOLD_OUT and RESERVED disable quotation & appointment buttons and translate OUT_OF_STOCK cleanly", async () => {
  const clearanceSoldOut = {
    id: "lst_clr_sold",
    scene: "CLEARANCE",
    merchantId: "m_1",
    merchantName: "自营清仓仓",
    available: 0,
    availability: "SOLD_OUT",
    title: "已售罄货架整批",
    category: "SHELVING",
    priceCents: 500000,
    saleMode: "TAKE_ALL",
    negotiable: true,
  };
  const clearanceReserved = {
    ...clearanceSoldOut,
    id: "lst_clr_rsv",
    availability: "RESERVED",
    title: "已预订货架整批",
  };

  apiHarness.loadCatalogDetail = async (id) =>
    id === clearanceSoldOut.id ? clearanceSoldOut : clearanceReserved;

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          baseProps(clearanceSoldOut, { initialAction: "bid" }),
        ),
      );
    });
    const bidBtn = findButton(container, "在线议价");
    const visitBtn = findButton(container, "预约看货");
    assert.equal(bidBtn.disabled, true);
    assert.equal(visitBtn.disabled, true);
    assert.equal(
      bidBtn.getAttribute("title"),
      "该清仓货源已售罄，暂不可议价或预约看货",
    );
    assert.equal(
      visitBtn.getAttribute("title"),
      "该清仓货源已售罄，暂不可议价或预约看货",
    );
    // Drawer must not auto-open for sold-out item even with initialAction="bid"
    assert.equal(
      walkElements(container, (el) => el.getAttribute("role") === "dialog").length,
      0,
    );

    await act(async () => {
      root.render(createElement(ProductDetailModal, baseProps(clearanceReserved)));
    });
    const rsvBidBtn = findButton(container, "在线议价");
    const rsvVisitBtn = findButton(container, "预约看货");
    assert.equal(rsvBidBtn.disabled, true);
    assert.equal(rsvVisitBtn.disabled, true);
    assert.equal(
      rsvBidBtn.getAttribute("title"),
      "该批次已被预订，暂不可议价或预约看货",
    );
    assert.equal(
      rsvVisitBtn.getAttribute("title"),
      "该批次已被预订，暂不可议价或预约看货",
    );
  });

  // Appointment error translation for OUT_OF_STOCK & LOT_ALREADY_SOLD
  assert.equal(
    inquiryDrawer.translateAppointmentError({ code: "OUT_OF_STOCK" }),
    "该清仓货源已售罄或已被预订，暂无法预约看货",
  );
  assert.equal(
    inquiryDrawer.translateAppointmentError({ code: "LOT_ALREADY_SOLD" }),
    "该清仓货源已售罄或已被预订，暂无法预约看货",
  );
});

test("#373: single-SKU waiveSkuMinimum wholesale allows < minOrderQty for add-to-cart while gating buy-now at minOrderQty", async () => {
  const singleWaiveItem = {
    id: "lst_single_waive",
    scene: "WHOLESALE",
    merchantId: "m_2",
    merchantName: "混批纸箱厂",
    available: 100,
    availability: "AVAILABLE",
    title: "单规格混批免起批纸箱",
    category: "PACKAGING",
    priceCents: 500,
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    mixedGroupId: "mix_single",
    mixedPolicy: {
      id: "mix_single",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 10,
      waiveSkuMinimum: true,
      quantityUnit: "箱",
    },
    tiers: [
      { threshold: 1, unitPriceCents: 500 },
      { threshold: 50, unitPriceCents: 420 },
    ],
  };

  const addedPayloads = [];
  apiHarness.loadCatalogDetail = async () => singleWaiveItem;

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          baseProps(singleWaiveItem, {
            onAddBatchToCart: async (entries) => {
              addedPayloads.push(entries);
            },
          }),
        ),
      );
    });

    const minusBtn = walkElements(
      container,
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "减少数量",
    )[0];
    assert.equal(
      minusBtn.disabled,
      false,
      "minus button must NOT be disabled at minOrderQty=10 when waiveSkuMinimum allows cartMinQty=2",
    );

    // Step down from 10 to 8
    await act(async () => {
      reactPropsOf(minusBtn).onClick();
    });

    const qtyInput = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "采购数量",
    )[0];
    assert.equal(qtyInput.value, "8");
    assert.equal(qtyInput.getAttribute("min"), "2");

    // Blur should keep 8 instead of snapping back up to 10
    await act(async () => {
      reactPropsOf(qtyInput).onBlur();
    });
    assert.equal(qtyInput.value, "8");

    const addCartBtn = findButton(container, "加入进货单");
    const buyNowBtn = findButton(container, "立即订购");
    assert.equal(addCartBtn.disabled, false, "add-to-cart must be enabled at qty=8");
    assert.equal(buyNowBtn.disabled, true, "buy-now must be disabled below minOrderQty=10");

    // Non-error guidance hint must appear (not red alert)
    assert.equal(
      walkElements(container, (el) => el.className.includes("sf-inline-alert")).length,
      0,
    );
    const notice = walkElements(container, (el) =>
      el.className.includes("sf-inline-notice"),
    )[0];
    assert.ok(notice, "guidance notice must render");
    assert.match(
      notice.textContent,
      /当前低于单款起批量（10箱），可先加入进货单与同店其他商品凑满混批门槛后结算/,
    );

    // Clicking add-to-cart must submit qty=8, not snapped to 10
    await act(async () => {
      reactPropsOf(addCartBtn).onClick();
    });
    assert.deepEqual(addedPayloads, [[{ listingId: "lst_single_waive", quantity: 8 }]]);
  });
});

test("#374: formatTierColumns preserves raw threshold while adding clickQty so Tier 1 highlights when minOrderQty > 1", () => {
  const tiers = [
    { threshold: 1, unitPriceCents: 1200 },
    { threshold: 50, unitPriceCents: 1000 },
    { threshold: 200, unitPriceCents: 850 },
  ];
  const cols = format.formatTierColumns(tiers, 10, "箱");
  assert.equal(cols.length, 3);
  assert.equal(cols[0].threshold, 1, "raw backend threshold must be preserved");
  assert.equal(cols[0].clickQty, 10, "clickQty must clamp to minOrderQty");
  assert.equal(cols[0].rangeLabel, "10~49箱");

  const matchedAtMoq = format.matchWholesaleTier(tiers, 10);
  assert.equal(
    matchedAtMoq?.threshold === cols[0].threshold,
    true,
    "Tier 1 must match when qty === minOrderQty > 1",
  );

  // Verify SSR highlights Tier 1 button with is-active
  const item = {
    id: "lst_tier1",
    scene: "WHOLESALE",
    merchantId: "m_2",
    merchantName: "源头工厂",
    available: 500,
    availability: "AVAILABLE",
    title: "阶梯一高亮测试品",
    category: "PACKAGING",
    priceCents: 1200,
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 5,
    tiers,
  };
  const html = renderToStaticMarkup(createElement(ProductDetailModal, baseProps(item)));
  assert.match(html, /sf-tier-col sf-tier-col-btn is-active/);
});

test("#375: mid-session delisted sibling SKU rolls back to valid SKU and shows inline notice without wiping out modal", async () => {
  const skuA = {
    listingId: "lst_a",
    offerId: "off_a",
    skuCode: "A",
    title: "规格A",
    specs: { 规格: "A款" },
    unit: "箱",
    minOrderQty: 5,
    purchaseStep: 5,
    tiers: [{ threshold: 1, unitPriceCents: 1000 }],
    priceCents: 1000,
    available: 100,
    availability: "AVAILABLE",
  };
  const skuB = {
    ...skuA,
    listingId: "lst_b",
    offerId: "off_b",
    skuCode: "B",
    title: "规格B",
    specs: { 规格: "B款" },
  };
  const detailA = {
    id: "lst_a",
    scene: "WHOLESALE",
    merchantId: "m_1",
    merchantName: "源头工厂",
    available: 100,
    availability: "AVAILABLE",
    title: "多规格商品A",
    category: "PACKAGING",
    priceCents: 1000,
    unit: "箱",
    minOrderQty: 5,
    purchaseStep: 5,
    tiers: [{ threshold: 1, unitPriceCents: 1000 }],
    siblingSkus: [skuA, skuB],
  };

  const unavailableNotified = [];
  apiHarness.loadCatalogDetail = async (id) => {
    if (id === "lst_a") return detailA;
    const err = new Error("LISTING_NOT_PUBLISHED");
    err.code = "LISTING_NOT_PUBLISHED";
    err.status = 409;
    throw err;
  };

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          baseProps(detailA, {
            onListingUnavailable: (id) => unavailableNotified.push(id),
          }),
        ),
      );
    });

    // Click sibling B which returns LISTING_NOT_PUBLISHED
    const skuBBtn = findButton(container, "B款");
    assert.ok(skuBBtn);
    await act(async () => {
      reactPropsOf(skuBBtn).onClick();
    });

    // Modal must NOT be wiped out by page-level product-unavailable-state
    assert.equal(
      walkElements(
        container,
        (el) => el.getAttribute("data-testid") === "product-unavailable-state",
      ).length,
      0,
    );
    // Must remain on valid detail A and show inline notice + mark B as delisted
    assert.match(container.textContent, /多规格商品A/);
    assert.match(container.textContent, /所选规格已下架，请选购其他在售规格/);
    assert.match(container.textContent, /已下架/);
    assert.deepEqual(unavailableNotified, ["lst_b"]);
  });
});

test("#377: inline alert sits below CTA buttons, inquiry drawer enforces maxLength=1000 & min=today + past-date guard, and errorCatalog translates INVALID_QUOTE_MESSAGE & INVALID_MESSAGE", async () => {
  // 1) Alert rendered BELOW .sf-detail-cta-row so blurring qty never shifts buttons upward
  const soldOutClearance = {
    id: "lst_clr_alert",
    scene: "CLEARANCE",
    merchantId: "m_1",
    merchantName: "清仓仓",
    available: 0,
    availability: "SOLD_OUT",
    title: "测试按钮防抖动",
    category: "SHELVING",
    priceCents: 200000,
    saleMode: "TAKE_ALL",
    negotiable: true,
  };
  const html = renderToStaticMarkup(
    createElement(ProductDetailModal, baseProps(soldOutClearance)),
  );
  const ctaIdx = html.indexOf("sf-detail-cta-row");
  const alertIdx = html.indexOf("sf-inline-alert");
  assert.ok(ctaIdx > 0 && alertIdx > 0, "both CTA row and inline alert must render");
  assert.ok(
    alertIdx > ctaIdx,
    "sf-inline-alert must render AFTER sf-detail-cta-row to prevent 53.5px blur layout shift",
  );

  // 2) Inquiry drawer bounds: maxLength=1000, counter, min=today, past-date rejection
  const todayIso = inquiryDrawer.getLocalTodayIsoDate();
  const activeClearance = {
    ...soldOutClearance,
    id: "lst_clr_active",
    available: 1,
    availability: "AVAILABLE",
  };
  let appointCalled = 0;
  apiHarness.requestAppointment = async () => {
    appointCalled += 1;
    return { id: "apt_should_not_run" };
  };

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(inquiryDrawer.ProductInquiryDrawer, {
          mode: "bid",
          openToken: 1,
          hidden: false,
          detail: activeClearance,
          isTakeAll: true,
          safeQty: 1,
          parsedQty: 1,
          minQty: 1,
          stepQty: 1,
          unit: "批",
          estTotalCents: 200000,
          isLoggedIn: true,
          onClose: noop,
          onRequireLogin: noop,
          onOpenMyQuotes: noop,
          onUnavailable: noop,
          onNotify: noop,
        }),
      );
    });
    const bidNoteInput = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "text",
    )[0];
    assert.equal(
      Number(bidNoteInput.getAttribute("maxlength") ?? bidNoteInput.maxLength),
      1000,
    );
    assert.match(container.textContent, /0\/1000/);

    await act(async () => {
      root.render(
        createElement(inquiryDrawer.ProductInquiryDrawer, {
          mode: "visit",
          openToken: 2,
          hidden: false,
          detail: activeClearance,
          isTakeAll: true,
          safeQty: 1,
          parsedQty: 1,
          minQty: 1,
          stepQty: 1,
          unit: "批",
          estTotalCents: 200000,
          isLoggedIn: true,
          onClose: noop,
          onRequireLogin: noop,
          onOpenMyQuotes: noop,
          onUnavailable: noop,
          onNotify: noop,
        }),
      );
    });
    const dateInput = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "date",
    )[0];
    const visitNoteInput = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "text",
    )[0];
    assert.equal(dateInput.getAttribute("min"), todayIso);
    assert.equal(
      Number(visitNoteInput.getAttribute("maxlength") ?? visitNoteInput.maxLength),
      1000,
    );
    assert.match(container.textContent, /0\/1000/);

    // Past date must be blocked client-side before API call
    await act(async () => {
      reactPropsOf(dateInput).onChange({ target: { value: "2020-01-01" } });
    });
    const visitForm = walkElements(container, (el) => el.tagName === "FORM")[0];
    await act(async () => {
      await reactPropsOf(visitForm).onSubmit({ preventDefault() {} });
    });
    assert.equal(appointCalled, 0, "past date must not submit to API");
    assert.match(container.textContent, /不能早于今天/);
  });

  // 3) errorCatalog translations
  assert.equal(
    errorCatalog.resolveErrorMessage("INVALID_QUOTE_MESSAGE", "buyer"),
    "议价备注不能为空且长度不能超过 1000 字",
  );
  assert.equal(
    errorCatalog.resolveErrorMessage("INVALID_MESSAGE", "buyer"),
    "留言备注不能为空且长度不能超过 1000 字",
  );
});

test("#378 & #360 CSS: clearance shop guarantee copy, SOLD_OUT/RESERVED stock pill classes, RESERVED trade copy, and .sf-shop-logo-img rule", () => {
  const reservedClearance = {
    id: "lst_clr_378_rsv",
    scene: "CLEARANCE",
    merchantId: "m_1",
    merchantName: "自营清仓仓",
    available: 0,
    availability: "RESERVED",
    title: "已预订清仓整批",
    category: "SHELVING",
    priceCents: 300000,
    saleMode: "TAKE_ALL",
    negotiable: true,
  };
  const soldOutPieceClearance = {
    ...reservedClearance,
    id: "lst_clr_378_sold",
    availability: "SOLD_OUT",
    saleMode: "PIECE",
    minOrderQty: 1,
    purchaseStep: 1,
  };
  const wholesaleItem = {
    id: "lst_ws_378",
    scene: "WHOLESALE",
    merchantId: "m_2",
    merchantName: "源头批发厂",
    available: 100,
    availability: "AVAILABLE",
    title: "批发品",
    category: "PACKAGING",
    priceCents: 1000,
    unit: "箱",
    minOrderQty: 5,
    purchaseStep: 1,
    tiers: [{ threshold: 1, unitPriceCents: 1000 }],
  };

  const rsvHtml = renderToStaticMarkup(
    createElement(ProductDetailModal, baseProps(reservedClearance)),
  );
  assert.match(rsvHtml, /实拍验货 · 资质核验/);
  assert.doesNotMatch(rsvHtml, /阶梯批价 · 下单锁库/);
  assert.match(rsvHtml, /class="sf-stock-pill is-reserved"/);
  assert.match(rsvHtml, /该批次已被其他买家预订，待支付完成或超时释放/);

  const soldHtml = renderToStaticMarkup(
    createElement(ProductDetailModal, baseProps(soldOutPieceClearance)),
  );
  assert.match(soldHtml, /class="sf-stock-pill is-sold-out"/);
  assert.match(soldHtml, /该清仓货源已售罄/);

  const wsHtml = renderToStaticMarkup(
    createElement(ProductDetailModal, baseProps(wholesaleItem)),
  );
  assert.match(wsHtml, /阶梯批价 · 下单锁库/);

  // Verify CSS rules for #378 and #360 (extracted to 10-detail-status-and-logo.css and imported from storefront.css)
  const entryCss = readFileSync(
    new URL("../../clients/admin-web/src/storefront.css", import.meta.url),
    "utf8",
  );
  assert.match(entryCss, /@import\s+"\.\/styles\/storefront\/10-detail-status-and-logo\.css";/);
  const css = readFileSync(
    new URL(
      "../../clients/admin-web/src/styles/storefront/10-detail-status-and-logo.css",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(css, /\.sf-stock-pill\.is-sold-out\s*\{/);
  assert.match(css, /\.sf-stock-pill\.is-reserved\s*\{/);
  assert.match(css, /\.sf-shop-logo-lg\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.sf-shop-avatar\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(
    css,
    /\.sf-shop-logo-img\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*cover;/s,
  );
  assert.match(css, /\.sf-user-kpi-grid\.is-three-col\s*\{[^}]*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
});

test("#389 (#360 residual): ProductDetailModal loads shop logoRef, renders <img> inside .sf-shop-avatar, guards stale switches, and falls back on error/missing", async () => {
  const itemA = {
    id: "lst_logo_a",
    scene: "WHOLESALE",
    merchantId: "m_logo_a",
    merchantName: "星辰包装厂",
    available: 50,
    availability: "AVAILABLE",
    title: "测试胶带A",
    category: "PACKAGING",
    priceCents: 1000,
    unit: "箱",
    minOrderQty: 1,
    purchaseStep: 1,
    tiers: [{ threshold: 1, unitPriceCents: 1000 }],
  };
  const itemB = {
    ...itemA,
    id: "lst_logo_b",
    merchantId: "m_logo_b",
    merchantName: "无标商行",
    title: "测试胶带B",
  };

  let resolveSlowShopA;
  const prevLoadCatalog = apiHarness.loadCatalogDetail;
  const prevLoadShop = apiHarness.loadShop;
  apiHarness.loadCatalogDetail = async (id) => (id === itemA.id ? itemA : itemB);
  apiHarness.loadShop = async (merchantId) => {
    if (merchantId === "m_logo_a") {
      return { merchantId: "m_logo_a", shopName: "星辰包装厂", logoRef: "ev_logo_a" };
    }
    return { merchantId: "m_logo_b", shopName: "无标商行", logoRef: "" };
  };

  try {
    await withFakeDom(async ({ container, root }) => {
      await act(async () => {
        root.render(createElement(ProductDetailModal, baseProps(itemA)));
        await flushMicrotasks(8);
      });

      const avatarA = walkElements(container, (el) => el.className.includes("sf-shop-avatar"))[0];
      assert.ok(avatarA);
      let img = walkElements(avatarA, (el) => el.tagName === "IMG" && el.className.includes("sf-shop-logo-img"))[0];
      assert.ok(img, "ProductDetailShopPanel must render <img> when shop has logoRef");
      assert.match(img.getAttribute("src"), /\/api\/shops\/m_logo_a\/logo$/);

      // Error fallback to initial char
      await act(async () => {
        reactPropsOf(img).onError();
        await flushMicrotasks(4);
      });
      assert.equal(
        walkElements(avatarA, (el) => el.tagName === "IMG").length,
        0,
        "Broken shop logo must fall back to merchant initial",
      );
      assert.equal(avatarA.textContent.trim(), "星");

      // Switch to merchant B (no logoRef) while a slow merchant A response resolves later
      apiHarness.loadShop = async (merchantId) => {
        if (merchantId === "m_logo_a") {
          return new Promise((r) => { resolveSlowShopA = r; });
        }
        return { merchantId: "m_logo_b", shopName: "无标商行" };
      };
      await act(async () => {
        root.render(createElement(ProductDetailModal, baseProps(itemA)));
        await flushMicrotasks(4);
      });
      await act(async () => {
        root.render(createElement(ProductDetailModal, baseProps(itemB)));
        await flushMicrotasks(8);
      });
      await act(async () => {
        resolveSlowShopA?.({ merchantId: "m_logo_a", shopName: "星辰包装厂", logoRef: "ev_stale_a" });
        await flushMicrotasks(8);
      });
      const avatarB = walkElements(container, (el) => el.className.includes("sf-shop-avatar"))[0];
      assert.equal(walkElements(avatarB, (el) => el.tagName === "IMG").length, 0);
      assert.equal(avatarB.textContent.trim(), "无");
    });
  } finally {
    apiHarness.loadCatalogDetail = prevLoadCatalog;
    apiHarness.loadShop = prevLoadShop;
  }
});
