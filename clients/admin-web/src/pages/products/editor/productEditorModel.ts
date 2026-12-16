import type { CommandPayloads } from "../../../generated/contracts";
import { centsToYuanInput } from "../../../domain/money";
import type { Product, ProductMode } from "../../../types";
import { resolveEditorConditionCode } from "../productHelpers";

export type ProductEditorStep = 1 | 2 | 3;
export type ProductEditorSaleMode = "PIECE" | "TAKE_ALL";

export type ProductEditorTextField =
  | "title"
  | "category"
  | "price"
  | "stock"
  | "minOrderQty"
  | "stepQty"
  | "condition"
  | "assetRef"
  | "defects";

/** 商品编辑器分步表单完整状态 */
export interface ProductEditorState {
  step: ProductEditorStep;
  title: string;
  category: string;
  price: string;
  stock: string;
  saleMode: ProductEditorSaleMode;
  minOrderQty: string;
  stepQty: string;
  condition: string;
  assetRef: string;
  defects: string;
  imageFile: File | null;
  busy: boolean;
  liveError: string;
  saved: boolean;
}

export type ProductEditorAction =
  | { type: "SET_STEP"; step: ProductEditorStep }
  | { type: "NEXT_STEP" }
  | { type: "PREV_STEP" }
  | { type: "SET_FIELD"; field: ProductEditorTextField; value: string }
  | { type: "SET_SALE_MODE"; saleMode: ProductEditorSaleMode }
  | { type: "SET_IMAGE_FILE"; file: File | null }
  | { type: "SET_LIVE_ERROR"; error: string }
  | { type: "CLEAR_SAVED" }
  | { type: "SUBMIT_START" }
  | { type: "SUBMIT_SUCCESS" }
  | { type: "SUBMIT_ERROR"; error: string }
  | { type: "RESET"; mode: ProductMode };

export type LiveSubmissionCheckResult =
  | { ok: true; merchantId: string; imageFile: File; priceCents: number }
  | { ok: false; kind: "field" | "live"; error: string };

export const PRODUCT_EDITOR_CATEGORIES = [
  "商用设备",
  "商用家具",
  "家居百货",
  "餐饮耗材",
  "展示陈列",
] as const;

export const CLEARANCE_CONDITION_OPTIONS = [
  "全新库存",
  "尾货积压",
  "闲置资产",
  "二手设备",
] as const;

export const DEMO_WHOLESALE_SKU_TEMPLATES = [
  "透明款 / 60L",
  "白色款 / 60L",
  "透明款 / 100L",
] as const;

/** 按交易板块构建商品编辑器初始状态 */
export function createInitialProductEditorState(
  mode: ProductMode,
): ProductEditorState {
  return {
    step: 1,
    title: "",
    category: mode === "clearance" ? "商用设备" : "家居百货",
    price: mode === "clearance" ? "" : "9.80",
    stock: mode === "clearance" ? "1" : "1000",
    saleMode: "PIECE",
    minOrderQty: "20",
    stepQty: "10",
    condition: "全新库存",
    assetRef: "",
    defects: "",
    imageFile: null,
    busy: false,
    liveError: "",
    saved: false,
  };
}

/** 商品编辑器表单状态机，收敛原有 15 个分散 useState */
export function productEditorReducer(
  state: ProductEditorState,
  action: ProductEditorAction,
): ProductEditorState {
  switch (action.type) {
    case "SET_STEP":
      return { ...state, step: action.step };
    case "NEXT_STEP": {
      const next = Math.min(3, state.step + 1) as ProductEditorStep;
      return next === state.step ? state : { ...state, step: next };
    }
    case "PREV_STEP": {
      const prev = Math.max(1, state.step - 1) as ProductEditorStep;
      return prev === state.step ? state : { ...state, step: prev };
    }
    case "SET_FIELD":
      return { ...state, [action.field]: action.value };
    case "SET_SALE_MODE":
      return { ...state, saleMode: action.saleMode };
    case "SET_IMAGE_FILE":
      return { ...state, imageFile: action.file };
    case "SET_LIVE_ERROR":
      return { ...state, liveError: action.error };
    case "CLEAR_SAVED":
      return state.saved ? { ...state, saved: false } : state;
    case "SUBMIT_START":
      return { ...state, liveError: "", busy: true };
    case "SUBMIT_SUCCESS":
      return { ...state, busy: false, saved: true, liveError: "" };
    case "SUBMIT_ERROR":
      return { ...state, busy: false, liveError: action.error };
    case "RESET":
      return createInitialProductEditorState(action.mode);
  }
}

/** 判定编辑器是否存在尚未保存的脏输入（用于防误关提示） */
export function isProductEditorDirty(
  state: Pick<ProductEditorState, "title" | "assetRef" | "defects" | "imageFile">,
): boolean {
  return Boolean(
    state.title.trim() || state.assetRef.trim() || state.defects.trim() || state.imageFile,
  );
}

/** 校验 Live 模式下的提审前置条件（按原有优先级：基础字段 -> 商家 -> 图片 -> 清仓披露） */
export function validateProductEditorLiveSubmission(params: {
  mode: ProductMode;
  merchantId?: string;
  state: Pick<ProductEditorState, "assetRef" | "defects" | "imageFile">;
  priceCents: number | null;
  fieldError: string;
}): LiveSubmissionCheckResult {
  if (params.fieldError || params.priceCents === null) {
    return { ok: false, kind: "field", error: params.fieldError || "请填写有效价格" };
  }
  if (!params.merchantId) {
    return { ok: false, kind: "live", error: "当前账号没有可经营的商家" };
  }
  if (!params.state.imageFile) {
    return { ok: false, kind: "live", error: "请上传至少一张商品图片" };
  }
  if (
    params.mode === "clearance" &&
    (!params.state.assetRef.trim() || !params.state.defects.trim())
  ) {
    return { ok: false, kind: "live", error: "清仓商品需要填写资产编号和瑕疵说明" };
  }
  return {
    ok: true,
    merchantId: params.merchantId,
    imageFile: params.state.imageFile,
    priceCents: params.priceCents,
  };
}

/** 构造清仓商品创建命令载荷 */
export function buildClearanceCreatePayload(params: {
  merchantId: string;
  state: Pick<
    ProductEditorState,
    "title" | "category" | "saleMode" | "stock" | "condition" | "assetRef" | "defects"
  >;
  priceCents: number;
  evidenceId: string;
  nowMs?: number;
}): CommandPayloads["clearance.create"] {
  const { merchantId, state, priceCents, evidenceId } = params;
  const nowMs = params.nowMs ?? Date.now();
  return {
    merchantId,
    title: state.title,
    category: state.category,
    saleMode: state.saleMode,
    assets: [
      {
        assetRef: state.assetRef.trim(),
        name: state.title,
        quantity: state.saleMode === "TAKE_ALL" ? 1 : Number(state.stock),
        unit: "件",
      },
    ],
    priceCents,
    negotiable: true,
    disclosure: {
      condition: resolveEditorConditionCode(state.condition),
      defects: state.defects,
      manufactureYear: null,
      publicLocation: "待补充公开地区",
      images: [evidenceId],
      handoverTerms: "物流或自提，具体以商家确认",
      afterSalesTerms: "按平台售后规则处理",
      policyVersion: "v2.1",
    },
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryFeeCents: 0,
    expiresAt: new Date(nowMs + 30 * 86400000).toISOString(),
  };
}

/** 构造批发商品创建命令载荷 */
export function buildWholesaleCreatePayload(params: {
  merchantId: string;
  state: Pick<ProductEditorState, "title" | "category" | "minOrderQty" | "stepQty" | "stock">;
  priceCents: number;
  evidenceId: string;
  nowMs?: number;
}): CommandPayloads["wholesale.create"] {
  const { merchantId, state, priceCents, evidenceId } = params;
  const nowMs = params.nowMs ?? Date.now();
  return {
    merchantId,
    spuId: `spu-${nowMs}`,
    skuCode: `sku-${nowMs}`,
    title: state.title,
    category: state.category,
    unit: "件",
    minOrderQty: Number(state.minOrderQty),
    purchaseStep: Number(state.stepQty),
    tiers: [
      { threshold: 1, unitPriceCents: priceCents },
      {
        threshold: Math.max(100, Number(state.minOrderQty)),
        unitPriceCents: Math.max(1, priceCents - 50),
      },
    ],
    mixedGroupId: "",
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryFeeCents: 0,
    description: "请补充商品详情",
    images: [evidenceId],
    stock: Number(state.stock),
  };
}

/** 构造提交后回传列表的商品实体 */
export function buildSavedProduct(params: {
  id: string;
  listingId?: string;
  mode: ProductMode;
  merchantId: string;
  merchantName: string;
  state: Pick<
    ProductEditorState,
    "title" | "category" | "price" | "stock" | "saleMode" | "condition" | "minOrderQty" | "stepQty"
  >;
}): Product {
  const { id, listingId, mode, merchantId, merchantName, state } = params;
  return {
    id,
    ...(listingId ? { listingId } : {}),
    title: state.title,
    mode,
    status: "PENDING_REVIEW",
    merchantId,
    merchantName,
    category: state.category,
    price: Number(state.price),
    stock: Number(state.stock),
    sold: 0,
    updatedAt: "刚刚",
    cover: mode === "clearance" ? "新" : "批",
    accent: mode === "clearance" ? "steel" : "mint",
    saleMode: mode === "clearance" ? state.saleMode : undefined,
    condition: mode === "clearance" ? state.condition : undefined,
    minOrderQty: mode === "wholesale" ? Number(state.minOrderQty) : undefined,
    purchaseStep: mode === "wholesale" ? Number(state.stepQty) : undefined,
    skuCount: mode === "wholesale" ? 1 : undefined,
  };
}

/** 构造预览步骤展示用的虚拟商品对象 */
export function buildPreviewProduct(
  mode: ProductMode,
  state: Pick<ProductEditorState, "title" | "category" | "price" | "stock">,
  merchantId = "",
): Product {
  return {
    id: "preview",
    title: state.title || "商品名称",
    mode,
    status: "PENDING_REVIEW",
    merchantId,
    merchantName: "当前店铺",
    category: state.category,
    price: Number(state.price) || 0,
    stock: Number(state.stock) || 0,
    sold: 0,
    updatedAt: "刚刚",
    cover: mode === "clearance" ? "新" : "批",
    accent: mode === "clearance" ? "steel" : "mint",
  };
}

/** 使用统一整数分工具格式化批发示例 SKU 行的默认展示价，消除裸浮点 toFixed(2) */
export function formatWholesaleSkuDefaultPrice(
  price: string,
  priceCents: number | null,
  index: number,
): string {
  if (index === 0) return price;
  return centsToYuanInput((priceCents ?? 0) + index * 100);
}
