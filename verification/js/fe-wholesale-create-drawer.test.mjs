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

async function loadWholesaleModules() {
  const entry = "virtual:wholesale-create-drawer-test";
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
            name: "wholesale-create-drawer-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${srcRoot}services/api.ts";`,
                  `export { WholesaleCreateDrawer } from "/@fs/${srcRoot}pages/merchant/offers/WholesaleCreateDrawer.tsx";`,
                  `export { WholesaleVariantEditor } from "/@fs/${srcRoot}pages/merchant/offers/WholesaleVariantEditor.tsx";`,
                  `export * as createModel from "/@fs/${srcRoot}pages/merchant/offers/wholesaleCreateModel.ts";`,
                  `export * as formReducer from "/@fs/${srcRoot}pages/merchant/offers/wholesaleCreateFormReducer.ts";`,
                  `export * as payloadBuilder from "/@fs/${srcRoot}pages/merchant/offers/wholesaleCreateSubmit.ts";`,
                  `export * as offerHelpers from "/@fs/${srcRoot}pages/merchant/offers/offerHelpers.ts";`,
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
  api,
  WholesaleCreateDrawer,
  WholesaleVariantEditor,
  createModel,
  formReducer,
  payloadBuilder,
  offerHelpers,
} = await loadWholesaleModules();

const BASE_CATEGORIES = [
  { code: "PACKAGING", name: "包装耗材", enabled: true },
  { code: "HARDWARE", name: "五金机电", enabled: true },
];

const BASE_SUPPLIERS = [
  {
    id: "sup_inactive",
    version: 1,
    merchantId: "m_ws_1",
    name: "停用厂家",
    state: "DISABLED",
    memberUserIds: [],
  },
  {
    id: "sup_active",
    version: 1,
    merchantId: "m_ws_1",
    name: "义乌直发一厂",
    state: "ACTIVE",
    memberUserIds: [],
  },
];

const BASE_POLICIES = [
  {
    id: "mp_qty",
    merchantId: "m_ws_1",
    name: "满20包混批",
    thresholdType: "QUANTITY",
    minimum: 20,
    quantityUnit: "包",
    waiveSkuMinimum: true,
    enabled: true,
  },
  {
    id: "mp_amt",
    merchantId: "m_ws_1",
    name: "满500元混批",
    thresholdType: "AMOUNT",
    minimum: 50000,
    waiveSkuMinimum: false,
    enabled: true,
  },
];

function makeDrawerProps(overrides = {}) {
  return {
    merchantId: "m_ws_1",
    merchantName: "测试商行",
    categoryOptions: BASE_CATEGORIES,
    approvedCategories: ["PACKAGING", "HARDWARE"],
    suppliers: BASE_SUPPLIERS,
    mixedPolicies: BASE_POLICIES,
    canCreate: true,
    onOpenMixedSettings: () => {},
    onClose: () => {},
    onBatchItemCreated: () => {},
    onCompleted: () => {},
    ...overrides,
  };
}

function withLocalStorage(t, initial = {}) {
  const store = new Map(Object.entries(initial));
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete globalThis.localStorage;
  });
  return store;
}

test("WholesaleCreateDrawer: SINGLE mode renders defaults, pricing tiers, delivery checkboxes and permission gate", (t) => {
  withLocalStorage(t);
  const html = renderToStaticMarkup(
    React.createElement(WholesaleCreateDrawer, makeDrawerProps()),
  );
  assert.ok(html.includes("发布批发商品"));
  assert.ok(html.includes("单规格发布"));
  assert.ok(html.includes("多规格批量发布（同款矩阵）"));
  assert.ok(html.includes('aria-label="批发商品标题"'));
  assert.ok(html.includes('aria-label="初始库存"'));
  assert.ok(html.includes('value="32.00"'));
  assert.ok(html.includes('value="28.50"'));
  assert.ok(html.includes("8.9折"));
  assert.ok(html.includes("快递物流发货"));
  assert.ok(html.includes("支持到店自提"));
  assert.ok(html.includes("确认发布并送审"));
  assert.ok(!html.includes("检测到未提交的批发商品草稿"));

  const deniedHtml = renderToStaticMarkup(
    React.createElement(
      WholesaleCreateDrawer,
      makeDrawerProps({ canCreate: false }),
    ),
  );
  assert.match(
    deniedHtml,
    /<button[^>]*disabled=""[^>]*>确认发布并送审<\/button>/,
  );
});

test("WholesaleCreateDrawer: BATCH mode hides single initial stock and renders variant matrix with 2 initial rows", (t) => {
  withLocalStorage(t);
  const html = renderToStaticMarkup(
    React.createElement(
      WholesaleCreateDrawer,
      makeDrawerProps({ initialMode: "BATCH" }),
    ),
  );
  assert.ok(html.includes("同款商品标题前缀"));
  assert.ok(html.includes("自动在标题后拼接各行规格值"));
  assert.ok(!html.includes('aria-label="初始库存"'));
  assert.ok(html.includes("批量添加规格（2 个）"));
  assert.ok(html.includes("批量发布 2 个规格并送审"));
});

test("WholesaleCreateDrawer: clone seed enforces SUPPLIER_DROPSHIP SHIP-only delivery, QUANTITY policy unit, expanded custom codes and suppresses draft banner", (t) => {
  const draftKey = offerHelpers.makeDraftStorageKey("m_ws_1");
  withLocalStorage(t, {
    [draftKey]: JSON.stringify({ title: "不应展示的旧草稿" }),
  });

  const html = renderToStaticMarkup(
    React.createElement(
      WholesaleCreateDrawer,
      makeDrawerProps({
        seed: {
          spuId: "SPU-CLONE-1",
          title: "高强打包带",
          category: "PACKAGING",
          unit: "箱",
          minOrderQty: 5,
          purchaseStep: 5,
          tiers: [{ threshold: 1, unitPrice: 18 }],
          specKeys: ["宽度", "颜色"],
          mixedGroupId: "mp_qty",
          deliveryMethods: ["SHIP", "PICKUP"],
          deliveryFeeYuan: "0",
          description: "厂家直发",
          images: [],
          fulfillmentMode: "SUPPLIER_DROPSHIP",
          supplierId: "sup_active",
          supplierSkuCode: "FAC-01",
          supplierCostYuan: "12.50",
        },
      }),
    ),
  );

  assert.ok(html.includes("发布同款新规格"));
  assert.ok(html.includes("款号 SPU-CLONE-1"));
  assert.ok(html.includes('value="SPU-CLONE-1"'));
  assert.ok(html.includes('aria-label="计价单位"'));
  assert.ok(html.includes('value="包"'));
  assert.ok(html.includes("is-disabled"));
  assert.ok(!html.includes("检测到未提交的批发商品草稿"));
});

test("WholesaleCreateDrawer: shows recoverable draft banner when saved draft exists and no seed is passed", (t) => {
  const draftKey = offerHelpers.makeDraftStorageKey("m_ws_1");
  withLocalStorage(t, {
    [draftKey]: JSON.stringify({
      savedAt: "2026-12-04T00:00:00.000Z",
      publishMode: "SINGLE",
      title: "历史草稿纸箱",
    }),
  });

  const html = renderToStaticMarkup(
    React.createElement(WholesaleCreateDrawer, makeDrawerProps()),
  );
  assert.ok(html.includes("检测到未提交的批发商品草稿「历史草稿纸箱」"));
  assert.ok(html.includes("清空草稿"));
  assert.ok(html.includes("恢复未提交草稿"));
});

test("wholesaleCreateModel: shared validation enforces DROPSHIP SHIP-only, QUANTITY mixed policy unit and monotonic tiers", () => {
  const baseInput = {
    canCreate: true,
    category: "PACKAGING",
    title: "五层瓦楞纸箱",
    spuId: "SPU-1",
    unit: "包",
    selectedMixedPolicy: BASE_POLICIES[0],
    minOrderQty: "10",
    purchaseStep: "5",
    deliveryFeeYuan: "15",
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    supplierId: "sup_active",
    supplierCostYuan: "10.00",
    deliveryMethods: new Set(["SHIP", "PICKUP"]),
    imageCount: 1,
    tiers: [
      { threshold: "1", unitPrice: "32.00" },
      { threshold: "50", unitPrice: "28.50" },
    ],
  };

  const ok = createModel.validateSharedWholesaleFields(baseInput);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.activeMethods, ["SHIP"]);
  assert.equal(ok.value.resolvedCostCents, 1000);

  const badUnit = createModel.validateSharedWholesaleFields({
    ...baseInput,
    unit: "箱",
  });
  assert.equal(badUnit.ok, false);
  assert.match(badUnit.error, /统一为「包」/);

  const noSupplier = createModel.validateSharedWholesaleFields({
    ...baseInput,
    supplierId: "",
  });
  assert.equal(noSupplier.ok, false);
  assert.match(noSupplier.error, /选择合作代发供应商/);

  const badTiers = createModel.validateSharedWholesaleFields({
    ...baseInput,
    tiers: [
      { threshold: "1", unitPrice: "20.00" },
      { threshold: "10", unitPrice: "25.00" },
    ],
  });
  assert.equal(badTiers.ok, false);
  assert.match(badTiers.error, /不能高于前一档/);
});

test("wholesaleCreateFormReducer: enforces DROPSHIP SHIP-only delivery, preserves userEdited on system sync, and handles tier/spec/image/draft transitions", () => {
  const init = formReducer.createInitialWholesaleFormState({
    initialMode: "SINGLE",
    baseCodeSeed: "TEST01",
    defaultMixedGroupId: "",
    selectableCategories: BASE_CATEGORIES,
    suppliers: BASE_SUPPLIERS,
    mixedPolicies: BASE_POLICIES,
  });
  assert.equal(init.category, "PACKAGING");
  assert.equal(init.supplierId, "sup_active");
  assert.deepEqual([...init.deliveryMethods], ["SHIP", "PICKUP"]);
  assert.equal(init.userEdited, false);

  // System sync does NOT flip userEdited
  const syncedCat = formReducer.wholesaleCreateFormReducer(init, {
    type: "SYNC_CATEGORY",
    category: "HARDWARE",
  });
  assert.equal(syncedCat.category, "HARDWARE");
  assert.equal(syncedCat.userEdited, false);

  const syncedUnit = formReducer.wholesaleCreateFormReducer(syncedCat, {
    type: "SYNC_UNIT",
    unit: "包",
  });
  assert.equal(syncedUnit.unit, "包");
  assert.equal(syncedUnit.userEdited, false);

  // Switching to SUPPLIER_DROPSHIP forces SHIP-only and auto-fills active supplier when blank
  const clearedSup = formReducer.wholesaleCreateFormReducer(init, {
    type: "PATCH_FIELDS",
    patch: { supplierId: "" },
  });
  const dropship = formReducer.wholesaleCreateFormReducer(clearedSup, {
    type: "SET_FULFILLMENT_MODE",
    mode: "SUPPLIER_DROPSHIP",
    firstActiveSupplierId: "sup_active",
  });
  assert.equal(dropship.fulfillmentMode, "SUPPLIER_DROPSHIP");
  assert.deepEqual([...dropship.deliveryMethods], ["SHIP"]);
  assert.equal(dropship.supplierId, "sup_active");
  assert.equal(dropship.userEdited, true);

  // Toggling PICKUP under SUPPLIER_DROPSHIP is a strict no-op
  const afterPickupToggle = formReducer.wholesaleCreateFormReducer(dropship, {
    type: "TOGGLE_DELIVERY",
    method: "PICKUP",
  });
  assert.equal(afterPickupToggle, dropship);

  // Spec removal preserves at least one blank row
  const afterRemoveLastSpec = formReducer.wholesaleCreateFormReducer(init, {
    type: "REMOVE_SPEC",
    index: 0,
  });
  assert.deepEqual(afterRemoveLastSpec.specs, [{ key: "", value: "" }]);
  assert.equal(afterRemoveLastSpec.userEdited, true);

  // Tier addition doubles last threshold (min 10) and discounts 5%
  const withTier = formReducer.wholesaleCreateFormReducer(init, {
    type: "ADD_TIER",
  });
  assert.equal(withTier.tiers.length, 3);
  assert.deepEqual(withTier.tiers[2], { threshold: "100", unitPrice: "27.07" });

  // Primary image moves target to index 0
  const withImgs = formReducer.wholesaleCreateFormReducer(init, {
    type: "APPEND_IMAGES",
    items: [
      { id: "img-1", name: "a.png" },
      { id: "img-2", name: "b.png" },
    ],
  });
  const promoted = formReducer.wholesaleCreateFormReducer(withImgs, {
    type: "SET_PRIMARY_IMAGE",
    id: "img-2",
  });
  assert.deepEqual(
    promoted.images.map((i) => i.id),
    ["img-2", "img-1"],
  );

  // Batch row status transitions do NOT flip userEdited
  const rowId = init.batchRows[0].rowId;
  const submittingRow = formReducer.wholesaleCreateFormReducer(init, {
    type: "MARK_BATCH_ROW_SUBMITTING",
    rowId,
  });
  assert.equal(submittingRow.batchRows[0].status, "SUBMITTING");
  assert.equal(submittingRow.userEdited, false);

  // Draft restore restores scalar/matrix fields and sets userEdited according to markEdited
  const restored = formReducer.wholesaleCreateFormReducer(init, {
    type: "APPLY_RESTORED_DRAFT",
    baseSkuPrefix: "SKU-TEST01",
    markEdited: false,
    draft: {
      savedAt: "2026-12-04T00:00:00Z",
      publishMode: "BATCH",
      category: "HARDWARE",
      title: "恢复草稿标题",
      appendSpecToTitle: false,
      spuId: "SPU-DRAFT",
      skuCode: "SKU-DRAFT",
      unit: "套",
      minOrderQty: "20",
      purchaseStep: "10",
      tiers: [{ threshold: "1", unitPrice: "99.00" }],
      specs: [{ key: "材质", value: "304" }],
      batchSpecKeys: ["材质", "规格"],
      batchRows: [
        {
          specValues: { 材质: "304", 规格: "大" },
          skuCode: "SKU-D1",
          overrideBasePriceYuan: "",
          stock: "50",
          supplierSkuCode: "",
        },
      ],
      mixedGroupId: "mp_amt",
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      supplierSkuCode: "",
      supplierCostYuan: "",
      deliveryMethods: ["PICKUP"],
      deliveryFeeYuan: "0",
      initialStock: "88",
      description: "草稿说明",
      images: [{ id: "ev_1", name: "1.png" }],
    },
  });
  assert.equal(restored.publishMode, "BATCH");
  assert.equal(restored.title, "恢复草稿标题");
  assert.equal(restored.appendSpecToTitle, false);
  assert.deepEqual([...restored.deliveryMethods], ["PICKUP"]);
  assert.equal(restored.userEdited, false);

  const hydrated = formReducer.wholesaleCreateFormReducer(restored, {
    type: "FINISH_RESTORE_DRAFT_IMAGES",
    images: [{ id: "ev_1", name: "1.png", previewUrl: "blob:ev_1" }],
  });
  assert.equal(hydrated.images.length, 1);
  assert.equal(hydrated.userEdited, true);
});

test("wholesaleCreatePayload: builds wholesale.create command payload stripping supplier fields for warehouse mode and preserving dropship fields", () => {
  const shared = {
    moq: 10,
    step: 5,
    feeCents: 1500,
    resolvedCostCents: 1200,
    activeMethods: ["SHIP"],
    parsedTiers: [
      { threshold: 1, unitPriceCents: 3200, unitPrice: 32 },
      { threshold: 50, unitPriceCents: 2850, unitPrice: 28.5 },
    ],
  };
  const dropshipPayload = payloadBuilder.buildWholesaleCreateCommandPayload({
    merchantId: "m_ws_1",
    spuId: "SPU-1",
    skuCode: "SKU-1",
    title: "纸箱",
    category: "PACKAGING",
    unit: " 箱 ",
    mixedGroupId: " mp_qty ",
    specs: { 规格: "大号" },
    stock: 200,
    description: "直供",
    images: [{ id: "ev_1", name: "a.png" }],
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    supplierId: " sup_active ",
    supplierSkuCode: " FAC-01 ",
    tiers: shared.parsedTiers,
    shared,
  });
  assert.equal(dropshipPayload.unit, "箱");
  assert.equal(dropshipPayload.mixedGroupId, "mp_qty");
  assert.equal(dropshipPayload.supplierId, "sup_active");
  assert.equal(dropshipPayload.supplierSkuCode, "FAC-01");
  assert.equal(dropshipPayload.supplierCostCents, 1200);
  assert.deepEqual(dropshipPayload.tiers, [
    { threshold: 1, unitPriceCents: 3200 },
    { threshold: 50, unitPriceCents: 2850 },
  ]);

  const warehousePayload = payloadBuilder.buildWholesaleCreateCommandPayload({
    merchantId: "m_ws_1",
    spuId: "SPU-1",
    skuCode: "SKU-1",
    title: "纸箱",
    category: "PACKAGING",
    unit: "箱",
    mixedGroupId: "",
    specs: {},
    stock: 100,
    description: "仓发",
    images: [{ id: "ev_1", name: "a.png" }],
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "sup_stale",
    supplierSkuCode: "FAC-STALE",
    tiers: shared.parsedTiers,
    shared: { ...shared, resolvedCostCents: null, activeMethods: ["SHIP", "PICKUP"] },
  });
  assert.equal(warehousePayload.supplierId, "");
  assert.equal(warehousePayload.supplierSkuCode, "");
  assert.equal(warehousePayload.supplierCostCents, null);
  assert.deepEqual(warehousePayload.deliveryMethods, ["SHIP", "PICKUP"]);
});

test("wholesaleCreateSubmit: batch submit preserves partial successes, marks failed row, and retries only non-succeeded rows", async () => {
  const init = formReducer.createInitialWholesaleFormState({
    initialMode: "BATCH",
    baseCodeSeed: "BAT01",
    defaultMixedGroupId: "",
    selectableCategories: BASE_CATEGORIES,
    suppliers: BASE_SUPPLIERS,
    mixedPolicies: BASE_POLICIES,
  });
  let form = formReducer.wholesaleCreateFormReducer(init, {
    type: "PATCH_FIELDS",
    patch: { title: "五层瓦楞纸箱" },
  });
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "APPEND_IMAGES",
    items: [{ id: "ev_b1", name: "box.png" }],
  });
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "UPDATE_BATCH_ROW",
    rowId: form.batchRows[0].rowId,
    updater: () => ({ specValues: { 规格: "大号" } }),
  });
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "UPDATE_BATCH_ROW",
    rowId: form.batchRows[1].rowId,
    updater: () => ({ specValues: { 规格: "中号" } }),
  });

  const sharedRes = createModel.validateSharedWholesaleFields({
    canCreate: true,
    selectedMixedPolicy: null,
    imageCount: form.images.length,
    ...form,
  });
  assert.equal(sharedRes.ok, true);

  const created = [];
  const calls = [];
  let lastError = "";
  let clearedDraft = false;
  let completedArgs = null;
  let failSecond = true;

  await payloadBuilder.submitBatchWholesaleOffers({
    form,
    merchantId: "m_ws_1",
    merchantName: "测试商行",
    shared: sharedRes.value,
    isLive: true,
    createOfferWithKey: async (payload, key) => {
      calls.push({ skuCode: payload.skuCode, key });
      if (calls.length === 2 && failSecond) {
        throw new Error("SKU_DUPLICATE");
      }
      return { id: `off_live_${calls.length}` };
    },
    formatError: (_cause, fallback) => fallback,
    clearDraft: () => {
      clearedDraft = true;
    },
    setSubmitting: () => {},
    setError: (msg) => {
      lastError = msg;
    },
    onRowSubmitting: (rowId) => {
      form = formReducer.wholesaleCreateFormReducer(form, {
        type: "MARK_BATCH_ROW_SUBMITTING",
        rowId,
      });
    },
    onRowSucceeded: (rowId, createdOfferId) => {
      form = formReducer.wholesaleCreateFormReducer(form, {
        type: "MARK_BATCH_ROW_SUCCEEDED",
        rowId,
        createdOfferId,
      });
    },
    onRowFailed: (rowId, errorMsg) => {
      form = formReducer.wholesaleCreateFormReducer(form, {
        type: "MARK_BATCH_ROW_FAILED",
        rowId,
        errorMsg,
      });
    },
    onItemCreated: (product) => created.push(product),
    onCompleted: (count, usedBatch) => {
      completedArgs = [count, usedBatch];
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(created.length, 1);
  assert.equal(form.batchRows[0].status, "SUCCESS");
  assert.equal(form.batchRows[1].status, "FAILED");
  assert.equal(clearedDraft, false);
  assert.equal(completedArgs, null);
  assert.match(lastError, /已发布 1 个规格，仍有 1 个未通过/);

  // Retry sends ONLY row 2 with its exact preserved idempotencyKey
  failSecond = false;
  await payloadBuilder.submitBatchWholesaleOffers({
    form,
    merchantId: "m_ws_1",
    merchantName: "测试商行",
    shared: sharedRes.value,
    isLive: true,
    createOfferWithKey: async (payload, key) => {
      calls.push({ skuCode: payload.skuCode, key });
      return { id: "off_live_retry_2" };
    },
    formatError: (_cause, fallback) => fallback,
    clearDraft: () => {
      clearedDraft = true;
    },
    setSubmitting: () => {},
    setError: (msg) => {
      lastError = msg;
    },
    onRowSubmitting: (rowId) => {
      form = formReducer.wholesaleCreateFormReducer(form, {
        type: "MARK_BATCH_ROW_SUBMITTING",
        rowId,
      });
    },
    onRowSucceeded: (rowId, createdOfferId) => {
      form = formReducer.wholesaleCreateFormReducer(form, {
        type: "MARK_BATCH_ROW_SUCCEEDED",
        rowId,
        createdOfferId,
      });
    },
    onRowFailed: (rowId, errorMsg) => {
      form = formReducer.wholesaleCreateFormReducer(form, {
        type: "MARK_BATCH_ROW_FAILED",
        rowId,
        errorMsg,
      });
    },
    onItemCreated: (product) => created.push(product),
    onCompleted: (count, usedBatch) => {
      completedArgs = [count, usedBatch];
    },
  });

  assert.equal(calls.length, 3);
  assert.equal(calls[2].key, calls[1].key);
  assert.equal(clearedDraft, true);
  assert.deepEqual(completedArgs, [2, true]);
});

test("hydrateWholesaleDraftImages: fetches evidence URLs only in live mode and maps nulls to undefined", async () => {
  const fetched = [];
  const liveImages = await payloadBuilder.hydrateWholesaleDraftImages(
    [
      { id: "ev_1", name: "a.png" },
      { id: "ev_2", name: "b.png" },
    ],
    true,
    async (id) => {
      fetched.push(id);
      return id === "ev_1" ? "blob:ev_1" : null;
    },
  );
  assert.deepEqual(fetched, ["ev_1", "ev_2"]);
  assert.deepEqual(liveImages, [
    { id: "ev_1", name: "a.png", previewUrl: "blob:ev_1" },
    { id: "ev_2", name: "b.png", previewUrl: undefined },
  ]);

  const mockImages = await payloadBuilder.hydrateWholesaleDraftImages(
    [{ id: "ev_3", name: "c.png" }],
    false,
    async () => {
      throw new Error("should not fetch in mock mode");
    },
  );
  assert.deepEqual(mockImages, [
    { id: "ev_3", name: "c.png", previewUrl: undefined },
  ]);
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMiniDomEnv(t) {
  const createdUrls = [];
  const revokedUrls = [];
  const localStore = new Map();
  let blobSeq = 0;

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
      this.selected = false;
      this.defaultSelected = false;
      this.disabled = false;
      this.className = "";
    }
    get options() {
      const list = [];
      const collect = (node) => {
        for (const child of node.childNodes) {
          if (child.tagName === "OPTION") list.push(child);
          else if (child.childNodes?.length) collect(child);
        }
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
    focus() {
      if (this.ownerDocument) this.ownerDocument.activeElement = this;
    }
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
  doc.createElementNS = (ns, tag) => new MiniElement(tag, doc, ns);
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
    "localStorage",
    "sessionStorage",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const origCreateObjUrl = URL.createObjectURL;
  const origRevokeObjUrl = URL.revokeObjectURL;

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: MiniElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MiniNode });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => localStore.get(k) ?? null,
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
      clear: () => localStore.clear(),
    },
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: () => "tok_test",
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
    },
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  URL.createObjectURL = () => {
    blobSeq += 1;
    const url = `blob:drawer-test-${blobSeq}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };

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
    api.clearSession();
    URL.createObjectURL = origCreateObjUrl;
    URL.revokeObjectURL = origRevokeObjUrl;
    for (const [k, desc] of savedGlobals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const walk = (node, predicate, out = []) => {
    if (node.nodeType === 1 && predicate(node)) out.push(node);
    for (const child of node.childNodes) walk(child, predicate, out);
    return out;
  };
  const reactProps = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };

  return {
    container,
    root,
    localStore,
    createdUrls,
    revokedUrls,
    unmount,
    findAll: (pred) => walk(container, pred),
    reactProps,
  };
}

function makeFakePng(name) {
  return new File([new Uint8Array(64).fill(1)], name, { type: "image/png" });
}

test("W2C-05-fix RED/GREEN: mock upload revokes local blob URLs on remove, upload error, and unmount without publish", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => false);

  act(() => {
    dom.root.render(
      React.createElement(WholesaleCreateDrawer, makeDrawerProps()),
    );
  });

  const fileInput = dom.findAll(
    (el) =>
      el.tagName === "INPUT" &&
      (el.type === "file" || el.getAttribute("type") === "file"),
  )[0];
  assert.ok(fileInput, "expected gallery file input");

  await act(async () => {
    await dom.reactProps(fileInput).onChange({
      target: { files: [makeFakePng("a.png"), makeFakePng("b.png")], value: "" },
    });
  });

  assert.deepEqual(dom.createdUrls, [
    "blob:drawer-test-1",
    "blob:drawer-test-2",
  ]);
  assert.deepEqual(dom.revokedUrls, []);

  // Remove first image -> immediately revokes blob:drawer-test-1 ONLY
  const removeBtn = dom.findAll(
    (el) =>
      el.tagName === "BUTTON" &&
      el.getAttribute("aria-label") === "移除第1张图片",
  )[0];
  assert.ok(removeBtn, "expected remove button for first image");
  act(() => {
    dom.reactProps(removeBtn).onClick();
  });
  assert.deepEqual(dom.revokedUrls, ["blob:drawer-test-1"]);

  // Unmount drawer without publishing -> revokes remaining blob:drawer-test-2
  dom.unmount();
  assert.deepEqual(dom.revokedUrls, [
    "blob:drawer-test-1",
    "blob:drawer-test-2",
  ]);
});

test("W2C-05-fix RED/GREEN: live upload reuses api.getCachedEvidenceUrl without duplicate createObjectURL and revokes local fallback URLs on partial failure", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  let uploadCalls = 0;
  t.mock.method(api, "uploadEvidence", async () => {
    uploadCalls += 1;
    if (uploadCalls === 1) {
      api.cacheEvidenceUrl("ev_cached_1", "blob:api-owned-1");
      return { id: "ev_cached_1" };
    }
    if (uploadCalls === 2) {
      // Uncached evidence id -> drawer must create local URL
      return { id: "ev_uncached_2" };
    }
    throw new Error("UPLOAD_FAILED");
  });

  act(() => {
    dom.root.render(
      React.createElement(WholesaleCreateDrawer, makeDrawerProps()),
    );
  });

  const fileInput = dom.findAll(
    (el) =>
      el.tagName === "INPUT" &&
      (el.type === "file" || el.getAttribute("type") === "file"),
  )[0];

  // Upload 1 cached file: must reuse api-owned URL without calling URL.createObjectURL
  await act(async () => {
    await dom.reactProps(fileInput).onChange({
      target: { files: [makeFakePng("cached.png")], value: "" },
    });
  });
  assert.deepEqual(dom.createdUrls, []);

  // Upload 2 files where 2nd fails: 1st uncached local URL must be revoked on catch
  await act(async () => {
    await dom.reactProps(fileInput).onChange({
      target: { files: [makeFakePng("u1.png"), makeFakePng("u2.png")], value: "" },
    });
  });
  assert.deepEqual(dom.createdUrls, ["blob:drawer-test-1"]);
  assert.deepEqual(dom.revokedUrls, ["blob:drawer-test-1"]);

  // Unmount must NOT revoke api-owned blob:api-owned-1
  dom.unmount();
  assert.deepEqual(dom.revokedUrls, ["blob:drawer-test-1"]);
  api.clearSession();
});

test("W2C-05-fix RED/GREEN: handleRestoreDraft ignores late async image hydration after draft discard or drawer unmount", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);
  t.mock.method(api, "hasSession", () => true);
  t.mock.method(api, "getCachedEvidenceUrl", () => undefined);

  const hydrationDeferred = createDeferred();
  t.mock.method(api, "fetchEvidenceObjectUrl", () => hydrationDeferred.promise);

  offerHelpers.writeSavedWholesaleDraft("m_ws_1", {
    savedAt: "2026-12-04T00:00:00Z",
    publishMode: "SINGLE",
    category: "PACKAGING",
    title: "被丢弃的草稿",
    appendSpecToTitle: true,
    spuId: "SPU-D1",
    skuCode: "SKU-D1",
    unit: "箱",
    minOrderQty: "10",
    purchaseStep: "1",
    tiers: [{ threshold: "1", unitPrice: "32.00" }],
    specs: [{ key: "", value: "" }],
    batchSpecKeys: ["规格"],
    batchRows: [],
    mixedGroupId: "",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    supplierSkuCode: "",
    supplierCostYuan: "",
    deliveryMethods: ["SHIP"],
    deliveryFeeYuan: "0",
    initialStock: "50",
    description: "",
    images: [{ id: "ev_late_draft", name: "late.png" }],
  });

  act(() => {
    dom.root.render(
      React.createElement(WholesaleCreateDrawer, makeDrawerProps()),
    );
  });

  const restoreBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("恢复未提交草稿"),
  )[0];
  const discardBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("清空草稿"),
  )[0];
  assert.ok(restoreBtn && discardBtn);

  // Start async restore (hydrationDeferred stays pending), then user clicks 清空草稿
  let restorePromise;
  act(() => {
    restorePromise = dom.reactProps(restoreBtn).onClick();
  });
  act(() => {
    dom.reactProps(discardBtn).onClick();
  });

  // Late hydration resolves after discard
  await act(async () => {
    hydrationDeferred.resolve("blob:late-ev");
    await restorePromise;
  });

  // Must NOT hydrate images from the discarded restore
  const imgsAfterDiscard = dom.findAll((el) => el.tagName === "IMG");
  assert.equal(imgsAfterDiscard.length, 0);
  // Wait past 350ms autosave debounce: discarded draft must NOT be resurrected in localStorage
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(offerHelpers.readSavedWholesaleDraft("m_ws_1"), null);
});

test("W2C-05-fix RED/GREEN: synchronous re-entry guard prevents duplicate wholesale.create requests on rapid double-click in SINGLE mode", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  // --- SINGLE mode ---
  const singleDeferred = createDeferred();
  let singleCalls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/commands/wholesale.create")) {
      singleCalls += 1;
      await singleDeferred.promise;
      return Response.json({ data: { id: `off_single_${singleCalls}` } });
    }
    return Response.json({ data: {} });
  });

  act(() => {
    dom.root.render(
      React.createElement(
        WholesaleCreateDrawer,
        makeDrawerProps({
          seed: {
            spuId: "SPU-REENTRY",
            title: "重入测试单品",
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPrice: 32 }],
            deliveryMethods: ["SHIP"],
            deliveryFeeCents: 0,
            fulfillmentMode: "COMPANY_WAREHOUSE",
            images: [{ id: "ev_seed_1", name: "seed.png" }],
          },
        }),
      ),
    );
  });

  const specValInput = dom.findAll(
    (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "规格值1",
  )[0];
  assert.ok(specValInput);
  act(() => {
    dom.reactProps(specValInput).onChange({ target: { value: "标准款" } });
  });

  const singleBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("确认发布并送审"),
  )[0];
  assert.ok(singleBtn);

  // Fire onClick twice synchronously in the same tick before React re-renders disabled={submitting}
  act(() => {
    dom.reactProps(singleBtn).onClick();
    dom.reactProps(singleBtn).onClick();
  });
  await act(async () => {
    singleDeferred.resolve();
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(singleCalls, 1, "SINGLE mode double-click must send exactly 1 wholesale.create");
});

test("W2C-05-fix RED/GREEN: synchronous re-entry guard prevents duplicate wholesale.create requests on rapid double-click in BATCH mode", async (t) => {
  const batchDom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  let batchCalls = 0;
  const batchDeferred = createDeferred();
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/commands/wholesale.create")) {
      batchCalls += 1;
      await batchDeferred.promise;
      return Response.json({ data: { id: `off_batch_${batchCalls}` } });
    }
    return Response.json({ data: {} });
  });

  act(() => {
    batchDom.root.render(
      React.createElement(
        WholesaleCreateDrawer,
        makeDrawerProps({
          initialMode: "BATCH",
          seed: {
            spuId: "SPU-BATCH-RE",
            title: "重入测试批量",
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPrice: 32 }],
            deliveryMethods: ["SHIP"],
            deliveryFeeCents: 0,
            fulfillmentMode: "COMPANY_WAREHOUSE",
            images: [{ id: "ev_seed_1", name: "seed.png" }],
          },
        }),
      ),
    );
  });

  const specInputs = batchDom.findAll(
    (el) =>
      el.tagName === "INPUT" && el.getAttribute("placeholder") === "填写规格",
  );
  assert.equal(specInputs.length, 2);
  act(() => {
    batchDom.reactProps(specInputs[0]).onChange({ target: { value: "大号" } });
    batchDom.reactProps(specInputs[1]).onChange({ target: { value: "中号" } });
  });

  const batchBtn = batchDom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("批量发布 2 个规格并送审"),
  )[0];
  assert.ok(batchBtn);

  act(() => {
    batchDom.reactProps(batchBtn).onClick();
    batchDom.reactProps(batchBtn).onClick();
  });
  await act(async () => {
    batchDeferred.resolve();
    await new Promise((r) => setTimeout(r, 40));
  });
  assert.equal(batchCalls, 2, "BATCH mode double-click with 2 rows must send exactly 2 wholesale.create");
});

test("W2C-05-fix GREEN: mock publish hands off uploaded blob URL to api cache instead of revoking on close", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => false);
  const created = [];

  act(() => {
    dom.root.render(
      React.createElement(
        WholesaleCreateDrawer,
        makeDrawerProps({
          onBatchItemCreated: (product) => created.push(product),
        }),
      ),
    );
  });

  const titleInput = dom.findAll(
    (el) =>
      el.tagName === "INPUT" &&
      String(el.getAttribute("placeholder") ?? "").includes("纸箱"),
  )[0];
  assert.ok(titleInput, "expected title input");
  act(() => {
    dom.reactProps(titleInput).onChange({ target: { value: "模拟发布测试品" } });
  });

  const fileInput = dom.findAll(
    (el) =>
      el.tagName === "INPUT" &&
      (el.type === "file" || el.getAttribute("type") === "file"),
  )[0];
  await act(async () => {
    await dom.reactProps(fileInput).onChange({
      target: { files: [makeFakePng("pub.png")], value: "" },
    });
  });

  const submitBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("确认发布并送审"),
  )[0];
  await act(async () => {
    dom.reactProps(submitBtn).onClick();
    await new Promise((r) => setTimeout(r, 20));
  });

  assert.equal(created.length, 1);
  const handedUrl = created[0].imageUrl;
  assert.equal(handedUrl, "blob:drawer-test-1");

  // Unmounting after successful publish keeps blob URL alive in api cache
  dom.unmount();
  assert.deepEqual(dom.revokedUrls, []);
  assert.equal(api.getCachedEvidenceUrl(created[0].evidenceId), handedUrl);

  // Session clear revokes it cleanly
  api.clearSession();
  assert.deepEqual(dom.revokedUrls, [handedUrl]);
});

test("W2C-05-fix RED/GREEN (#308-1): unmounting during in-flight BATCH submit stops subsequent wholesale.create calls and suppresses parent callbacks", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  let createCalls = 0;
  let row1Resolve;
  const row1Gate = new Promise((r) => {
    row1Resolve = r;
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/commands/wholesale.create")) {
      createCalls += 1;
      if (createCalls === 1) await row1Gate;
      return Response.json({ data: { id: `off_unmount_${createCalls}` } });
    }
    return Response.json({ data: {} });
  });

  const itemCreated = [];
  let completedCalls = 0;

  act(() => {
    dom.root.render(
      React.createElement(
        WholesaleCreateDrawer,
        makeDrawerProps({
          initialMode: "BATCH",
          onBatchItemCreated: (p) => itemCreated.push(p),
          onCompleted: () => {
            completedCalls += 1;
          },
          seed: {
            spuId: "SPU-BATCH-UNMOUNT",
            title: "卸载中止批量测试",
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPrice: 32 }],
            deliveryMethods: ["SHIP"],
            deliveryFeeCents: 0,
            fulfillmentMode: "COMPANY_WAREHOUSE",
            images: [{ id: "ev_seed_1", name: "seed.png" }],
          },
        }),
      ),
    );
  });

  const specInputs = dom.findAll(
    (el) =>
      el.tagName === "INPUT" && el.getAttribute("placeholder") === "填写规格",
  );
  assert.equal(specInputs.length, 2);
  act(() => {
    dom.reactProps(specInputs[0]).onChange({ target: { value: "规格A" } });
    dom.reactProps(specInputs[1]).onChange({ target: { value: "规格B" } });
  });

  const batchBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("批量发布 2 个规格并送审"),
  )[0];
  assert.ok(batchBtn);

  act(() => {
    dom.reactProps(batchBtn).onClick();
  });
  assert.equal(createCalls, 1, "first row request should be in flight");

  // Unmount while row 1 is still in flight
  dom.unmount();

  await act(async () => {
    row1Resolve();
    await new Promise((r) => setTimeout(r, 40));
  });

  assert.equal(createCalls, 1, "must NOT send row 2 wholesale.create after drawer unmount");
  assert.equal(itemCreated.length, 0, "must NOT invoke onBatchItemCreated after drawer unmount");
  assert.equal(completedCalls, 0, "must NOT invoke onCompleted after drawer unmount");
});

test("W2C-05-fix RED/GREEN (#308-2): unmounting during in-flight SINGLE submit never delivers revoked blob URL or invokes onCompleted", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  t.mock.method(api, "uploadEvidence", async () => ({ id: "ev_uncached_single" }));
  let submitResolve;
  const submitGate = new Promise((r) => {
    submitResolve = r;
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/commands/wholesale.create")) {
      await submitGate;
      return Response.json({ data: { id: "off_single_unmount" } });
    }
    return Response.json({ data: {} });
  });

  const itemCreated = [];
  let completedCalls = 0;

  act(() => {
    dom.root.render(
      React.createElement(
        WholesaleCreateDrawer,
        makeDrawerProps({
          onBatchItemCreated: (p) => itemCreated.push(p),
          onCompleted: () => {
            completedCalls += 1;
          },
          seed: {
            spuId: "SPU-SINGLE-UNMOUNT",
            title: "卸载单品测试",
            category: "PACKAGING",
            unit: "箱",
            minOrderQty: 10,
            purchaseStep: 5,
            tiers: [{ threshold: 1, unitPrice: 28 }],
            deliveryMethods: ["SHIP"],
            deliveryFeeCents: 0,
            fulfillmentMode: "COMPANY_WAREHOUSE",
            images: [],
          },
        }),
      ),
    );
  });

  const fileInput = dom.findAll(
    (el) =>
      el.tagName === "INPUT" &&
      (el.type === "file" || el.getAttribute("type") === "file"),
  )[0];
  await act(async () => {
    await dom.reactProps(fileInput).onChange({
      target: { files: [makeFakePng("single.png")], value: "" },
    });
  });
  assert.deepEqual(dom.createdUrls, ["blob:drawer-test-1"]);

  const specValInput = dom.findAll(
    (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "规格值1",
  )[0];
  assert.ok(specValInput);
  act(() => {
    dom.reactProps(specValInput).onChange({ target: { value: "标准款" } });
  });

  const submitBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("确认发布并送审"),
  )[0];
  act(() => {
    dom.reactProps(submitBtn).onClick();
  });

  // Unmount while single submit is in flight -> revokes blob:drawer-test-1
  dom.unmount();
  assert.deepEqual(dom.revokedUrls, ["blob:drawer-test-1"]);

  await act(async () => {
    submitResolve();
    await new Promise((r) => setTimeout(r, 40));
  });

  assert.equal(itemCreated.length, 0, "must NOT deliver revoked blob URL to onBatchItemCreated after unmount");
  assert.equal(completedCalls, 0, "must NOT invoke onCompleted after unmount");
});

test("W2C-05-fix RED/GREEN (#308-3): unmounting during multi-file upload stops subsequent evidence.upload calls and avoids extra blob creation", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  let uploadCalls = 0;
  let firstUploadResolve;
  const firstUploadGate = new Promise((r) => {
    firstUploadResolve = r;
  });
  t.mock.method(api, "uploadEvidence", async () => {
    uploadCalls += 1;
    if (uploadCalls === 1) await firstUploadGate;
    return { id: `ev_multi_unmount_${uploadCalls}` };
  });

  act(() => {
    dom.root.render(
      React.createElement(WholesaleCreateDrawer, makeDrawerProps()),
    );
  });

  const fileInput = dom.findAll(
    (el) =>
      el.tagName === "INPUT" &&
      (el.type === "file" || el.getAttribute("type") === "file"),
  )[0];

  let uploadPromise;
  act(() => {
    uploadPromise = dom.reactProps(fileInput).onChange({
      target: { files: [makeFakePng("1.png"), makeFakePng("2.png")], value: "" },
    });
  });
  assert.equal(uploadCalls, 1, "first upload should be in flight");

  // Unmount while file 1 is still uploading
  dom.unmount();

  await act(async () => {
    firstUploadResolve();
    await uploadPromise;
  });

  assert.equal(uploadCalls, 1, "must NOT send evidence.upload for file 2 after unmount");
  assert.deepEqual(dom.createdUrls, [], "must NOT allocate new blob URL after unmount");
});

test("Issue #329: resolveBatchRowTiers scales subsequent tiers proportionally and preserves monotonicity and 1-cent floor", () => {
  const shared = [
    { threshold: 1, unitPriceCents: 10000, unitPrice: 100 },
    { threshold: 50, unitPriceCents: 9000, unitPrice: 90 },
    { threshold: 100, unitPriceCents: 8000, unitPrice: 80 },
  ];

  // Scaling UP: ¥200 preserves 9折 (¥180) and 8折 (¥160) instead of collapsing to ¥90 / ¥80
  assert.deepEqual(createModel.resolveBatchRowTiers(shared, 20000), [
    { threshold: 1, unitPriceCents: 20000, unitPrice: 200 },
    { threshold: 50, unitPriceCents: 18000, unitPrice: 180 },
    { threshold: 100, unitPriceCents: 16000, unitPrice: 160 },
  ]);

  // Scaling DOWN: ¥60 preserves 9折 (¥54) and 8折 (¥48) instead of flat ¥60 / ¥60 / ¥60
  assert.deepEqual(createModel.resolveBatchRowTiers(shared, 6000), [
    { threshold: 1, unitPriceCents: 6000, unitPrice: 60 },
    { threshold: 50, unitPriceCents: 5400, unitPrice: 54 },
    { threshold: 100, unitPriceCents: 4800, unitPrice: 48 },
  ]);

  // Tiny price floor: ¥0.01 stays >= 1 cent and non-increasing
  const tiny = createModel.resolveBatchRowTiers(shared, 1);
  assert.deepEqual(tiny, [
    { threshold: 1, unitPriceCents: 1, unitPrice: 0.01 },
    { threshold: 50, unitPriceCents: 1, unitPrice: 0.01 },
    { threshold: 100, unitPriceCents: 1, unitPrice: 0.01 },
  ]);

  // Small price with fractional rounding remains strictly positive and monotonic
  const smallCurve = [
    { threshold: 1, unitPriceCents: 10000, unitPrice: 100 },
    { threshold: 10, unitPriceCents: 5000, unitPrice: 50 },
    { threshold: 50, unitPriceCents: 2500, unitPrice: 25 },
  ];
  assert.deepEqual(
    createModel.resolveBatchRowTiers(smallCurve, 3).map((t) => t.unitPriceCents),
    [3, 2, 1],
  );

  // Non-round ratio rounds to nearest cent
  const oddCurve = [
    { threshold: 1, unitPriceCents: 3200, unitPrice: 32 },
    { threshold: 50, unitPriceCents: 2850, unitPrice: 28.5 },
  ];
  assert.deepEqual(createModel.resolveBatchRowTiers(oddCurve, 5000), [
    { threshold: 1, unitPriceCents: 5000, unitPrice: 50 },
    { threshold: 50, unitPriceCents: 4453, unitPrice: 44.53 },
  ]);

  // Single tier override
  assert.deepEqual(
    createModel.resolveBatchRowTiers(
      [{ threshold: 1, unitPriceCents: 10000, unitPrice: 100 }],
      20000,
    ),
    [{ threshold: 1, unitPriceCents: 20000, unitPrice: 200 }],
  );

  // Exact identity when override equals shared base price
  assert.deepEqual(createModel.resolveBatchRowTiers(shared, 10000), shared);

  // Undefined override returns a copy of shared tiers
  const copy = createModel.resolveBatchRowTiers(shared, undefined);
  assert.deepEqual(copy, shared);
  assert.notEqual(copy, shared);
});

test("Issue #329: WholesaleVariantEditor renders real-time proportional tier preview and per-row dropship cost input", () => {
  const sharedDraftTiers = [
    { threshold: "1", unitPrice: "100" },
    { threshold: "50", unitPrice: "90" },
    { threshold: "100", unitPrice: "80" },
  ];
  const parsedShared = createModel.parsePreviewWholesaleTiers(sharedDraftTiers);
  assert.equal(createModel.buildBatchRowTierPreview(parsedShared, ""), null);
  assert.deepEqual(createModel.buildBatchRowTierPreview(parsedShared, "200"), {
    kind: "preview",
    summary: "1+ ¥200 · 50+ ¥180 (9折) · 100+ ¥160 (8折)",
    isMultiTier: true,
  });
  assert.deepEqual(createModel.buildBatchRowTierPreview(parsedShared, "60"), {
    kind: "preview",
    summary: "1+ ¥60 · 50+ ¥54 (9折) · 100+ ¥48 (8折)",
    isMultiTier: true,
  });
  assert.deepEqual(createModel.buildBatchRowTierPreview(parsedShared, "0"), {
    kind: "invalid",
    summary: "独立首档价必须大于 0 元",
    isMultiTier: false,
  });

  const rows = [
    offerHelpers.makeBatchRow("SKU-329", 0, ["规格"], {
      specValues: { 规格: "小号经济款" },
      overrideBasePriceYuan: "60",
      overrideSupplierCostYuan: "30",
    }),
    offerHelpers.makeBatchRow("SKU-329", 1, ["规格"], {
      specValues: { 规格: "大号加厚款" },
      overrideBasePriceYuan: "200",
      overrideSupplierCostYuan: "",
    }),
  ];

  const dropshipHtml = renderToStaticMarkup(
    React.createElement(WholesaleVariantEditor, {
      form: {
        batchSpecKeys: ["规格"],
        batchRows: rows,
        tiers: sharedDraftTiers,
        unit: "箱",
        fulfillmentMode: "SUPPLIER_DROPSHIP",
        supplierSkuCode: "FAC-BASE",
        supplierCostYuan: "55",
      },
      baseSkuPrefix: "SKU-329",
      submitting: false,
      succeededBatchCount: 0,
      failedBatchCount: 0,
      dispatch: () => {},
      onError: () => {},
    }),
  );

  assert.ok(dropshipHtml.includes("按默认折扣等比换算："));
  assert.ok(dropshipHtml.includes("1+ ¥60 · 50+ ¥54 (9折) · 100+ ¥48 (8折)"));
  assert.ok(dropshipHtml.includes("1+ ¥200 · 50+ ¥180 (9折) · 100+ ¥160 (8折)"));
  assert.ok(dropshipHtml.includes("代发结算底价（选填）"));
  assert.ok(dropshipHtml.includes('aria-label="第1行代发结算底价"'));
  assert.ok(dropshipHtml.includes('aria-label="第2行代发结算底价"'));
  assert.ok(dropshipHtml.includes('placeholder="默认 55"'));
  assert.ok(dropshipHtml.includes('value="30"'));

  const warehouseHtml = renderToStaticMarkup(
    React.createElement(WholesaleVariantEditor, {
      form: {
        batchSpecKeys: ["规格"],
        batchRows: rows,
        tiers: sharedDraftTiers,
        unit: "箱",
        fulfillmentMode: "COMPANY_WAREHOUSE",
        supplierSkuCode: "",
        supplierCostYuan: "55",
      },
      baseSkuPrefix: "SKU-329",
      submitting: false,
      succeededBatchCount: 0,
      failedBatchCount: 0,
      dispatch: () => {},
      onError: () => {},
    }),
  );
  assert.ok(!warehouseHtml.includes("代发结算底价（选填）"));
});

test("Issue #329: batch dropship validation, fallback, duplicateBatchRow, draft hydration and submission carry per-row scaled tiers and cost", async () => {
  const init = formReducer.createInitialWholesaleFormState({
    initialMode: "BATCH",
    baseCodeSeed: "DS329",
    defaultMixedGroupId: "",
    selectableCategories: BASE_CATEGORIES,
    suppliers: BASE_SUPPLIERS,
    mixedPolicies: BASE_POLICIES,
  });
  let form = formReducer.wholesaleCreateFormReducer(init, {
    type: "SET_FULFILLMENT_MODE",
    mode: "SUPPLIER_DROPSHIP",
    firstActiveSupplierId: "sup_active",
  });
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "PATCH_FIELDS",
    patch: {
      title: "商用打包纸箱",
      supplierCostYuan: "55",
      supplierSkuCode: "FAC-SHARED",
    },
  });
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "APPEND_IMAGES",
    items: [{ id: "ev_ds_1", name: "box.png" }],
  });
  // Shared 3-tier curve: 1+ ¥100, 50+ ¥90, 100+ ¥80
  form = {
    ...form,
    tiers: [
      { threshold: "1", unitPrice: "100" },
      { threshold: "50", unitPrice: "90" },
      { threshold: "100", unitPrice: "80" },
    ],
  };

  // Row 1: small economy SKU (¥60 override + ¥32.50 custom dropship cost)
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "UPDATE_BATCH_ROW",
    rowId: form.batchRows[0].rowId,
    updater: () => ({
      specValues: { 规格: "小号经济款" },
      overrideBasePriceYuan: "60",
      overrideSupplierCostYuan: "32.50",
    }),
  });
  // Row 2: large heavy SKU (¥200 override + blank row cost -> falls back to shared ¥55)
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "UPDATE_BATCH_ROW",
    rowId: form.batchRows[1].rowId,
    updater: () => ({
      specValues: { 规格: "大号加厚款" },
      overrideBasePriceYuan: "200",
      overrideSupplierCostYuan: "",
    }),
  });

  // duplicateBatchRow preserves overrideSupplierCostYuan
  const duplicated = createModel.duplicateBatchRow(
    form.batchRows,
    "SKU-DS329",
    form.batchSpecKeys,
    0,
  );
  assert.equal(duplicated.length, 3);
  assert.equal(duplicated[2].overrideSupplierCostYuan, "32.50");
  assert.equal(duplicated[2].overrideBasePriceYuan, "60");

  // Add Row 3 with explicit 0 yuan cost override and no price override
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "ADD_EMPTY_BATCH_ROW",
    baseSkuPrefix: "SKU-DS329",
  });
  form = formReducer.wholesaleCreateFormReducer(form, {
    type: "UPDATE_BATCH_ROW",
    rowId: form.batchRows[2].rowId,
    updater: () => ({
      specValues: { 规格: "赠品试样款" },
      overrideBasePriceYuan: "",
      overrideSupplierCostYuan: "0",
    }),
  });

  // Draft serialization + hydration preserves overrideSupplierCostYuan AND handles legacy drafts without it
  const snapshot = createModel.buildWholesaleDraftSnapshot({
    savedAt: "2026-12-07T08:30:00Z",
    ...form,
  });
  assert.equal(snapshot.batchRows[0].overrideSupplierCostYuan, "32.50");
  assert.equal(snapshot.batchRows[1].overrideSupplierCostYuan, "");
  assert.equal(snapshot.batchRows[2].overrideSupplierCostYuan, "0");

  const restoredNew = createModel.restoreBatchRowsFromDraft(
    snapshot.batchRows,
    form.batchSpecKeys,
    "SKU-DS329",
  );
  assert.equal(restoredNew[0].overrideSupplierCostYuan, "32.50");
  assert.equal(restoredNew[2].overrideSupplierCostYuan, "0");

  const restoredLegacy = createModel.restoreBatchRowsFromDraft(
    [
      {
        specValues: { 规格: "老草稿规格" },
        skuCode: "SKU-LEGACY-01",
        overrideBasePriceYuan: "120",
        stock: "80",
        supplierSkuCode: "FAC-OLD",
      },
    ],
    ["规格"],
    "SKU-DS329",
  );
  assert.equal(restoredLegacy[0].overrideSupplierCostYuan, "");

  // Validation rejects invalid negative/non-numeric per-row dropship cost
  const sharedRes = createModel.validateSharedWholesaleFields({
    canCreate: true,
    selectedMixedPolicy: null,
    imageCount: form.images.length,
    ...form,
  });
  assert.equal(sharedRes.ok, true);

  const badRows = form.batchRows.map((row, idx) =>
    idx === 1 ? { ...row, overrideSupplierCostYuan: "-12" } : row,
  );
  const badPlan = createModel.validateAndBuildBatchRowPlans({
    batchRows: badRows,
    batchSpecKeys: form.batchSpecKeys,
    title: form.title,
    appendSpecToTitle: form.appendSpecToTitle,
    description: form.description,
    unit: form.unit,
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    supplierSkuCode: form.supplierSkuCode,
    shared: sharedRes.value,
  });
  assert.equal(badPlan.ok, false);
  assert.match(badPlan.error, /第 2 行规格：请填写有效的代发结算底价/);

  // Warehouse mode ignores stale per-row dropship cost and strips cost to null
  const whPlan = createModel.validateAndBuildBatchRowPlans({
    batchRows: badRows,
    batchSpecKeys: form.batchSpecKeys,
    title: form.title,
    appendSpecToTitle: form.appendSpecToTitle,
    description: form.description,
    unit: form.unit,
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierSkuCode: form.supplierSkuCode,
    shared: { ...sharedRes.value, resolvedCostCents: null },
  });
  assert.equal(whPlan.ok, true);
  assert.deepEqual(
    whPlan.value.map((p) => p.effectiveSupplierCostCents),
    [null, null, null],
  );
  const strippedPayload = payloadBuilder.buildWholesaleCreateCommandPayload({
    merchantId: "m_ws_1",
    spuId: form.spuId,
    skuCode: "SKU-WH",
    title: "仓发款",
    category: form.category,
    unit: form.unit,
    mixedGroupId: "",
    specs: {},
    stock: 100,
    description: "仓发",
    images: form.images,
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "sup_active",
    supplierSkuCode: "FAC-X",
    supplierCostCents: 9999,
    tiers: sharedRes.value.parsedTiers,
    shared: sharedRes.value,
  });
  assert.equal(strippedPayload.supplierCostCents, null);

  // Full live batch submission verifies both command payloads and local created details
  const submittedPayloads = [];
  const createdDetails = [];
  let completedArgs = null;

  await payloadBuilder.submitBatchWholesaleOffers({
    form,
    merchantId: "m_ws_1",
    merchantName: "测试商行",
    shared: sharedRes.value,
    isLive: true,
    createOfferWithKey: async (payload) => {
      submittedPayloads.push(payload);
      return { id: `off_329_${submittedPayloads.length}` };
    },
    formatError: (_cause, fallback) => fallback,
    clearDraft: () => {},
    setSubmitting: () => {},
    setError: (msg) => {
      if (msg) throw new Error(`Unexpected submit error: ${msg}`);
    },
    onRowSubmitting: () => {},
    onRowSucceeded: () => {},
    onRowFailed: (_id, msg) => {
      throw new Error(`Unexpected row failure: ${msg}`);
    },
    onItemCreated: (_product, detail) => createdDetails.push(detail),
    onCompleted: (count, usedBatch) => {
      completedArgs = [count, usedBatch];
    },
  });

  assert.deepEqual(completedArgs, [3, true]);
  assert.equal(submittedPayloads.length, 3);
  assert.equal(createdDetails.length, 3);

  // Row 1: scaled down to 60/54/48 + explicit cost 3250
  assert.deepEqual(submittedPayloads[0].tiers, [
    { threshold: 1, unitPriceCents: 6000 },
    { threshold: 50, unitPriceCents: 5400 },
    { threshold: 100, unitPriceCents: 4800 },
  ]);
  assert.equal(submittedPayloads[0].supplierCostCents, 3250);
  assert.equal(createdDetails[0].supplierCostCents, 3250);
  assert.deepEqual(createdDetails[0].tiers, submittedPayloads[0].tiers);

  // Row 2: scaled up to 200/180/160 + fallback to shared cost 5500
  assert.deepEqual(submittedPayloads[1].tiers, [
    { threshold: 1, unitPriceCents: 20000 },
    { threshold: 50, unitPriceCents: 18000 },
    { threshold: 100, unitPriceCents: 16000 },
  ]);
  assert.equal(submittedPayloads[1].supplierCostCents, 5500);
  assert.equal(createdDetails[1].supplierCostCents, 5500);
  assert.deepEqual(createdDetails[1].tiers, submittedPayloads[1].tiers);

  // Row 3: inherited 100/90/80 + explicit 0-cent cost override (not replaced by 5500)
  assert.deepEqual(submittedPayloads[2].tiers, [
    { threshold: 1, unitPriceCents: 10000 },
    { threshold: 50, unitPriceCents: 9000 },
    { threshold: 100, unitPriceCents: 8000 },
  ]);
  assert.equal(submittedPayloads[2].supplierCostCents, 0);
  assert.equal(createdDetails[2].supplierCostCents, 0);
});
