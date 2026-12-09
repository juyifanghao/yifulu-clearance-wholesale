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

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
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
  set nodeValue(val) {
    this._nodeValue = val == null ? "" : String(val);
  }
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
    this.tagName =
      namespaceURI === "http://www.w3.org/1999/xhtml"
        ? tagName.toUpperCase()
        : tagName;
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this._attrs = new Map();
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get className() {
    return this._attrs.get("class") ?? "";
  }
  set className(val) {
    this._attrs.set("class", val == null ? "" : String(val));
  }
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
  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }
  focus() {}
  blur() {}
}

function findAll(node, predicate, results = []) {
  if (!node) return results;
  if (node.nodeType === 1 && predicate(node)) results.push(node);
  for (const child of node.childNodes ?? []) {
    findAll(child, predicate, results);
  }
  return results;
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : {};
}

function installFakeDom(t) {
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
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

  doc.defaultView = host;
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createElementNS = (ns, tag) => new FakeElement(tag, doc, ns);
  doc.createTextNode = (text) => {
    const node = new FakeNode(3, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createComment = (text) => {
    const node = new FakeNode(8, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement = new FakeElement("html", doc);
  doc.documentElement.appendChild(doc.body);
  doc.appendChild(doc.documentElement);

  const container = new FakeElement("div", doc);
  doc.body.appendChild(container);

  const globals = {
    window: host,
    document: doc,
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeNode,
    SVGElement: FakeElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const saved = new Map();
  for (const [k, v] of Object.entries(globals)) {
    saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, {
      configurable: true,
      writable: true,
      value: v,
    });
  }

  const roots = [];
  t.after(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount();
      });
    }
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  return {
    container,
    createTrackedRoot() {
      const root = createRoot(container);
      roots.push(root);
      return root;
    },
  };
}

function patchObject(t, target, overrides) {
  const originals = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    originals.set(k, target[k]);
    target[k] = v;
  }
  t.after(() => {
    for (const [k, v] of originals.entries()) {
      target[k] = v;
    }
  });
}

let viteServer;
let moduleRunner;
let mods;

before(async () => {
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
  const [cartModel, alignMod, cartDrawerMod, detailActionMod, buyerDataMod, rulesMod, apiMod] =
    await Promise.all([
      moduleRunner.import("/src/pages/storefront/cart/cartDrawerModel.ts"),
      moduleRunner.import("/src/pages/storefront/cart/cartAddAlignment.ts"),
      moduleRunner.import("/src/pages/storefront/CartDrawer.tsx"),
      moduleRunner.import(
        "/src/pages/storefront/product-detail/useProductDetailCartAction.ts",
      ),
      moduleRunner.import(
        "/src/pages/storefront/app/useStorefrontCatalogAndBuyerData.ts",
      ),
      moduleRunner.import("/src/pages/storefront/app/storefrontCatalogRules.ts"),
      moduleRunner.import("/src/pages/storefront/storefrontApi.ts"),
    ]);
  mods = {
    cartModel,
    alignMod,
    CartDrawer: cartDrawerMod.CartDrawer,
    useProductDetailCartAction: detailActionMod.useProductDetailCartAction,
    useStorefrontCatalogAndBuyerData:
      buyerDataMod.useStorefrontCatalogAndBuyerData,
    rulesMod,
    storefrontApi: apiMod.storefrontApi,
  };
});

after(async () => {
  await moduleRunner?.close();
  await viteServer?.close();
});

function makeLine(overrides = {}) {
  return {
    listingId: "lst_1",
    merchantId: "mer_1",
    quantity: 10,
    selected: true,
    title: "奇步长批发货源",
    unit: "件",
    minOrderQty: 10,
    purchaseStep: 3,
    unitPriceCents: 1500,
    lineSubtotalCents: 15000,
    available: 30,
    purchasable: true,
    statusCode: "OK",
    deliveryMethods: ["SHIP"],
    ...overrides,
  };
}

function makeGroup(overrides = {}) {
  const lines = overrides.lines ?? [makeLine()];
  return {
    merchantId: "mer_1",
    merchantName: "源头大厂店",
    sellerType: "FACTORY",
    merchantActive: true,
    lines,
    mixedProgress: [],
    selectedCount: lines.filter((l) => l.selected && l.statusCode === "OK").length,
    selectedGoodsCents: 15000,
    canCheckout: true,
    ...overrides,
  };
}

describe("B04 进货单与混批凑单核心修复回归 (#397-#401, #403, #408)", () => {
  test("#398 & #399: 奇步长混批豁免单调合法、免起批凑单中允许按步长调整且无死循环修复按钮", () => {
    const {
      isValidCartLineQty,
      minAllowedForLine,
      computeNextSteppedQty,
      computeSnappedDraftQty,
      computeLineFixQty,
    } = mods.cartModel;

    // #398: min=10, step=3, waive=true 必须兼容 3,6,9,12 以及 10,13,16
    for (const q of [3, 6, 9, 10, 12, 13, 16]) {
      assert.equal(isValidCartLineQty(q, 10, 3, true), true, `waived qty=${q}`);
    }
    for (const q of [1, 2, 4, 5, 7, 8, 11]) {
      assert.equal(isValidCartLineQty(q, 10, 3, true), false, `waived invalid qty=${q}`);
    }

    const line = makeLine({
      listingId: "lst_odd",
      mixedGroupId: "mix_odd",
      minOrderQty: 10,
      purchaseStep: 3,
      quantity: 6,
      available: 30,
      statusCode: "MIXED_THRESHOLD_NOT_MET",
    });
    const poolingGroup = makeGroup({
      lines: [line],
      mixedProgress: [
        {
          mixedGroupId: "mix_odd",
          thresholdType: "QUANTITY",
          minimum: 12,
          current: 6,
          shortfall: 6,
          satisfied: false,
          waiveSkuMinimum: true,
          skuMinimumWaived: false,
          quantityUnit: "件",
        },
      ],
    });

    // #399: 混批未达标时，minAllowedForLine 放宽至 purchaseStep=3
    assert.equal(minAllowedForLine(poolingGroup, line), 3);
    assert.equal(computeNextSteppedQty(poolingGroup, line, "6", -1), 3);
    assert.equal(computeNextSteppedQty(poolingGroup, line, "6", 1), 9);
    assert.equal(computeSnappedDraftQty(poolingGroup, line, "6"), 6);
    assert.equal(computeSnappedDraftQty(poolingGroup, line, "10"), 10);
    // 从 10 向下步进 -3 -> 落到合法步长 6（不会产出非法 7）
    assert.equal(computeNextSteppedQty(poolingGroup, line, "10", -1), 6);

    // #398: computeLineFixQty 在目标等于当前数量时必须返回 0，杜绝 10 -> 10 死循环
    assert.equal(
      computeLineFixQty(
        makeLine({
          statusCode: "INVALID_PURCHASE_STEP",
          minOrderQty: 10,
          purchaseStep: 3,
          quantity: 10,
        }),
        poolingGroup,
      ),
      0,
    );
    assert.equal(
      computeLineFixQty(
        makeLine({
          statusCode: "INVALID_PURCHASE_STEP",
          mixedGroupId: "mix_odd",
          minOrderQty: 10,
          purchaseStep: 3,
          quantity: 5,
        }),
        poolingGroup,
      ),
      3,
    );
  });

  test("#397 & #403: 现货不足但仍满足起批量时允许下调与一键改为最大，并展示调价更新提示", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CartDrawer, storefrontApi, cartModel } = mods;

    const line = makeLine({
      listingId: "lst_low",
      title: "热卖包装箱",
      quantity: 16,
      minOrderQty: 10,
      purchaseStep: 3,
      available: 14,
      purchasable: false,
      versionChanged: true,
      statusCode: "OUT_OF_STOCK",
    });
    const group = makeGroup({ lines: [line], canCheckout: false, selectedCount: 1 });

    // 14 向下按 min=10, step=3 吸附 -> 最大合法数量 13
    assert.equal(cartModel.isLineUnavailable(line, group), false);
    assert.equal(cartModel.computeLineFixQty(line, group), 13);
    assert.equal(cartModel.computeNextSteppedQty(group, line, "16", -1), 13);

    const cartChanges = [];
    patchObject(t, storefrontApi, {
      ensureListingImages: async () => ({}),
      changeCart: async (payload) => {
        cartChanges.push(payload);
        return {
          id: "cart_1",
          version: 2,
          ownerId: "u1",
          items: [],
          merchantGroups: [],
        };
      },
    });

    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CartDrawer, {
          open: true,
          isLoggedIn: true,
          cart: {
            id: "cart_1",
            version: 1,
            ownerId: "u1",
            items: [{ listingId: "lst_low", merchantId: "mer_1", quantity: 16, seenVersion: 0, selected: true }],
            merchantGroups: [group],
          },
          loading: false,
          onClose: () => {},
          onCartUpdated: () => {},
          onReloadCart: async () => {},
          onOpenShop: () => {},
          onOpenProductById: () => {},
          onCheckoutGroup: () => {},
          onOpenAuth: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    // #403: 价格或规则已更新提示 + 起批/现货元数据
    assert.ok(container.textContent.includes("价格或规则已更新"));
    assert.ok(container.textContent.includes("10件起批"));
    assert.ok(container.textContent.includes("现货 14件"));
    // #397: 展示剩余库存与“改为最大 13件”按钮，且勾选框与减号按钮未被禁用
    assert.ok(container.textContent.includes("当前仅剩 14件"));
    const checkbox = findAll(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "勾选 热卖包装箱",
    )[0];
    assert.equal(checkbox.disabled, false);
    const decBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "减少数量",
    )[0];
    assert.equal(decBtn.disabled, false);

    const fixBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("改为最大 13件"),
    )[0];
    assert.ok(fixBtn, "应渲染「改为最大 13件」一键修复按钮");
    await act(async () => {
      getReactProps(fixBtn).onClick();
      await flushMicrotasks();
    });
    assert.deepEqual(cartChanges, [
      { listingId: "lst_low", quantity: 13, expectedVersion: 1, selected: true },
    ]);
  });

  test("#400 & #408: 已勾选下架商品可取消勾选、整店取消全选同步清除失效项、配送冲突拦截去结算", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CartDrawer, storefrontApi, cartModel } = mods;

    const shipLine = makeLine({
      listingId: "lst_ship",
      title: "仅快递商品",
      selected: true,
      statusCode: "OK",
      deliveryMethods: ["SHIP"],
    });
    const pickupLine = makeLine({
      listingId: "lst_pickup",
      title: "仅自提商品",
      selected: true,
      statusCode: "OK",
      deliveryMethods: ["PICKUP"],
    });
    const deadSelected = makeLine({
      listingId: "lst_dead_sel",
      title: "已下架但勾选商品",
      selected: true,
      purchasable: false,
      statusCode: "UNPUBLISHED",
    });
    const deadUnselected = makeLine({
      listingId: "lst_dead_off",
      title: "已下架未勾选商品",
      selected: false,
      purchasable: false,
      statusCode: "UNPUBLISHED",
    });

    const conflictGroup = makeGroup({
      lines: [shipLine, pickupLine, deadSelected, deadUnselected],
      selectedCount: 2,
      canCheckout: true,
    });

    // #400: 取消全选必须包含已勾选的失效商品；全选则忽略失效商品
    const deselectAll = cartModel.buildToggleShopAllPatch(conflictGroup, false);
    assert.deepEqual(
      deselectAll.map((p) => p.listingId),
      ["lst_ship", "lst_pickup", "lst_dead_sel"],
    );
    const selectAll = cartModel.buildToggleShopAllPatch(
      makeGroup({
        lines: [
          { ...shipLine, selected: false },
          deadUnselected,
        ],
      }),
      true,
    );
    assert.deepEqual(
      selectAll.map((p) => p.listingId),
      ["lst_ship"],
    );

    // #408: 配送方式交集为空时拦截结算并给出明确指引
    const summary = cartModel.computeGroupSelectionSummary(conflictGroup);
    assert.equal(summary.hasDeliveryConflict, true);
    assert.equal(summary.canCheckout, false);
    assert.equal(
      summary.blockedHint,
      "所选商品配送方式冲突（仅快递与仅自提不可合单），请分批勾选结算",
    );
    assert.deepEqual(cartModel.buildGroupCheckoutSelections(conflictGroup), []);

    // 存在共同配送方式时允许结算
    const compatibleGroup = makeGroup({
      lines: [
        shipLine,
        makeLine({
          listingId: "lst_both",
          selected: true,
          statusCode: "OK",
          deliveryMethods: ["PICKUP", "SHIP"],
        }),
      ],
      selectedCount: 2,
      canCheckout: true,
    });
    assert.equal(cartModel.hasSelectedDeliveryConflict(compatibleGroup), false);
    assert.equal(cartModel.computeGroupSelectionSummary(compatibleGroup).canCheckout, true);
    assert.equal(cartModel.buildGroupCheckoutSelections(compatibleGroup).length, 2);

    patchObject(t, storefrontApi, { ensureListingImages: async () => ({}) });
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CartDrawer, {
          open: true,
          isLoggedIn: true,
          cart: {
            id: "cart_c",
            version: 3,
            ownerId: "u1",
            items: [],
            merchantGroups: [conflictGroup],
          },
          loading: false,
          onClose: () => {},
          onCartUpdated: () => {},
          onReloadCart: async () => {},
          onOpenShop: () => {},
          onOpenProductById: () => {},
          onCheckoutGroup: () => {},
          onOpenAuth: () => {},
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    // #400 DOM: 已勾选的下架商品允许取消勾选，未勾选的下架商品保持禁用
    const deadSelBox = findAll(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "勾选 已下架但勾选商品",
    )[0];
    const deadOffBox = findAll(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "勾选 已下架未勾选商品",
    )[0];
    assert.equal(deadSelBox.disabled, false);
    assert.equal(deadOffBox.disabled, true);

    // #408 DOM: 去结算禁用且展示配送冲突提示
    const checkoutBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "去结算",
    )[0];
    assert.equal(checkoutBtn.disabled, true);
    assert.ok(
      container.textContent.includes(
        "所选商品配送方式冲突（仅快递与仅自提不可合单），请分批勾选结算",
      ),
    );
  });

  test("#401: 奇步长商品连续快捷加购、详情重复加购与再次购买均自动对齐合法步长且不触发 422", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const {
      alignMod,
      rulesMod,
      useProductDetailCartAction,
      useStorefrontCatalogAndBuyerData,
      storefrontApi,
    } = mods;

    const oddCatalogItem = {
      id: "lst_odd_401",
      scene: "WHOLESALE",
      merchantId: "mer_1",
      merchantName: "源头大厂",
      sellerType: "FACTORY",
      category: "GENERAL",
      title: "奇步长钢丝绳",
      unit: "件",
      minOrderQty: 10,
      purchaseStep: 3,
      priceCents: 1000,
      available: 25,
      availability: "AVAILABLE",
      deliveryMethods: ["SHIP"],
    };
    const sellability = rulesMod.resolveCatalogItemSellability(oddCatalogItem);

    // 1. 纯模型: 首次加起批量 10；第二次加步长 +3 -> 13；满库存时返回 at_max_stock
    const firstPlan = alignMod.planQuickAddToCart(null, oddCatalogItem, sellability);
    assert.equal(firstPlan.mode, "add");
    assert.equal(firstPlan.addedQty, 10);

    const cartWith10 = {
      id: "c1",
      version: 1,
      ownerId: "u1",
      items: [{ listingId: "lst_odd_401", merchantId: "mer_1", quantity: 10, seenVersion: 0, selected: true }],
      merchantGroups: [
        makeGroup({
          lines: [
            makeLine({
              listingId: "lst_odd_401",
              quantity: 10,
              minOrderQty: 10,
              purchaseStep: 3,
              available: 25,
            }),
          ],
        }),
      ],
    };
    const secondPlan = alignMod.planQuickAddToCart(cartWith10, oddCatalogItem, sellability);
    assert.equal(secondPlan.mode, "add");
    assert.equal(secondPlan.addedQty, 3);
    assert.equal(secondPlan.nextQty, 13);

    const cartAtMax = {
      ...cartWith10,
      merchantGroups: [
        makeGroup({
          lines: [
            makeLine({
              listingId: "lst_odd_401",
              quantity: 25,
              minOrderQty: 10,
              purchaseStep: 3,
              available: 25,
            }),
          ],
        }),
      ],
    };
    const maxPlan = alignMod.planQuickAddToCart(cartAtMax, oddCatalogItem, sellability);
    assert.equal(maxPlan.mode, "at_max_stock");

    // 2. 复购/详情重复加购: 车内 10 件 + 再加 10 件 -> 对齐到 19 件（(19-10)%3===0）
    const batchPlan = alignMod.planBatchCartAddMutations(cartWith10, [
      { listingId: "lst_odd_401", quantity: 10 },
    ]);
    assert.equal(batchPlan.needsExplicitQuantity, true);
    assert.deepEqual(batchPlan.mutations, [
      { listingId: "lst_odd_401", quantity: 19, selected: true },
    ]);

    // 3. useProductDetailCartAction 传入 cart 时自动对齐 delta=9 (10+9=19)
    const detailBatches = [];
    let detailHook;
    function DetailHarness() {
      detailHook = useProductDetailCartAction({
        detail: oddCatalogItem,
        cart: cartWith10,
        unavailableReason: "",
        itemResetSeq: 0,
        isMultiSku: false,
        parsedQty: 10,
        minQty: 10,
        stepQty: 3,
        unit: "件",
        matrixSummary: { entries: [], addCartError: "", buyNowError: "" },
        singleWaiveMin: false,
        cartMinQty: 10,
        isLoggedIn: true,
        clearErrors: () => {},
        setInlineError: () => {},
        onAddBatchToCart: async (entries) => {
          detailBatches.push(entries);
        },
        onListingUnavailable: () => {},
        onRequireLogin: () => {},
        onNotify: () => {},
      });
      return null;
    }
    const detailRoot = createTrackedRoot();
    await act(async () => {
      detailRoot.render(createElement(DetailHarness));
      await flushMicrotasks();
    });
    await act(async () => {
      await detailHook.triggerAddCart();
      await flushMicrotasks();
    });
    assert.deepEqual(detailBatches, [[{ listingId: "lst_odd_401", quantity: 9 }]]);

    // 4. useStorefrontCatalogAndBuyerData 连续快捷加购 + 再次购买端到端验证
    const addCalls = [];
    const batchCalls = [];
    const notifications = [];
    let serverCartQty = 0;
    const makeServerCart = (qty) => ({
      id: "c1",
      version: qty,
      ownerId: "u_buyer",
      items:
        qty > 0
          ? [{ listingId: "lst_odd_401", merchantId: "mer_1", quantity: qty, seenVersion: 0, selected: true }]
          : [],
      merchantGroups:
        qty > 0
          ? [
              makeGroup({
                lines: [
                  makeLine({
                    listingId: "lst_odd_401",
                    quantity: qty,
                    minOrderQty: 10,
                    purchaseStep: 3,
                    available: 25,
                  }),
                ],
              }),
            ]
          : [],
    });

    patchObject(t, storefrontApi, {
      loadCategories: async () => [],
      loadCatalog: async () => [oddCatalogItem],
      fetchStorefrontCapabilities: async () => rulesMod.DEFAULT_STOREFRONT_CAPABILITIES,
      loadCart: async () => makeServerCart(serverCartQty),
      loadBuyerOrders: async () => [],
      loadBuyerQuotes: async () => [],
      loadBuyerAppointments: async () => [],
      addItemsToCart: async (entries) => {
        addCalls.push(entries);
        serverCartQty += entries[0].quantity;
        assert.equal((serverCartQty - 10) % 3, 0, "快捷加购后数量必须满足步长");
        return makeServerCart(serverCartQty);
      },
      changeCartBatch: async (mutations) => {
        batchCalls.push(mutations);
        serverCartQty = mutations[0].quantity;
        assert.equal((serverCartQty - 10) % 3, 0, "批量对齐后数量必须满足步长");
        return makeServerCart(serverCartQty);
      },
    });

    let buyerHook;
    const stableBuyer = { id: "u_buyer", login: "buyer", platformRoles: [] };
    const activeUserIdRef = { current: "u_buyer" };
    const stableRequireLogin = (fn) => fn(stableBuyer);
    const stableOpenCart = () => {};
    const stableNotify = (text, tone) => notifications.push({ text, tone });
    function BuyerDataHarness() {
      buyerHook = useStorefrontCatalogAndBuyerData({
        user: stableBuyer,
        activeUserIdRef,
        requireLogin: stableRequireLogin,
        onOpenCartDrawer: stableOpenCart,
        onNotify: stableNotify,
      });
      return null;
    }

    await act(async () => {
      detailRoot.render(createElement(BuyerDataHarness));
      await flushMicrotasks(12);
    });

    // 连续点击 2 次快捷加购: 0 -> 10 -> 13
    await act(async () => {
      await buyerHook.handleQuickAddToCart(oddCatalogItem);
      await flushMicrotasks();
    });
    await act(async () => {
      await buyerHook.handleQuickAddToCart(oddCatalogItem);
      await flushMicrotasks();
    });
    assert.deepEqual(addCalls, [
      [{ listingId: "lst_odd_401", quantity: 10 }],
      [{ listingId: "lst_odd_401", quantity: 3 }],
    ]);
    assert.equal(serverCartQty, 13);

    // 再次购买原单 10 件: 13 + 10 = 23 -> 对齐到 22 ((22-10)%3===0)
    await act(async () => {
      await buyerHook.handleReorder([{ listingId: "lst_odd_401", quantity: 10 }]);
      await flushMicrotasks();
    });
    assert.deepEqual(batchCalls, [
      [{ listingId: "lst_odd_401", quantity: 22, selected: true }],
    ]);
    assert.equal(serverCartQty, 22);
    assert.ok(notifications.length >= 3);
    assert.ok(container);
  });
});
