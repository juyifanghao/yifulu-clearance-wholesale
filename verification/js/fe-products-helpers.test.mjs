import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

async function loadHelpers() {
  const source = new URL(
    "../../clients/admin-web/src/pages/products/productHelpers.ts",
    import.meta.url,
  );
  return (await runnerImport(fileURLToPath(source), { configFile: false })).module;
}

const {
  CATEGORY_CODE_PATTERN,
  CONDITION_DISPLAY,
  DEMO_CATEGORY_PRESETS,
  REJECT_PRESETS,
  SUSPEND_PRESETS,
  buildProductStatusTabs,
  formatConditionText,
  formatDeliveryMethods,
  getProductPageTitle,
  resolveEditorConditionCode,
  validateCategoryDraft,
  validateProductEditorFields,
} = await loadHelpers();

test("formatConditionText maps known condition codes and guards empty, unknown, and prototype keys", () => {
  assert.equal(Object.getPrototypeOf(CONDITION_DISPLAY), null);
  assert.ok(Object.isFrozen(CONDITION_DISPLAY));
  assert.equal(CONDITION_DISPLAY.constructor, undefined);

  for (const [code, label] of [
    ["NEW_OVERSTOCK", "全新尾货"],
    ["DISPLAY_SAMPLE", "门店撤柜样品"],
    ["USED_EQUIPMENT", "闲置商用设备"],
    ["MIXED_ASSETS", "撤场打包物资"],
    ["OTHER", "其他合规物资"],
  ]) {
    assert.equal(formatConditionText(code), label, code);
  }

  for (const empty of [undefined, null, ""]) {
    assert.equal(formatConditionText(empty), "—");
  }

  for (const unknown of ["CUSTOM_GRADE", "constructor", "__proto__", "toString"]) {
    assert.equal(formatConditionText(unknown), unknown, unknown);
  }
});

test("formatDeliveryMethods formats pickup/ship combinations and defaults on empty or missing input", () => {
  for (const empty of [undefined, null, []]) {
    assert.equal(formatDeliveryMethods(empty), "快递发货 / 到店自提");
  }
  assert.equal(formatDeliveryMethods(["SHIP"]), "快递发货");
  assert.equal(formatDeliveryMethods(["PICKUP"]), "到店自提");
  assert.equal(formatDeliveryMethods(["SHIP", "PICKUP"]), "快递发货 · 到店自提");
  assert.equal(formatDeliveryMethods(["PICKUP", "SHIP"]), "到店自提 · 快递发货");
  assert.equal(formatDeliveryMethods(["UNKNOWN_MODE"]), "快递发货");
});

test("preset constants preserve expected review options and immutable demo category presets", () => {
  assert.equal(REJECT_PRESETS.length, 4);
  assert.equal(SUSPEND_PRESETS.length, 3);
  assert.equal(DEMO_CATEGORY_PRESETS.length, 4);
  assert.ok(Object.isFrozen(DEMO_CATEGORY_PRESETS));
  for (const preset of DEMO_CATEGORY_PRESETS) {
    assert.ok(Object.isFrozen(preset));
    assert.ok(Object.isFrozen(preset.scenes));
    assert.match(preset.code, CATEGORY_CODE_PATTERN);
    assert.ok(preset.name.length > 0);
    assert.ok(preset.scenes.length > 0);
  }
});

test("validateCategoryDraft normalizes valid drafts and isolates scene array mutations", () => {
  const scenes = ["CLEARANCE", "WHOLESALE"];
  const result = validateCategoryDraft({
    code: "  hardware_01 ",
    name: "  五金工具  ",
    parentCode: "  root_cat ",
    scenes,
    sortOrder: "25",
    enabled: false,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.payload, {
    code: "HARDWARE_01",
    name: "五金工具",
    parentCode: "ROOT_CAT",
    scenes: ["CLEARANCE", "WHOLESALE"],
    sortOrder: 25,
    enabled: false,
  });
  scenes.push("EXTRA");
  assert.deepEqual(result.payload.scenes, ["CLEARANCE", "WHOLESALE"]);
});

test("validateCategoryDraft enforces code pattern, name, scenes, and sortOrder boundaries", () => {
  const base = {
    code: "AB",
    name: "测试类目",
    parentCode: "",
    scenes: ["CLEARANCE"],
    sortOrder: "0",
    enabled: true,
  };

  assert.equal(validateCategoryDraft(base).ok, true);
  assert.equal(
    validateCategoryDraft({ ...base, code: "A" + "9".repeat(39), sortOrder: "100000" }).ok,
    true,
  );
  assert.equal(validateCategoryDraft({ ...base, sortOrder: "" }).ok, true);

  for (const badCode of ["", "   ", "A", "1AB", "_AB", "AB-CD", "五金", "A" + "1".repeat(40)]) {
    const res = validateCategoryDraft({ ...base, code: badCode });
    assert.equal(res.ok, false, badCode);
    assert.equal(
      res.error,
      "类目编码须以大写字母开头，仅含大写字母、数字或下划线（2-40 位）",
    );
  }

  for (const badName of ["", "   "]) {
    const res = validateCategoryDraft({ ...base, name: badName });
    assert.equal(res.ok, false);
    assert.equal(res.error, "请填写类目中文名称");
  }

  const noScenes = validateCategoryDraft({ ...base, scenes: [] });
  assert.equal(noScenes.ok, false);
  assert.equal(noScenes.error, "请至少勾选一个适用交易板块（企业清仓或批发市场）");

  for (const badOrder of ["-1", "100001", "1.5", "NaN", "abc", "Infinity"]) {
    const res = validateCategoryDraft({ ...base, sortOrder: badOrder });
    assert.equal(res.ok, false, badOrder);
    assert.equal(res.error, "排序值须为 0 至 100000 的整数");
  }

  // Validation error precedence: code -> name -> scenes -> sortOrder
  const allInvalid = validateCategoryDraft({
    code: "x",
    name: "",
    parentCode: "",
    scenes: [],
    sortOrder: "-1",
    enabled: true,
  });
  assert.equal(allInvalid.ok, false);
  assert.equal(
    allInvalid.error,
    "类目编码须以大写字母开头，仅含大写字母、数字或下划线（2-40 位）",
  );
});

test("resolveEditorConditionCode maps Chinese editor labels and defaults unknown or prototype keys to OTHER", () => {
  for (const [label, code] of [
    ["全新库存", "NEW_OVERSTOCK"],
    ["尾货积压", "MIXED_ASSETS"],
    ["闲置资产", "DISPLAY_SAMPLE"],
    ["二手设备", "USED_EQUIPMENT"],
  ]) {
    assert.equal(resolveEditorConditionCode(label), code, label);
  }
  for (const fallback of [undefined, null, "", "其他", "constructor", "__proto__"]) {
    assert.equal(resolveEditorConditionCode(fallback), "OTHER");
  }
});

test("validateProductEditorFields checks title, priceCents, and stock in strict precedence order", () => {
  assert.equal(validateProductEditorFields("商用冷柜", 100, "1"), "");
  assert.equal(validateProductEditorFields("", null, ""), "请先填写商品名称");
  assert.equal(validateProductEditorFields("   ", 100, "10"), "请先填写商品名称");
  assert.equal(validateProductEditorFields("商用冷柜", null, "10"), "请填写有效价格");
  assert.equal(validateProductEditorFields("商用冷柜", 0, "10"), "请填写有效价格");
  assert.equal(validateProductEditorFields("商用冷柜", -50, "10"), "请填写有效价格");
  assert.equal(validateProductEditorFields("商用冷柜", 100, ""), "请填写库存");
  assert.equal(validateProductEditorFields("商用冷柜", 100, "0"), "请填写库存");
  assert.equal(validateProductEditorFields("商用冷柜", 100, "-3"), "请填写库存");
});

test("getProductPageTitle returns exact platform and merchant titles across all modes", () => {
  assert.equal(getProductPageTitle(true, "clearance"), "企业清仓审核");
  assert.equal(getProductPageTitle(true, "wholesale"), "批发商品审核");
  assert.equal(getProductPageTitle(true, "all"), "类目与商品");
  assert.equal(getProductPageTitle(false, "clearance"), "企业清仓");
  assert.equal(getProductPageTitle(false, "wholesale"), "批发商品");
  assert.equal(getProductPageTitle(false, "all"), "批发商品");
});

test("buildProductStatusTabs summarizes counts for empty and mixed product lists", () => {
  assert.deepEqual(buildProductStatusTabs([]), [
    { key: "全部状态", label: "全部", count: 0 },
    { key: "待审核", label: "待审核", count: 0 },
    { key: "已上架", label: "已上架", count: 0 },
    { key: "需修改", label: "需修改", count: 0 },
    { key: "已下架", label: "已下架", count: 0 },
  ]);

  const sample = [
    { status: "PENDING_REVIEW" },
    { status: "PENDING_REVIEW" },
    { status: "PUBLISHED" },
    { status: "REJECTED" },
    { status: "SUSPENDED" },
    { status: "SUSPENDED" },
    { status: "SUSPENDED" },
    { status: "DRAFT" },
  ];
  assert.deepEqual(buildProductStatusTabs(sample), [
    { key: "全部状态", label: "全部", count: 8 },
    { key: "待审核", label: "待审核", count: 2 },
    { key: "已上架", label: "已上架", count: 1 },
    { key: "需修改", label: "需修改", count: 1 },
    { key: "已下架", label: "已下架", count: 3 },
  ]);
});

async function loadProductEditorModel() {
  const source = new URL(
    "../../clients/admin-web/src/pages/products/editor/productEditorModel.ts",
    import.meta.url,
  );
  return (await runnerImport(fileURLToPath(source), { configFile: false })).module;
}

async function loadCategoryDictionaryModel() {
  const source = new URL(
    "../../clients/admin-web/src/pages/products/editor/categoryDictionaryModel.ts",
    import.meta.url,
  );
  return (await runnerImport(fileURLToPath(source), { configFile: false })).module;
}

const productEditorModel = await loadProductEditorModel();
const categoryDictionaryModel = await loadCategoryDictionaryModel();

test("productEditorModel reducer manages steps, fields, dirty state, and submission lifecycle", () => {
  const {
    createInitialProductEditorState,
    isProductEditorDirty,
    productEditorReducer,
  } = productEditorModel;

  const clearanceInit = createInitialProductEditorState("clearance");
  assert.equal(clearanceInit.step, 1);
  assert.equal(clearanceInit.category, "商用设备");
  assert.equal(clearanceInit.price, "");
  assert.equal(clearanceInit.stock, "1");
  assert.equal(isProductEditorDirty(clearanceInit), false);

  const wholesaleInit = createInitialProductEditorState("wholesale");
  assert.equal(wholesaleInit.category, "家居百货");
  assert.equal(wholesaleInit.price, "9.80");
  assert.equal(wholesaleInit.stock, "1000");
  assert.equal(isProductEditorDirty(wholesaleInit), false);

  let s = productEditorReducer(clearanceInit, { type: "PREV_STEP" });
  assert.equal(s.step, 1);
  s = productEditorReducer(s, { type: "NEXT_STEP" });
  assert.equal(s.step, 2);
  s = productEditorReducer(s, { type: "NEXT_STEP" });
  assert.equal(s.step, 3);
  s = productEditorReducer(s, { type: "NEXT_STEP" });
  assert.equal(s.step, 3);
  s = productEditorReducer(s, { type: "PREV_STEP" });
  assert.equal(s.step, 2);

  s = productEditorReducer(s, { type: "SET_FIELD", field: "title", value: "   " });
  assert.equal(isProductEditorDirty(s), false);
  s = productEditorReducer(s, { type: "SET_FIELD", field: "assetRef", value: "EQ-01" });
  assert.equal(isProductEditorDirty(s), true);
  s = productEditorReducer(s, { type: "SET_SALE_MODE", saleMode: "TAKE_ALL" });
  assert.equal(s.saleMode, "TAKE_ALL");

  s = productEditorReducer(s, { type: "SET_LIVE_ERROR", error: "临时错误" });
  assert.equal(s.liveError, "临时错误");
  s = productEditorReducer(s, { type: "SUBMIT_START" });
  assert.equal(s.busy, true);
  assert.equal(s.liveError, "");
  s = productEditorReducer(s, { type: "SUBMIT_SUCCESS" });
  assert.equal(s.busy, false);
  assert.equal(s.saved, true);
  s = productEditorReducer(s, { type: "CLEAR_SAVED" });
  assert.equal(s.saved, false);
  s = productEditorReducer(s, { type: "SUBMIT_ERROR", error: "网络异常" });
  assert.equal(s.busy, false);
  assert.equal(s.liveError, "网络异常");
});

test("validateProductEditorLiveSubmission enforces field, merchant, image, and clearance disclosure rules", () => {
  const { createInitialProductEditorState, validateProductEditorLiveSubmission } =
    productEditorModel;
  const fakeFile = { name: "cover.png" };
  const baseState = {
    ...createInitialProductEditorState("clearance"),
    title: "商用四门冷柜",
    price: "1200.00",
    stock: "2",
    assetRef: "EQ-2026-0001",
    defects: "门边轻微划痕",
    imageFile: fakeFile,
  };

  // 基础字段或无效价格优先拦截
  const badField = validateProductEditorLiveSubmission({
    mode: "clearance",
    merchantId: "m-1",
    state: baseState,
    priceCents: null,
    fieldError: "请填写有效价格",
  });
  assert.equal(badField.ok, false);
  assert.equal(badField.kind, "field");

  // 缺少可经营商家
  const noMerchant = validateProductEditorLiveSubmission({
    mode: "clearance",
    merchantId: "",
    state: baseState,
    priceCents: 120000,
    fieldError: "",
  });
  assert.equal(noMerchant.ok, false);
  assert.equal(noMerchant.kind, "live");
  assert.equal(noMerchant.error, "当前账号没有可经营的商家");

  // 缺少主图
  const noImage = validateProductEditorLiveSubmission({
    mode: "clearance",
    merchantId: "m-1",
    state: { ...baseState, imageFile: null },
    priceCents: 120000,
    fieldError: "",
  });
  assert.equal(noImage.ok, false);
  assert.equal(noImage.error, "请上传至少一张商品图片");

  // 清仓模式必须同时填写资产编号与瑕疵说明
  const noAssetRef = validateProductEditorLiveSubmission({
    mode: "clearance",
    merchantId: "m-1",
    state: { ...baseState, assetRef: "   " },
    priceCents: 120000,
    fieldError: "",
  });
  assert.equal(noAssetRef.ok, false);
  assert.equal(noAssetRef.error, "清仓商品需要填写资产编号和瑕疵说明");

  const noDefects = validateProductEditorLiveSubmission({
    mode: "clearance",
    merchantId: "m-1",
    state: { ...baseState, defects: "  " },
    priceCents: 120000,
    fieldError: "",
  });
  assert.equal(noDefects.ok, false);
  assert.equal(noDefects.error, "清仓商品需要填写资产编号和瑕疵说明");

  // 清仓完整通过
  const okClearance = validateProductEditorLiveSubmission({
    mode: "clearance",
    merchantId: "m-1",
    state: baseState,
    priceCents: 120000,
    fieldError: "",
  });
  assert.equal(okClearance.ok, true);
  assert.equal(okClearance.merchantId, "m-1");
  assert.equal(okClearance.priceCents, 120000);

  // 批发模式不要求清仓资产编号和瑕疵说明
  const okWholesale = validateProductEditorLiveSubmission({
    mode: "wholesale",
    merchantId: "m-1",
    state: { ...baseState, assetRef: "", defects: "" },
    priceCents: 980,
    fieldError: "",
  });
  assert.equal(okWholesale.ok, true);
});

test("productEditorModel builds clearance/wholesale payloads, saved products, and integer-cents SKU prices", () => {
  const {
    buildClearanceCreatePayload,
    buildPreviewProduct,
    buildSavedProduct,
    buildWholesaleCreatePayload,
    createInitialProductEditorState,
    formatWholesaleSkuDefaultPrice,
  } = productEditorModel;

  const clearanceState = {
    ...createInitialProductEditorState("clearance"),
    title: "商用四门冷柜",
    category: "商用设备",
    price: "1880.50",
    stock: "5",
    saleMode: "TAKE_ALL",
    condition: "二手设备",
    assetRef: "  EQ-99 ",
    defects: "右侧轻微磕碰",
  };
  const nowMs = Date.UTC(2026, 11, 7, 0, 0, 0);
  const clearancePayload = buildClearanceCreatePayload({
    merchantId: "mer_1",
    state: clearanceState,
    priceCents: 188050,
    evidenceId: "ev_1",
    nowMs,
  });
  assert.equal(clearancePayload.assets[0].assetRef, "EQ-99");
  assert.equal(clearancePayload.assets[0].quantity, 1);
  assert.equal(clearancePayload.disclosure.condition, "USED_EQUIPMENT");
  assert.deepEqual(clearancePayload.disclosure.images, ["ev_1"]);
  assert.equal(
    clearancePayload.expiresAt,
    new Date(nowMs + 30 * 86400000).toISOString(),
  );

  const piecePayload = buildClearanceCreatePayload({
    merchantId: "mer_1",
    state: { ...clearanceState, saleMode: "PIECE" },
    priceCents: 188050,
    evidenceId: "ev_1",
    nowMs,
  });
  assert.equal(piecePayload.assets[0].quantity, 5);

  const wholesaleState = {
    ...createInitialProductEditorState("wholesale"),
    title: "家用收纳箱",
    price: "0.30",
    stock: "500",
    minOrderQty: "150",
    stepQty: "10",
  };
  const wholesalePayload = buildWholesaleCreatePayload({
    merchantId: "mer_2",
    state: wholesaleState,
    priceCents: 30,
    evidenceId: "ev_2",
    nowMs,
  });
  assert.equal(wholesalePayload.spuId, `spu-${nowMs}`);
  assert.equal(wholesalePayload.skuCode, `sku-${nowMs}`);
  assert.deepEqual(wholesalePayload.tiers, [
    { threshold: 1, unitPriceCents: 30 },
    { threshold: 150, unitPriceCents: 1 },
  ]);

  const savedDemo = buildSavedProduct({
    id: "p-1",
    mode: "wholesale",
    merchantId: "m-001",
    merchantName: "华东商用设备仓",
    state: wholesaleState,
  });
  assert.equal("listingId" in savedDemo, false);
  assert.equal(savedDemo.minOrderQty, 150);
  assert.equal(savedDemo.purchaseStep, 10);
  assert.equal(savedDemo.skuCount, 1);

  const preview = buildPreviewProduct("clearance", {
    ...clearanceState,
    title: "",
  });
  assert.equal(preview.title, "商品名称");
  assert.equal(preview.cover, "新");
  assert.equal(preview.accent, "steel");

  assert.equal(formatWholesaleSkuDefaultPrice("9.80", 980, 0), "9.80");
  assert.equal(formatWholesaleSkuDefaultPrice("9.80", 980, 1), "10.80");
  assert.equal(formatWholesaleSkuDefaultPrice("9.80", 980, 2), "11.80");
  assert.equal(formatWholesaleSkuDefaultPrice("", null, 1), "1.00");
});

test("categoryDictionaryModel manages dirty detection, scene toggle, root filtering, and reducer transitions", () => {
  const {
    categoryDictionaryReducer,
    cloneDemoInitialCategories,
    createInitialCategoryDictionaryState,
    isCategoryDictionaryDirty,
    selectRootCategories,
    toggleCategoryScene,
    upsertDemoCategory,
  } = categoryDictionaryModel;

  const init = createInitialCategoryDictionaryState();
  assert.equal(isCategoryDictionaryDirty(init), false);
  assert.deepEqual(init.scenes, ["CLEARANCE", "WHOLESALE"]);
  assert.equal(init.sortOrder, "20");
  assert.equal(init.enabled, true);

  // 脏表单判定：仅空白不脏，填写编码或名称即脏
  assert.equal(isCategoryDictionaryDirty({ code: "  ", name: " " }), false);
  assert.equal(isCategoryDictionaryDirty({ code: "HARDWARE", name: "" }), true);
  assert.equal(isCategoryDictionaryDirty({ code: "", name: "五金工具" }), true);

  // 适用板块切换与不可变性
  const originalScenes = ["CLEARANCE", "WHOLESALE"];
  const afterRemove = toggleCategoryScene(originalScenes, "CLEARANCE");
  assert.deepEqual(afterRemove, ["WHOLESALE"]);
  assert.deepEqual(originalScenes, ["CLEARANCE", "WHOLESALE"]);
  const afterAdd = toggleCategoryScene(afterRemove, "CLEARANCE");
  assert.deepEqual(afterAdd, ["WHOLESALE", "CLEARANCE"]);

  // 上级顶级类目筛选：排除子类目与当前编辑自身（不区分大小写）
  const demoItems = cloneDemoInitialCategories();
  assert.equal(demoItems.length, 3);
  const withChild = [
    ...demoItems,
    {
      code: "COLD_STORAGE",
      name: "冷链设备",
      parentCode: "EQUIPMENT",
      scenes: ["CLEARANCE"],
      sortOrder: 21,
      enabled: true,
    },
  ];
  const roots = selectRootCategories(withChild, " equipment ");
  assert.deepEqual(
    roots.map((item) => item.code),
    ["GENERAL", "PACKAGING"],
  );

  // Demo 保存覆盖与追加
  const upserted = upsertDemoCategory(demoItems, {
    code: "EQUIPMENT",
    name: "商用设备（新）",
    parentCode: "",
    scenes: ["CLEARANCE", "WHOLESALE"],
    sortOrder: 12,
    enabled: false,
  });
  assert.equal(upserted.length, 3);
  assert.equal(upserted.find((c) => c.code === "EQUIPMENT").name, "商用设备（新）");

  // Reducer 全流程：预设填入 -> 场景切换 -> Demo 保存 -> 选中编辑 -> 清空重填
  let state = categoryDictionaryReducer(init, {
    type: "LOAD_SUCCESS",
    items: demoItems,
  });
  state = categoryDictionaryReducer(state, {
    type: "APPLY_PRESET",
    preset: DEMO_CATEGORY_PRESETS[0],
  });
  assert.equal(state.code, "HARDWARE");
  assert.equal(state.name, "五金工具");
  assert.equal(isCategoryDictionaryDirty(state), true);

  state = categoryDictionaryReducer(state, {
    type: "TOGGLE_SCENE",
    scene: "WHOLESALE",
  });
  assert.deepEqual(state.scenes, ["CLEARANCE"]);

  state = categoryDictionaryReducer(state, {
    type: "SAVE_DEMO_SUCCESS",
    payload: {
      code: "HARDWARE",
      name: "五金工具",
      parentCode: "",
      scenes: ["CLEARANCE"],
      sortOrder: 15,
      enabled: true,
    },
  });
  assert.equal(state.items.length, 4);
  assert.equal(state.code, "");
  assert.equal(state.name, "");
  assert.equal(isCategoryDictionaryDirty(state), false);

  state = categoryDictionaryReducer(state, {
    type: "SELECT_FOR_EDIT",
    item: {
      code: "LEGACY",
      name: "停用类目",
      parentCode: "GENERAL",
      scenes: [],
      sortOrder: 88,
      enabled: false,
    },
  });
  assert.deepEqual(state.scenes, ["CLEARANCE", "WHOLESALE"]);
  assert.equal(state.enabled, false);
  assert.equal(state.sortOrder, "88");

  state = categoryDictionaryReducer(state, { type: "RESET_DRAFT" });
  assert.equal(state.code, "");
  assert.equal(state.name, "");
  assert.equal(state.parentCode, "");
  assert.equal(state.sortOrder, "20");
  assert.equal(state.enabled, true);
  assert.deepEqual(state.scenes, ["CLEARANCE", "WHOLESALE"]);
});

import "./fe-clearance-drawers.test.mjs";
