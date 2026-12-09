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
  constructor(
    tagName,
    ownerDocument,
    namespaceURI = "http://www.w3.org/1999/xhtml",
  ) {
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
  const localMap = new Map();
  const sessionMap = new Map();
  const dispatchedEvents = [];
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

  const origDispatch = host.dispatchEvent.bind(host);
  host.dispatchEvent = (event) => {
    dispatchedEvents.push(event);
    return origDispatch(event);
  };

  host.localStorage = {
    get length() {
      return localMap.size;
    },
    key: (i) => Array.from(localMap.keys())[i] ?? null,
    getItem: (k) => localMap.get(k) ?? null,
    setItem: (k, v) => localMap.set(k, String(v)),
    removeItem: (k) => localMap.delete(k),
    clear: () => localMap.clear(),
  };
  host.sessionStorage = {
    getItem: (k) => sessionMap.get(k) ?? null,
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: (k) => sessionMap.delete(k),
    clear: () => sessionMap.clear(),
  };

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
    localStorage: host.localStorage,
    sessionStorage: host.sessionStorage,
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
    host,
    container,
    localMap,
    dispatchedEvents,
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
  const [cartModel, addrModel, cartDrawerMod, addrPanelMod, apiMod, guardMod] =
    await Promise.all([
      moduleRunner.import("/src/pages/storefront/cart/cartDrawerModel.ts"),
      moduleRunner.import(
        "/src/pages/storefront/address-book/addressBookFormModel.ts",
      ),
      moduleRunner.import("/src/pages/storefront/CartDrawer.tsx"),
      moduleRunner.import("/src/pages/storefront/BuyerAddressBookPanel.tsx"),
      moduleRunner.import("/src/pages/storefront/storefrontApi.ts"),
      moduleRunner.import("/src/services/sessionGuard.ts"),
    ]);
  mods = {
    cartModel,
    addrModel,
    CartDrawer: cartDrawerMod.CartDrawer,
    BuyerAddressBookPanel: addrPanelMod.BuyerAddressBookPanel,
    storefrontApi: apiMod.storefrontApi,
    SESSION_CLEARED_EVENT: guardMod.SESSION_CLEARED_EVENT,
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
    quantity: 4,
    selected: true,
    title: "加厚收纳箱",
    unit: "箱",
    minOrderQty: 4,
    purchaseStep: 2,
    unitPriceCents: 2500,
    lineSubtotalCents: 10000,
    available: 20,
    purchasable: true,
    statusCode: "OK",
    ...overrides,
  };
}

function makeGroup(overrides = {}) {
  const lines = overrides.lines ?? [makeLine()];
  return {
    merchantId: "mer_1",
    merchantName: "义乌源头厂",
    sellerType: "SELF_OPERATED",
    merchantActive: true,
    lines,
    mixedProgress: [],
    selectedCount: lines.filter((l) => l.selected).length,
    selectedGoodsCents: 10000,
    canCheckout: true,
    ...overrides,
  };
}

describe("cartDrawerModel 纯函数模型回归", () => {
  test("识别乐观锁版本冲突错误码与文案", () => {
    const { isVersionConflictError } = mods.cartModel;
    assert.equal(isVersionConflictError({ code: "VERSION_CONFLICT" }), true);
    assert.equal(
      isVersionConflictError(new Error("请求失败: VERSION_CONFLICT")),
      true,
    );
    assert.equal(
      isVersionConflictError({ message: "数据刚刚更新，请刷新重试" }),
      true,
    );
    assert.equal(isVersionConflictError({ code: "OUT_OF_STOCK" }), false);
    assert.equal(isVersionConflictError(null), false);
    assert.equal(isVersionConflictError("VERSION_CONFLICT"), false);
  });

  test("格式化同店混批进度文案（按件数与按金额、已免起批量与未达标）", () => {
    const { formatMixProgressText } = mods.cartModel;
    assert.equal(
      formatMixProgressText({
        mixedGroupId: "mix_1",
        thresholdType: "QUANTITY",
        minimum: 10,
        current: 12,
        shortfall: 0,
        satisfied: true,
        waiveSkuMinimum: true,
        skuMinimumWaived: true,
        quantityUnit: "箱",
      }),
      "同店混批已达标（已选 12/10箱，已免单款起批量）",
    );
    assert.equal(
      formatMixProgressText({
        mixedGroupId: "mix_2",
        thresholdType: "QUANTITY",
        minimum: 10,
        current: 10,
        shortfall: 0,
        satisfied: true,
        waiveSkuMinimum: true,
        skuMinimumWaived: false,
        quantityUnit: "箱",
      }),
      "同店混批已达标（已选 10/10箱，满 2 款免单款起批量）",
    );
    assert.equal(
      formatMixProgressText({
        mixedGroupId: "mix_3",
        thresholdType: "QUANTITY",
        minimum: 10,
        current: 4,
        shortfall: 6,
        satisfied: false,
        waiveSkuMinimum: false,
      }),
      "同店混批凑单中：已选 4/10件，还差 6件",
    );
    assert.equal(
      formatMixProgressText({
        mixedGroupId: "mix_4",
        thresholdType: "AMOUNT",
        minimum: 50000,
        current: 60000,
        shortfall: 0,
        satisfied: true,
        waiveSkuMinimum: true,
      }),
      "同店混批金额已达标（满 ¥500.00，已免单款起批量）",
    );
    assert.equal(
      formatMixProgressText({
        mixedGroupId: "mix_5",
        thresholdType: "AMOUNT",
        minimum: 50000,
        current: 37450,
        shortfall: 12550,
        satisfied: false,
        waiveSkuMinimum: true,
      }),
      "同店混批凑单：还差 ¥125.50",
    );
  });

  test("判断不可购买行、混批豁免起批量、步长吸附与一键凑够数量", () => {
    const {
      isLineUnavailable,
      minAllowedForLine,
      computeNextSteppedQty,
      computeSnappedDraftQty,
      computeLineFixQty,
      computeGroupSelectionSummary,
      buildGroupCheckoutSelections,
    } = mods.cartModel;

    assert.equal(isLineUnavailable(makeLine({ statusCode: "OK" })), false);
    assert.equal(isLineUnavailable(makeLine({ purchasable: false })), true);
    assert.equal(
      isLineUnavailable(makeLine({ statusCode: "SCENE_NOT_ENABLED" })),
      true,
    );
    assert.equal(
      isLineUnavailable(
        makeLine({ statusCode: "OUT_OF_STOCK", purchasable: false, available: 0 }),
      ),
      true,
    );
    // 现货低于单款起批量(4)无法下调至合法数量 -> 不可用；现货(6) >= 起批量(4)可下调 -> 不锁死
    assert.equal(
      isLineUnavailable(
        makeLine({ statusCode: "OUT_OF_STOCK", purchasable: false, available: 3, minOrderQty: 4 }),
      ),
      true,
    );
    assert.equal(
      isLineUnavailable(
        makeLine({ statusCode: "OUT_OF_STOCK", purchasable: false, available: 6, minOrderQty: 4, quantity: 10 }),
      ),
      false,
    );

    const mixedLine = makeLine({
      listingId: "lst_mix",
      selected: true,
      mixedGroupId: "mix_a",
      minOrderQty: 10,
      purchaseStep: 2,
      quantity: 4,
      available: 12,
    });
    const waivedGroup = makeGroup({
      lines: [mixedLine],
      mixedProgress: [
        {
          mixedGroupId: "mix_a",
          thresholdType: "QUANTITY",
          minimum: 10,
          current: 12,
          shortfall: 0,
          satisfied: true,
          waiveSkuMinimum: true,
          skuMinimumWaived: true,
        },
      ],
    });
    assert.equal(minAllowedForLine(waivedGroup, mixedLine), 2);
    // #399: 混批支持免单款起批时，未达标或仅单款在车内也允许按步长(2)凑单
    const poolingGroup = makeGroup({
      lines: [mixedLine],
      mixedProgress: [
        {
          mixedGroupId: "mix_a",
          thresholdType: "QUANTITY",
          minimum: 10,
          current: 4,
          shortfall: 6,
          satisfied: false,
          waiveSkuMinimum: true,
          skuMinimumWaived: false,
        },
      ],
    });
    assert.equal(minAllowedForLine(poolingGroup, mixedLine), 2);
    // 非免单款起批混批组仍保持单款起批量(10)
    const nonWaiveGroup = makeGroup({
      lines: [mixedLine],
      mixedProgress: [
        {
          mixedGroupId: "mix_a",
          thresholdType: "QUANTITY",
          minimum: 10,
          current: 4,
          shortfall: 6,
          satisfied: false,
          waiveSkuMinimum: false,
          skuMinimumWaived: false,
        },
      ],
    });
    assert.equal(minAllowedForLine(nonWaiveGroup, mixedLine), 10);

    assert.equal(computeNextSteppedQty(waivedGroup, mixedLine, "4", 1), 6);
    assert.equal(computeNextSteppedQty(waivedGroup, mixedLine, "12", 1), 12);
    // snapQuantity 向下吸附到最近合法步长：min=2, step=2, raw=5 -> 4
    assert.equal(computeSnappedDraftQty(waivedGroup, mixedLine, "5"), 4);

    assert.equal(
      computeLineFixQty(
        makeLine({ statusCode: "BELOW_MINIMUM", minOrderQty: 8, quantity: 2 }),
      ),
      8,
    );
    assert.equal(
      computeLineFixQty(
        makeLine({
          statusCode: "INVALID_PURCHASE_STEP",
          minOrderQty: 5,
          purchaseStep: 3,
          quantity: 9,
          available: 30,
        }),
      ),
      8,
    );
    assert.equal(computeLineFixQty(makeLine({ statusCode: "OK" })), 0);

    const overLimitSummary = computeGroupSelectionSummary(
      makeGroup({ selectedCount: 51, canCheckout: false }),
    );
    assert.equal(
      overLimitSummary.blockedHint,
      "单笔订单最多支持结算 50 款商品，请分批勾选结算",
    );

    const mixedCheckoutGroup = makeGroup({
      canCheckout: true,
      lines: [
        makeLine({ listingId: "lst_ok", selected: true, statusCode: "OK", quantity: 6 }),
        makeLine({ listingId: "lst_off", selected: false, statusCode: "OK", quantity: 2 }),
        makeLine({ listingId: "lst_bad", selected: true, statusCode: "BELOW_MINIMUM", quantity: 1 }),
      ],
    });
    assert.deepEqual(buildGroupCheckoutSelections(mixedCheckoutGroup), [
      { listingId: "lst_ok", quantity: 6, quotationId: "" },
    ]);
  });
});

describe("addressBookFormModel 状态机与校验回归", () => {
  test("地址字段与账号注销确认口令校验规则精确匹配", () => {
    const { validateAddressDraft, validateDeleteAccountConfirmation } =
      mods.addrModel;

    assert.deepEqual(
      validateAddressDraft({ receiver: "  ", phone: "13800138000", address: "浙江省杭州市上城区1号" }),
      { ok: false, error: "请填写收货人姓名" },
    );
    assert.deepEqual(
      validateAddressDraft({ receiver: "王主管", phone: "12345", address: "浙江省杭州市上城区1号" }),
      { ok: false, error: "请填写有效的收货人联系电话" },
    );
    assert.deepEqual(
      validateAddressDraft({ receiver: "王主管", phone: "13800138000", address: "杭州1号" }),
      { ok: false, error: "请填写完整的省市区及详细门牌地址" },
    );
    assert.deepEqual(
      validateAddressDraft({
        receiver: " 王主管 ",
        phone: " 138-0013-8000 ",
        address: " 浙江省杭州市上城区九堡A区208室 ",
      }),
      {
        ok: true,
        value: {
          receiver: "王主管",
          phone: "138-0013-8000",
          address: "浙江省杭州市上城区九堡A区208室",
        },
      },
    );

    assert.equal(
      validateDeleteAccountConfirmation("delete"),
      "请在输入框中准确填写大写 DELETE 后再确认注销",
    );
    assert.equal(validateDeleteAccountConfirmation(" DELETE "), null);
  });

  test("Reducer 正确处理新增/编辑/历史地址回填与跨账号切换重置", () => {
    const { createInitialAddressBookState, addressBookReducer } = mods.addrModel;
    const savedAddr = {
      id: "addr_1",
      receiver: "张三",
      phone: "13800001111",
      address: "广东省广州市天河区100号",
      isDefault: true,
      source: "saved",
    };
    const historyAddr = {
      id: "hist_ord_1",
      receiver: "李四",
      phone: "13900002222",
      address: "浙江省义乌市国际商贸城2期",
      isDefault: false,
      source: "history",
    };

    let state = createInitialAddressBookState([]);
    state = addressBookReducer(state, { type: "OPEN_CREATE" });
    assert.equal(state.editor.open, true);
    assert.equal(state.editor.makeDefault, true);

    // 已有地址时新增默认不强制勾选默认地址
    state = createInitialAddressBookState([savedAddr]);
    state = addressBookReducer(state, { type: "TOGGLE_CREATE" });
    assert.equal(state.editor.open, true);
    assert.equal(state.editor.makeDefault, false);

    // 编辑已保存地址保留 editingId；编辑历史订单地址清空 editingId（保存时新建）
    state = addressBookReducer(state, { type: "OPEN_EDIT", item: savedAddr });
    assert.equal(state.editor.editingId, "addr_1");
    assert.equal(state.editor.receiver, "张三");

    state = addressBookReducer(state, { type: "OPEN_EDIT", item: historyAddr });
    assert.equal(state.editor.editingId, "");
    assert.equal(state.editor.receiver, "李四");

    // 打开注销面板并输入草稿后切换账号，SYNC_USER_BOOK 必须清空旧账号的草稿与注销态
    state = addressBookReducer(state, { type: "TOGGLE_DELETE_ACCOUNT" });
    state = addressBookReducer(state, {
      type: "SET_DELETE_CONFIRM_TEXT",
      value: "DELETE",
    });
    state = addressBookReducer(state, {
      type: "SYNC_USER_BOOK",
      savedList: [],
    });
    assert.deepEqual(state.savedList, []);
    assert.equal(state.editor.open, false);
    assert.equal(state.editor.receiver, "");
    assert.equal(state.deleteAccount.open, false);
    assert.equal(state.deleteAccount.confirmText, "");
  });
});

describe("CartDrawer 与 BuyerAddressBookPanel 交互回归", () => {
  test("CartDrawer 版本冲突自动重拉同步、清理失效商品与分店结算", async (t) => {
    const { container, createTrackedRoot } = installFakeDom(t);
    const { CartDrawer, storefrontApi } = mods;

    const notifications = [];
    const checkoutCalls = [];
    let reloadCount = 0;
    const batchPayloads = [];

    patchObject(t, storefrontApi, {
      ensureListingImages: async () => ({}),
      changeCart: async () => {
        const err = new Error("数据刚刚更新");
        err.code = "VERSION_CONFLICT";
        throw err;
      },
      changeCartBatch: async (items, expectedVersion) => {
        batchPayloads.push({ items, expectedVersion });
        return {
          id: "cart_1",
          version: expectedVersion + 1,
          ownerId: "usr_1",
          items: [
            {
              listingId: "lst_ok",
              merchantId: "mer_1",
              quantity: 4,
              seenVersion: 1,
              selected: true,
            },
          ],
          merchantGroups: [
            makeGroup({
              lines: [makeLine({ listingId: "lst_ok", title: "有效商品" })],
            }),
          ],
        };
      },
    });

    const cart = {
      id: "cart_1",
      version: 7,
      ownerId: "usr_1",
      items: [
        {
          listingId: "lst_ok",
          merchantId: "mer_1",
          quantity: 4,
          seenVersion: 1,
          selected: true,
        },
        {
          listingId: "lst_dead",
          merchantId: "mer_1",
          quantity: 2,
          seenVersion: 1,
          selected: false,
        },
      ],
      merchantGroups: [
        makeGroup({
          lines: [
            makeLine({ listingId: "lst_ok", title: "有效商品", selected: true }),
            makeLine({
              listingId: "lst_dead",
              title: "下架商品",
              selected: false,
              purchasable: false,
              statusCode: "UNPUBLISHED",
            }),
          ],
          selectedCount: 1,
          canCheckout: true,
        }),
      ],
    };

    const updatedCarts = [];
    const root = createTrackedRoot();
    await act(async () => {
      root.render(
        createElement(CartDrawer, {
          open: true,
          isLoggedIn: true,
          cart,
          loading: false,
          onClose: () => {},
          onCartUpdated: (next) => updatedCarts.push(next),
          onReloadCart: async () => {
            reloadCount += 1;
          },
          onOpenShop: () => {},
          onOpenProductById: () => {},
          onCheckoutGroup: (merchantId, selections) =>
            checkoutCalls.push({ merchantId, selections }),
          onOpenAuth: () => {},
          onNotify: (text, tone) => notifications.push({ text, tone }),
        }),
      );
      await flushMicrotasks();
    });

    // 1. 勾选商品遇到 VERSION_CONFLICT -> 自动重拉 + 提示同步，不残留错误横幅
    const okCheckbox = findAll(
      container,
      (el) =>
        el.tagName === "INPUT" && el.getAttribute("aria-label") === "勾选 有效商品",
    )[0];
    assert.ok(okCheckbox, "有效商品勾选框应渲染");
    await act(async () => {
      getReactProps(okCheckbox).onChange({ target: { checked: false } });
      await flushMicrotasks();
    });
    assert.equal(reloadCount, 1);
    assert.equal(
      notifications[0]?.text,
      "进货单已在其他窗口更新，已为您同步最新状态",
    );
    assert.equal(
      findAll(container, (el) => el.className.includes("sf-inline-alert")).length,
      0,
    );

    // 2. 点击“清理失效商品 (1)”仅批量移除下架商品
    const clearBtn = findAll(
      container,
      (el) =>
        el.tagName === "BUTTON" && el.textContent.includes("清理失效商品 (1)"),
    )[0];
    assert.ok(clearBtn, "清理失效商品按钮应渲染");
    await act(async () => {
      getReactProps(clearBtn).onClick();
      await flushMicrotasks();
    });
    assert.deepEqual(batchPayloads, [
      {
        items: [{ listingId: "lst_dead", quantity: 0 }],
        expectedVersion: 7,
      },
    ]);
    assert.equal(updatedCarts.length, 1);

    // 3. 点击“去结算”仅透传选中且 OK 的商品明细
    const checkoutBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.trim() === "去结算",
    )[0];
    assert.ok(checkoutBtn, "去结算按钮应渲染");
    await act(async () => {
      getReactProps(checkoutBtn).onClick();
      await flushMicrotasks();
    });
    assert.deepEqual(checkoutCalls, [
      {
        merchantId: "mer_1",
        selections: [{ listingId: "lst_ok", quantity: 4, quotationId: "" }],
      },
    ]);
  });

  test("BuyerAddressBookPanel 表单校验、跨账号隔离与永久注销清理本地地址簿", async (t) => {
    const { container, localMap, dispatchedEvents, createTrackedRoot } =
      installFakeDom(t);
    const { BuyerAddressBookPanel, storefrontApi, SESSION_CLEARED_EVENT } =
      mods;

    const notifications = [];
    const deleteApiCalls = [];
    patchObject(t, storefrontApi, {
      deleteAccount: async (confirm) => {
        deleteApiCalls.push(confirm);
      },
    });

    const root = createTrackedRoot();
    const renderPanel = async (userId) => {
      await act(async () => {
        root.render(
          createElement(BuyerAddressBookPanel, {
            userId,
            orders: [],
            onNotify: (text, tone) => notifications.push({ text, tone }),
          }),
        );
        await flushMicrotasks();
      });
    };

    await renderPanel("usr_a");

    // 1. 打开新增表单并提交非法手机号 -> 拦截并提示错误，不写存储
    const addBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("+ 新增收货地址"),
    )[0];
    await act(async () => {
      getReactProps(addBtn).onClick();
      await flushMicrotasks();
    });

    const form = findAll(container, (el) => el.tagName === "FORM")[0];
    assert.ok(form, "新增收货地址表单应渲染");
    const inputs = findAll(
      form,
      (el) => el.tagName === "INPUT" && getReactProps(el).type !== "checkbox",
    );
    const [receiverInput, phoneInput, addressInput] = inputs;
    assert.ok(receiverInput && phoneInput && addressInput, "应渲染姓名、电话、地址三个输入框");
    await act(async () => {
      getReactProps(receiverInput).onChange({ target: { value: "王采购" } });
      getReactProps(phoneInput).onChange({ target: { value: "bad" } });
      getReactProps(addressInput).onChange({
        target: { value: "浙江省杭州市上城区九堡A区208室" },
      });
      await flushMicrotasks();
    });

    await act(async () => {
      getReactProps(form).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks();
    });
    assert.ok(
      container.textContent.includes("请填写有效的收货人联系电话"),
      "非法手机号应展示中文校验错误",
    );
    assert.equal(localMap.has("yifulu.buyer.addresses.usr_a"), false);

    // 2. 修正手机号并提交 -> 写入 usr_a 专属键并展示地址卡片
    await act(async () => {
      getReactProps(phoneInput).onChange({ target: { value: "13800138000" } });
      await flushMicrotasks();
    });
    await act(async () => {
      getReactProps(form).onSubmit({ preventDefault: () => {} });
      await flushMicrotasks();
    });
    assert.equal(localMap.has("yifulu.buyer.addresses.usr_a"), true);
    assert.ok(container.textContent.includes("王采购"));

    // 3. 切换至 usr_b -> 严禁串户看到 usr_a 地址
    await renderPanel("usr_b");
    assert.equal(container.textContent.includes("王采购"), false);
    assert.ok(container.textContent.includes("尚未保存常用收货地址"));

    // 4. 切回 usr_a 并执行永久注销 -> 删除本地键并派发 SESSION_CLEARED_EVENT
    await renderPanel("usr_a");
    const openDelBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("申请注销账号"),
    )[0];
    await act(async () => {
      getReactProps(openDelBtn).onClick();
      await flushMicrotasks();
    });

    const delInput = findAll(
      container,
      (el) =>
        el.tagName === "INPUT" &&
        el.getAttribute("placeholder") === "请输入 DELETE",
    )[0];
    await act(async () => {
      getReactProps(delInput).onChange({ target: { value: "DELETE" } });
      await flushMicrotasks();
    });

    const confirmDelBtn = findAll(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("确认永久注销"),
    )[0];
    await act(async () => {
      getReactProps(confirmDelBtn).onClick();
      await flushMicrotasks();
    });

    assert.deepEqual(deleteApiCalls, ["DELETE"]);
    assert.equal(localMap.has("yifulu.buyer.addresses.usr_a"), false);
    assert.ok(
      dispatchedEvents.some((ev) => ev.type === SESSION_CLEARED_EVENT),
      "注销成功后必须派发 SESSION_CLEARED_EVENT",
    );
  });
});

import "./fe-cart-b04-issues.test.mjs";
