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

import "./fe-clearance-drawers.test.mjs";
