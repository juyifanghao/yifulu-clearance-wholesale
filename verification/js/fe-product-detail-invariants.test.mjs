import assert from "node:assert/strict";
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

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
    get options() {
      return this.childNodes.filter((c) => c.tagName === "OPTION");
    }
    setAttribute(name, value) {
      const val = String(value);
      this.attributes.set(name, val);
      if (name === "class") this.className = val;
      if (name === "value") this.value = val;
      if (name === "type") this.type = val;
      if (name === "disabled") this.disabled = true;
    }
    getAttribute(name) {
      if (name === "type" && this.type) return this.type;
      return this.attributes.get(name) ?? null;
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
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
  loadCatalogDetail: async (id) => CATALOG_BY_ID[id] ?? CLEARANCE_A,
  requestQuotation: async () => ({}),
  requestAppointment: async () => ({}),
};
globalThis.__YFL_PRODUCT_DETAIL_TEST_API__ = apiHarness;

const loaded = await runnerImport("virtual:fe-product-detail-invariants", {
  root: fileURLToPath(new URL("../../clients/admin-web/", import.meta.url)),
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
  plugins: [
    {
      name: "fe-product-detail-invariants-harness",
      enforce: "pre",
      resolveId(id) {
        if (id === "virtual:fe-product-detail-invariants") return "\0" + id;
        if (
          id === "./storefrontApi" ||
          id === "../storefrontApi" ||
          id.endsWith("/storefrontApi") ||
          id.endsWith("/storefrontApi.ts") ||
          id.includes("/storefrontApi.")
        ) {
          return "\0virtual:mock-pd-storefront-api";
        }
        return null;
      },
      load(id) {
        if (id === "\0virtual:mock-pd-storefront-api") {
          return [
            `export const storefrontApi = {`,
            `  loadCatalogDetail: (...a) => globalThis.__YFL_PRODUCT_DETAIL_TEST_API__.loadCatalogDetail(...a),`,
            `  requestQuotation: (...a) => globalThis.__YFL_PRODUCT_DETAIL_TEST_API__.requestQuotation(...a),`,
            `  requestAppointment: (...a) => globalThis.__YFL_PRODUCT_DETAIL_TEST_API__.requestAppointment(...a),`,
            `};`,
            `export function translateStorefrontError(err, fallback) { return err?.message || fallback; }`,
            `export function getCachedListingImage() { return null; }`,
            `export async function loadListingImage() { return null; }`,
            `export function resolveEvidenceImageUrl() { return ""; }`,
          ].join("\n");
        }
        if (id === "\0virtual:fe-product-detail-invariants") {
          return [
            `export { ProductDetailModal } from "/@fs/${srcRoot}pages/storefront/ProductDetailModal.tsx";`,
            `export * as detailMatrix from "/@fs/${srcRoot}pages/storefront/product-detail/productDetailMatrix.ts";`,
          ].join("\n");
        }
        return null;
      },
    },
  ],
});

const { ProductDetailModal, detailMatrix } = loaded.module;

const CATEGORIES = [
  { code: "CLEARANCE", name: "尾货清仓" },
  { code: "PACKAGING", name: "包装耗材" },
];

const CLEARANCE_A = {
  id: "lst_clr_a",
  scene: "CLEARANCE",
  saleMode: "TAKE_ALL",
  negotiable: true,
  merchantId: "m_1",
  merchantName: "义乌清仓仓A",
  sellerType: "SELF_OPERATED",
  available: 1,
  availability: "AVAILABLE",
  title: "清仓批次A：重型货架整批",
  category: "CLEARANCE",
  priceCents: 680000,
  unit: "批",
  minOrderQty: 1,
  purchaseStep: 1,
  deliveryMethods: ["PICKUP"],
  disclosure: { publicLocation: "义乌A仓" },
};

const CLEARANCE_B = {
  id: "lst_clr_b",
  scene: "CLEARANCE",
  saleMode: "TAKE_ALL",
  negotiable: true,
  merchantId: "m_1",
  merchantName: "义乌清仓仓B",
  sellerType: "SELF_OPERATED",
  available: 1,
  availability: "AVAILABLE",
  title: "清仓批次B：办公桌椅整批",
  category: "CLEARANCE",
  priceCents: 320000,
  unit: "批",
  minOrderQty: 1,
  purchaseStep: 1,
  deliveryMethods: ["PICKUP"],
  disclosure: { publicLocation: "义乌B仓" },
};

const WHOLESALE_SINGLE = {
  id: "lst_ws_single",
  scene: "WHOLESALE",
  merchantId: "m_2",
  merchantName: "义乌纸箱厂",
  sellerType: "FACTORY",
  available: 200,
  availability: "AVAILABLE",
  title: "五层加强纸箱",
  category: "PACKAGING",
  priceCents: 350,
  unit: "箱",
  minOrderQty: 10,
  purchaseStep: 5,
  tiers: [{ threshold: 10, unitPriceCents: 350 }],
  deliveryMethods: ["SHIP"],
};

const CATALOG_BY_ID = {
  [CLEARANCE_A.id]: CLEARANCE_A,
  [CLEARANCE_B.id]: CLEARANCE_B,
  [WHOLESALE_SINGLE.id]: WHOLESALE_SINGLE,
};

function makeProps(item, overrides = {}) {
  return {
    initialItem: item,
    categories: CATEGORIES,
    isLoggedIn: true,
    onClose: () => {},
    onGoHome: () => {},
    onSelectCategory: () => {},
    onOpenShop: () => {},
    onBuyNow: () => {},
    onAddBatchToCart: async () => {},
    onRequireLogin: (cb) => cb(),
    onOpenMyQuotes: () => {},
    onNotify: () => {},
    ...overrides,
  };
}

function findButtonByText(container, text) {
  return walkElements(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes(text),
  )[0];
}

test("F-07 invariant: switching initialItem clears bid drawer target price and note", async () => {
  apiHarness.loadCatalogDetail = async (id) => CATALOG_BY_ID[id];

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          makeProps(CLEARANCE_A, { initialAction: "bid" }),
        ),
      );
    });

    const priceInputA = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "number",
    )[0];
    const noteInputA = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "text",
    )[0];
    assert.equal(Boolean(priceInputA), true, "bid price input should render");
    assert.equal(Boolean(noteInputA), true, "bid note input should render");

    await act(async () => {
      reactPropsOf(priceInputA).onChange({ target: { value: "5200" } });
      reactPropsOf(noteInputA).onChange({ target: { value: "A批次专属议价说明" } });
    });
    assert.equal(priceInputA.value, "5200");
    assert.equal(noteInputA.value, "A批次专属议价说明");

    // Switch initialItem from CLEARANCE_A to CLEARANCE_B
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          makeProps(CLEARANCE_B, { initialAction: "bid" }),
        ),
      );
    });

    const priceInputB = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "number",
    )[0];
    const noteInputB = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "text",
    )[0];
    assert.equal(
      priceInputB.value,
      "",
      "switching initialItem must clear previous item's bidPriceYuan",
    );
    assert.equal(
      noteInputB.value,
      "",
      "switching initialItem must clear previous item's bidNote",
    );
  });
});

test("F-07 invariant: switching initialItem clears visit drawer date and note", async () => {
  apiHarness.loadCatalogDetail = async (id) => CATALOG_BY_ID[id];

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(createElement(ProductDetailModal, makeProps(CLEARANCE_A)));
    });

    const openVisitA = findButtonByText(container, "预约看货");
    assert.equal(Boolean(openVisitA), true);
    await act(async () => {
      reactPropsOf(openVisitA).onClick();
    });

    const dateInputA = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "date",
    )[0];
    const visitNoteA = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "text",
    )[0];
    await act(async () => {
      reactPropsOf(dateInputA).onChange({ target: { value: "2026-12-28" } });
      reactPropsOf(visitNoteA).onChange({ target: { value: "A仓3人验货" } });
    });
    assert.equal(dateInputA.value, "2026-12-28");
    assert.equal(visitNoteA.value, "A仓3人验货");

    // Switch to CLEARANCE_B and open visit drawer
    await act(async () => {
      root.render(createElement(ProductDetailModal, makeProps(CLEARANCE_B)));
    });
    const openVisitB = findButtonByText(container, "预约看货");
    await act(async () => {
      reactPropsOf(openVisitB).onClick();
    });

    const dateInputB = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "date",
    )[0];
    const visitNoteB = walkElements(
      container,
      (el) => el.tagName === "INPUT" && el.getAttribute("type") === "text",
    )[0];
    assert.notEqual(
      dateInputB.value,
      "2026-12-28",
      "switching initialItem must reset previous item's visitDate",
    );
    assert.equal(
      visitNoteB.value,
      "",
      "switching initialItem must clear previous item's visitNote",
    );
  });
});

test("F-08 invariant: triggerAddCart blocks synchronous double-click re-entry before React state flushes", async () => {
  apiHarness.loadCatalogDetail = async (id) => CATALOG_BY_ID[id];
  const pendingAdd = createDeferred();
  let addCalls = 0;

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          makeProps(WHOLESALE_SINGLE, {
            onAddBatchToCart: () => {
              addCalls += 1;
              return pendingAdd.promise;
            },
          }),
        ),
      );
    });

    const addBtn = findButtonByText(container, "加入进货单");
    assert.equal(Boolean(addBtn), true);
    const clickHandler = reactPropsOf(addBtn).onClick;

    // Fire twice synchronously within the same tick before React commits cartBusy=true
    await act(async () => {
      clickHandler();
      clickHandler();
    });
    assert.equal(
      addCalls,
      1,
      "synchronous double-click on 加入进货单 must invoke onAddBatchToCart strictly once",
    );

    await act(async () => {
      pendingAdd.resolve();
      await pendingAdd.promise;
    });

    // After completion, lock must release so a subsequent add succeeds
    const addBtnAfter = findButtonByText(container, "加入进货单");
    await act(async () => {
      reactPropsOf(addBtnAfter).onClick();
    });
    assert.equal(addCalls, 2, "add-cart lock must release after settlement");
  });
});

test("F-08 invariant: submitBid and submitVisit enforce sync re-entry guards and ignore stale completions after item switch", async () => {
  apiHarness.loadCatalogDetail = async (id) => CATALOG_BY_ID[id];
  const pendingBid = createDeferred();
  const pendingVisit = createDeferred();
  let bidCalls = 0;
  let visitCalls = 0;
  let notifyCount = 0;
  apiHarness.requestQuotation = () => {
    bidCalls += 1;
    return pendingBid.promise;
  };
  apiHarness.requestAppointment = () => {
    visitCalls += 1;
    return pendingVisit.promise;
  };

  await withFakeDom(async ({ container, root }) => {
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          makeProps(CLEARANCE_A, {
            initialAction: "bid",
            onNotify: () => {
              notifyCount += 1;
            },
          }),
        ),
      );
    });

    const bidForm = walkElements(container, (el) => el.tagName === "FORM")[0];
    assert.equal(Boolean(bidForm), true);
    const submitBidHandler = reactPropsOf(bidForm).onSubmit;
    await act(async () => {
      submitBidHandler({ preventDefault() {} });
      submitBidHandler({ preventDefault() {} });
    });
    assert.equal(
      bidCalls,
      1,
      "synchronous double-submit on bid form must invoke requestQuotation strictly once",
    );

    // Switch to CLEARANCE_B while CLEARANCE_A's quotation is still pending
    await act(async () => {
      root.render(
        createElement(
          ProductDetailModal,
          makeProps(CLEARANCE_B, {
            onNotify: () => {
              notifyCount += 1;
            },
          }),
        ),
      );
    });

    // Resolve stale CLEARANCE_A quotation — must not notify or close CLEARANCE_B
    await act(async () => {
      pendingBid.resolve({ id: "quo_stale" });
      await pendingBid.promise;
    });
    assert.equal(
      notifyCount,
      0,
      "stale quotation completion from previous item must be suppressed after switch",
    );

    // Now test submitVisit sync re-entry guard on CLEARANCE_B
    const openVisitBtn = findButtonByText(container, "预约看货");
    await act(async () => {
      reactPropsOf(openVisitBtn).onClick();
    });
    const visitForm = walkElements(container, (el) => el.tagName === "FORM")[0];
    const submitVisitHandler = reactPropsOf(visitForm).onSubmit;
    await act(async () => {
      submitVisitHandler({ preventDefault() {} });
      submitVisitHandler({ preventDefault() {} });
    });
    assert.equal(
      visitCalls,
      1,
      "synchronous double-submit on visit form must invoke requestAppointment strictly once",
    );
    await act(async () => {
      pendingVisit.resolve({ id: "apt_1" });
      await pendingVisit.promise;
    });
  });
});

test("F-09 invariant: mixed-batch matrix filters strictly by sku.mixedGroupId === mixedPolicy.id", () => {
  const mixedPolicy = {
    id: "mix_1",
    enabled: true,
    thresholdType: "QUANTITY",
    minimum: 10,
    waiveSkuMinimum: true,
    quantityUnit: "箱",
  };
  const skuInGroupA = {
    listingId: "lst_in_a",
    offerId: "off_in_a",
    skuCode: "IN-A",
    title: "混批款A",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    tiers: [{ threshold: 10, unitPriceCents: 1000 }],
    priceCents: 1000,
    mixedGroupId: "mix_1",
    available: 100,
    availability: "AVAILABLE",
  };
  const skuInGroupC = {
    ...skuInGroupA,
    listingId: "lst_in_c",
    offerId: "off_in_c",
    skuCode: "IN-C",
    title: "混批款C",
  };
  const skuOutGroup = {
    listingId: "lst_out_b",
    offerId: "off_out_b",
    skuCode: "OUT-B",
    title: "非混批款B",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    tiers: [{ threshold: 10, unitPriceCents: 1200 }],
    priceCents: 1200,
    mixedGroupId: "",
    available: 100,
    availability: "AVAILABLE",
  };

  // 1) In-group A (6) + Non-group B (6): combined qty is 12 >= 10,
  //    but ONLY 1 SKU (6 boxes) belongs to mix_1 -> must NOT satisfy mix_1 or waive MOQ!
  const mixedWithNonGroup = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: [skuInGroupA, skuOutGroup],
    skuDrafts: { lst_in_a: "6", lst_out_b: "6" },
    mixedPolicy,
    unit: "箱",
  });
  assert.equal(
    mixedWithNonGroup.mixSatisfied,
    false,
    "non-group SKU quantity must not count toward mix_1 threshold",
  );
  assert.equal(
    mixedWithNonGroup.waiveMin,
    false,
    "non-group SKU must not unlock waiveMin for mix_1",
  );
  assert.match(
    mixedWithNonGroup.buyNowError,
    /最低 10箱 起批/,
    "below-MOQ SKU must be blocked on Buy Now when mix_1 is not satisfied",
  );
  assert.match(
    mixedWithNonGroup.addCartError,
    /非混批款B.*最低 10箱 起批/,
    "non-group SKU must not inherit mix_1 waiveSkuMinimum on Add to Cart",
  );

  // 2) Selecting ONLY non-group SKU B (qty 10 >= min 10): mix_1 must NOT block Buy Now!
  const onlyNonGroup = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: [skuInGroupA, skuOutGroup],
    skuDrafts: { lst_in_a: "0", lst_out_b: "10" },
    mixedPolicy: { ...mixedPolicy, minimum: 20 },
    unit: "箱",
  });
  assert.equal(
    onlyNonGroup.buyNowError,
    "",
    "selecting only non-group SKU meeting its own MOQ must not be blocked by detail.mixedPolicy",
  );

  // 3) 2 in-group SKUs A (6) + C (6) satisfy mix_1 (waiveMin=true), PLUS non-group B (4 < min 10):
  //    waiveMin applies ONLY to A and C, NEVER to B!
  const twoInGroupPlusSubMoqOut = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: [skuInGroupA, skuInGroupC, skuOutGroup],
    skuDrafts: { lst_in_a: "6", lst_in_c: "6", lst_out_b: "4" },
    mixedPolicy,
    unit: "箱",
  });
  assert.equal(twoInGroupPlusSubMoqOut.waiveMin, true);
  assert.match(
    twoInGroupPlusSubMoqOut.buyNowError,
    /非混批款B.*最低 10箱 起批/,
    "non-group SKU must never receive mix_1 MOQ waiver on Buy Now",
  );
  assert.match(
    twoInGroupPlusSubMoqOut.addCartError,
    /非混批款B.*最低 10箱 起批/,
    "non-group SKU must never receive mix_1 MOQ waiver on Add to Cart",
  );
});

test("F-09 invariant: QUANTITY mixed policy rejects in-group SKU unit mismatch (MIXED_UNIT_MISMATCH)", () => {
  const mixedPolicy = {
    id: "mix_1",
    enabled: true,
    thresholdType: "QUANTITY",
    minimum: 10,
    waiveSkuMinimum: true,
    quantityUnit: "箱",
  };
  const skuBox = {
    listingId: "lst_box",
    offerId: "off_box",
    skuCode: "SKU-BOX",
    title: "箱装款",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    tiers: [{ threshold: 10, unitPriceCents: 1000 }],
    priceCents: 1000,
    mixedGroupId: "mix_1",
    available: 100,
    availability: "AVAILABLE",
  };
  const skuPiece = {
    listingId: "lst_piece",
    offerId: "off_piece",
    skuCode: "SKU-PCS",
    title: "散件款",
    unit: "件",
    minOrderQty: 10,
    purchaseStep: 2,
    tiers: [{ threshold: 10, unitPriceCents: 500 }],
    priceCents: 500,
    mixedGroupId: "mix_1",
    available: 100,
    availability: "AVAILABLE",
  };

  const mismatch = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: [skuBox, skuPiece],
    skuDrafts: { lst_box: "6", lst_piece: "6" },
    mixedPolicy,
    unit: "箱",
  });
  assert.equal(
    mismatch.mixSatisfied,
    false,
    "mixed group with mismatched unit must never report mixSatisfied=true",
  );
  assert.equal(
    mismatch.waiveMin,
    false,
    "mixed group with mismatched unit must never waive SKU MOQ",
  );
  assert.match(
    mismatch.buyNowError,
    /单位.*不一致/,
    "Buy Now must explicitly report unit mismatch against mixedPolicy.quantityUnit",
  );
  assert.equal(mismatch.unitConflict, true);

  // Even when both SKUs meet their individual MOQ (10箱 + 10件), QUANTITY unit mismatch still blocks Buy Now
  const mismatchAtMoq = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: [skuBox, skuPiece],
    skuDrafts: { lst_box: "10", lst_piece: "10" },
    mixedPolicy,
    unit: "箱",
  });
  assert.equal(mismatchAtMoq.unitConflict, true);
  assert.equal(mismatchAtMoq.mixSatisfied, false);
  assert.match(mismatchAtMoq.buyNowError, /单位.*不一致/);
});
