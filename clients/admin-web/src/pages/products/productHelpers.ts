import type { MarketScene, Product, ProductMode } from "../../types";

export interface CategoryPreset {
  readonly code: string;
  readonly name: string;
  readonly scenes: readonly MarketScene[];
  readonly sortOrder: number;
}

export interface CategoryDraftInput {
  code: string;
  name: string;
  parentCode: string;
  scenes: readonly MarketScene[];
  sortOrder: string;
  enabled: boolean;
}

export interface NormalizedCategoryPayload {
  code: string;
  name: string;
  parentCode: string;
  scenes: MarketScene[];
  sortOrder: number;
  enabled: boolean;
}

export type CategoryValidationResult =
  | { ok: true; payload: NormalizedCategoryPayload }
  | { ok: false; error: string };

export interface ProductStatusTab {
  key: string;
  label: string;
  count: number;
}

export const CONDITION_DISPLAY: Readonly<Record<string, string>> = Object.freeze(
  Object.assign(Object.create(null), {
    NEW_OVERSTOCK: "全新尾货",
    DISPLAY_SAMPLE: "门店撤柜样品",
    USED_EQUIPMENT: "闲置商用设备",
    MIXED_ASSETS: "撤场打包物资",
    OTHER: "其他合规物资",
  }),
);

export const formatConditionText = (code?: string | null): string =>
  code ? CONDITION_DISPLAY[code] ?? code : "—";

export const formatDeliveryMethods = (methods?: readonly string[] | null): string => {
  if (!methods || methods.length === 0) return "快递发货 / 到店自提";
  return methods
    .map((m) => (m === "PICKUP" ? "到店自提" : "快递发货"))
    .join(" · ");
};

export const REJECT_PRESETS: string[] = [
  "商品主图不清晰，请补充实拍清晰大图",
  "成色与瑕疵披露不完整，请如实补充细节说明",
  "所选商品类目与实物不符，请调整后重新提审",
  "起批门槛或阶梯单价设置存在异常，请核对后重提",
];

export const SUSPEND_PRESETS: string[] = [
  "商品价格或可售库存存在异常，临时下架核查",
  "商品图文描述与实际物资状态不符",
  "违反平台商品发布规范，执行强制下架整改",
];

export const DEMO_CATEGORY_PRESETS: readonly CategoryPreset[] = Object.freeze(
  [
    {
      code: "HARDWARE",
      name: "五金工具",
      scenes: Object.freeze<MarketScene[]>(["CLEARANCE", "WHOLESALE"]),
      sortOrder: 15,
    },
    {
      code: "APPAREL",
      name: "服装鞋帽",
      scenes: Object.freeze<MarketScene[]>(["CLEARANCE", "WHOLESALE"]),
      sortOrder: 25,
    },
    {
      code: "OFFICE",
      name: "办公文具",
      scenes: Object.freeze<MarketScene[]>(["WHOLESALE"]),
      sortOrder: 35,
    },
    {
      code: "DISPLAY",
      name: "展示陈列",
      scenes: Object.freeze<MarketScene[]>(["CLEARANCE"]),
      sortOrder: 45,
    },
  ].map((preset) => Object.freeze(preset)),
);

export const CATEGORY_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

export function validateCategoryDraft(
  input: CategoryDraftInput,
): CategoryValidationResult {
  const normalizedCode = input.code.trim().toUpperCase();
  const normalizedName = input.name.trim();
  const normalizedParent = input.parentCode.trim().toUpperCase();
  const orderNum = Number(input.sortOrder);
  if (!CATEGORY_CODE_PATTERN.test(normalizedCode)) {
    return {
      ok: false,
      error: "类目编码须以大写字母开头，仅含大写字母、数字或下划线（2-40 位）",
    };
  }
  if (!normalizedName) {
    return { ok: false, error: "请填写类目中文名称" };
  }
  if (input.scenes.length === 0) {
    return {
      ok: false,
      error: "请至少勾选一个适用交易板块（企业清仓或批发市场）",
    };
  }
  if (!Number.isInteger(orderNum) || orderNum < 0 || orderNum > 100000) {
    return { ok: false, error: "排序值须为 0 至 100000 的整数" };
  }
  return {
    ok: true,
    payload: {
      code: normalizedCode,
      name: normalizedName,
      parentCode: normalizedParent,
      scenes: [...input.scenes],
      sortOrder: orderNum,
      enabled: input.enabled,
    },
  };
}

const EDITOR_CONDITION_CODE_MAP: Readonly<Record<string, string>> = Object.freeze(
  Object.assign(Object.create(null), {
    全新库存: "NEW_OVERSTOCK",
    尾货积压: "MIXED_ASSETS",
    闲置资产: "DISPLAY_SAMPLE",
    二手设备: "USED_EQUIPMENT",
  }),
);

export function resolveEditorConditionCode(condition?: string | null): string {
  if (!condition) return "OTHER";
  return EDITOR_CONDITION_CODE_MAP[condition] ?? "OTHER";
}

export function validateProductEditorFields(
  title: string,
  priceCents: number | null,
  stock: string,
): string {
  if (!title.trim()) return "请先填写商品名称";
  if (priceCents === null || priceCents <= 0) return "请填写有效价格";
  if (!stock || Number(stock) <= 0) return "请填写库存";
  return "";
}

export function getProductPageTitle(
  isPlatform: boolean,
  mode: ProductMode | "all",
): string {
  if (isPlatform) {
    return mode === "clearance"
      ? "企业清仓审核"
      : mode === "wholesale"
        ? "批发商品审核"
        : "类目与商品";
  }
  return mode === "clearance" ? "企业清仓" : "批发商品";
}

export function buildProductStatusTabs(
  modeProducts: readonly Pick<Product, "status">[],
): ProductStatusTab[] {
  const archivedCount = modeProducts.filter(
    (p) => p.status === "ARCHIVED",
  ).length;
  const tabs: ProductStatusTab[] = [
    { key: "全部状态", label: "全部", count: modeProducts.length },
    {
      key: "待审核",
      label: "待审核",
      count: modeProducts.filter((p) => p.status === "PENDING_REVIEW").length,
    },
    {
      key: "已上架",
      label: "已上架",
      count: modeProducts.filter((p) => p.status === "PUBLISHED").length,
    },
    {
      key: "需修改",
      label: "需修改",
      count: modeProducts.filter((p) => p.status === "REJECTED").length,
    },
    {
      key: "已下架",
      label: "已下架",
      count: modeProducts.filter((p) => p.status === "SUSPENDED").length,
    },
  ];
  if (archivedCount > 0) {
    tabs.push({ key: "已归档", label: "已归档", count: archivedCount });
  }
  return tabs;
}
