import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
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
                  `export { WholesaleCreateDrawer } from "/@fs/${srcRoot}pages/merchant/offers/WholesaleCreateDrawer.tsx";`,
                  `export * as createModel from "/@fs/${srcRoot}pages/merchant/offers/wholesaleCreateModel.ts";`,
                  `export * as formReducer from "/@fs/${srcRoot}pages/merchant/offers/wholesaleCreateFormReducer.ts";`,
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

const { WholesaleCreateDrawer, createModel, formReducer, offerHelpers } =
  await loadWholesaleModules();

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
