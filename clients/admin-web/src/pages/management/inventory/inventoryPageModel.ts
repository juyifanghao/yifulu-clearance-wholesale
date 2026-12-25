import { formatCategory } from "../../../utils/format";
import {
  INVENTORY_ADJUST_REASON_MAX_LENGTH,
  MAX_INVENTORY_ON_HAND,
  buildInventoryKpiSummary,
  canReduceInventoryStock,
  getInventoryAdjustDisableReason,
  isClearanceProductExpired,
  isProductLowStock,
  isProductStockSufficient,
  isQuotaOnlyRestock,
  resolveProductWarningLine,
  validateInventoryAdjustment,
  type InventoryKpiSummary,
  type InventoryModeTab,
} from "../../../domain/managementConsole";
import type { Product } from "../../../types";

export {
  INVENTORY_ADJUST_REASON_MAX_LENGTH,
  MAX_INVENTORY_ON_HAND,
  buildInventoryKpiSummary,
  canReduceInventoryStock,
  getInventoryAdjustDisableReason,
  isClearanceProductExpired,
  isProductLowStock,
  isProductStockSufficient,
  isQuotaOnlyRestock,
  resolveProductWarningLine,
  type InventoryKpiSummary,
  type InventoryModeTab,
};

/** 库存盘点与调整预设事由 */
export const STOCK_REASON_PRESETS: readonly string[] = [
  "日常入库补货",
  "线下出库核减",
  "盘点损溢校准",
  "退货验收入库",
];

export type InventoryStockFilter = "全部库存" | "库存预警" | "库存充足";
export type InventoryAdjustDirection = "add" | "sub";

export interface InventoryTabItem {
  key: InventoryModeTab;
  label: string;
  count: string;
}

export interface InventorySaleRuleDisplay {
  ruleText: string;
  warehouseText: string;
  priceNote: string;
}

export interface InventoryAdjustPreview {
  parsedQty: number;
  signedDelta: number;
  previewStock: number;
}

export type InventoryAdjustValidationResult =
  | {
      valid: true;
      parsedQty: number;
      signedDelta: number;
      reason: string;
    }
  | {
      valid: false;
      error: string;
    };

/** 默认低库存预警线（5 件） */
export function resolveInventoryWarningLine(): number {
  return 5;
}

/** 按板块、关键词与库存水位筛选库存商品 */
export function filterInventoryProducts(
  products: readonly Product[],
  {
    modeTab,
    query,
    stockFilter,
    warningLine,
  }: {
    modeTab: InventoryModeTab;
    query: string;
    stockFilter: string;
    warningLine: number;
  },
): Product[] {
  const normalizedQuery = query.trim().toLowerCase();
  return products.filter((product) => {
    if (product.status === "ARCHIVED") {
      return false;
    }
    if (modeTab !== "all" && product.mode !== modeTab) {
      return false;
    }
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.id}${formatCategory(product.category)}`
        .toLowerCase()
        .includes(normalizedQuery)
    ) {
      return false;
    }
    if (stockFilter === "库存预警" && !isProductLowStock(product, warningLine)) {
      return false;
    }
    if (stockFilter === "库存充足" && !isProductStockSufficient(product, warningLine)) {
      return false;
    }
    return true;
  });
}

/** 生成库存表格顶部的板块页签配置 */
export function buildInventoryTabItems(
  kpi: InventoryKpiSummary,
  options?: {
    wholesaleEnabled?: boolean;
    clearanceEnabled?: boolean;
  },
): InventoryTabItem[] {
  const wholesaleEnabled = options?.wholesaleEnabled ?? true;
  const clearanceEnabled = options?.clearanceEnabled ?? true;
  const items: InventoryTabItem[] = [
    {
      key: "all",
      label: "全部商品",
      count: kpi.allTabCountDisplay,
    },
  ];
  if (wholesaleEnabled) {
    items.push({
      key: "wholesale",
      label: "批发商品",
      count: kpi.isPartial
        ? `${kpi.wholesaleCount}+`
        : String(kpi.wholesaleCount),
    });
  }
  if (clearanceEnabled) {
    items.push({
      key: "clearance",
      label: "清仓批次",
      count: kpi.isPartial
        ? `${kpi.clearanceCount}+`
        : String(kpi.clearanceCount),
    });
  }
  return items;
}


/** 格式化商品的起批/清仓销售规则、仓源与参考价说明 */
export function formatInventorySaleRule(
  product: Pick<
    Product,
    "mode" | "saleMode" | "stockSource" | "minOrderQty" | "unit" | "purchaseStep"
  >,
): InventorySaleRuleDisplay {
  const isDropship = product.stockSource === "DROPSHIP";
  const ruleText =
    product.mode === "wholesale"
      ? `${product.minOrderQty ?? 1}${product.unit ?? "件"}起批 · 步进 ${product.purchaseStep ?? 1}`
      : product.saleMode === "TAKE_ALL"
        ? "整批买断"
        : "按件清仓";
  return {
    ruleText,
    warehouseText: isDropship ? "合作供应商代发" : "商家自营仓",
    priceNote: product.mode === "wholesale" ? "阶梯起步价" : "清仓价",
  };
}

/** 判断商品是否禁用“入库增加”方向（仅返仓配额商品且无可用配额时禁用） */
export function isInventoryAdjustAddDisabled(
  product: Pick<Product, "mode" | "replenishable" | "refundRestockQuota">,
): boolean {
  return isQuotaOnlyRestock(product) && (product.refundRestockQuota ?? 0) <= 0;
}

/** 判断商品是否禁用“出库核减”方向（整批买断清仓或当前可售库存已为 0 时禁用） */
export function isInventoryAdjustSubDisabled(
  product: Pick<Product, "mode" | "saleMode"> &
    Partial<Pick<Product, "stock">>,
): boolean {
  return (
    !canReduceInventoryStock(product) ||
    (typeof product.stock === "number" && product.stock <= 0)
  );
}

/** 获取弹窗默认调整方向（不可入库且可核减时默认核减，否则默认入库） */
export function defaultAdjustDirForProduct(
  product:
    | (Pick<Product, "mode" | "saleMode" | "replenishable" | "refundRestockQuota"> &
        Partial<Pick<Product, "stock">>)
    | null,
): InventoryAdjustDirection {
  if (!product) return "add";
  if (
    isInventoryAdjustAddDisabled(product) &&
    !isInventoryAdjustSubDisabled(product)
  ) {
    return "sub";
  }
  return "add";
}

/** 获取调整方向对应的默认盘点原因 */
export function defaultAdjustReasonForDir(
  dir: InventoryAdjustDirection,
): string {
  return STOCK_REASON_PRESETS[dir === "sub" ? 1 : 0];
}

/** 获取弹窗默认调整数量（清仓默认 1，批发默认 10） */
export function defaultAdjustQtyForProduct(
  product: Pick<Product, "mode">,
): string {
  return product.mode === "clearance" ? "1" : "10";
}

/** 计算库存调整方向对应的预计可售库存预览 */
export function computeInventoryAdjustPreview(
  currentStock: number,
  direction: InventoryAdjustDirection,
  rawQty: string,
): InventoryAdjustPreview {
  const parsedQty = Math.max(0, Math.floor(Number(rawQty) || 0));
  const signedDelta = direction === "add" ? parsedQty : -parsedQty;
  const previewStock = Math.max(0, currentStock + signedDelta);
  return { parsedQty, signedDelta, previewStock };
}

/** 校验库存调整提交输入与业务约束（委托领域纯函数，Issue 330 / #684 / #689） */
export function validateInventoryAdjustInput(
  target: Pick<
    Product,
    "mode" | "saleMode" | "stock" | "replenishable" | "refundRestockQuota"
  > &
    Partial<Pick<Product, "onHand" | "reserved">>,
  direction: InventoryAdjustDirection,
  rawQty: string,
  reason: string,
): InventoryAdjustValidationResult {
  const { parsedQty, signedDelta } = computeInventoryAdjustPreview(
    target.stock,
    direction,
    rawQty,
  );
  const validationError = validateInventoryAdjustment({
    product: target,
    direction,
    quantity: parsedQty,
    reason,
  });
  if (validationError) {
    return { valid: false, error: validationError };
  }
  return { valid: true, parsedQty, signedDelta, reason };
}

/** 判断调库弹窗表单是否已有未保存改动 */
export function isInventoryAdjustDirty(
  target:
    | (Pick<Product, "mode" | "saleMode" | "replenishable" | "refundRestockQuota"> &
        Partial<Pick<Product, "stock">>)
    | null,
  adjustQty: string,
  adjustReason: string,
  adjustDir?: InventoryAdjustDirection,
): boolean {
  if (!target) return false;
  const defaultDir = defaultAdjustDirForProduct(target);
  const defaultReason = defaultAdjustReasonForDir(defaultDir);
  return (
    (adjustDir !== undefined && adjustDir !== defaultDir) ||
    adjustQty !== defaultAdjustQtyForProduct(target) ||
    adjustReason.trim() !== defaultReason
  );
}

/** 切换入库/出库方向时联动默认原因文案 */
export function resolveInventoryAdjustDirectionReason(
  nextDir: InventoryAdjustDirection,
  currentReason: string,
): string {
  if (nextDir === "add" && currentReason === "线下出库核减") {
    return "日常入库补货";
  }
  if (nextDir === "sub" && currentReason === "日常入库补货") {
    return "线下出库核减";
  }
  return currentReason;
}

/** 生成库存调整成功通知文案 */
export function formatInventoryAdjustSuccessMessage(
  updated: Pick<Product, "title" | "stock">,
  direction: InventoryAdjustDirection,
  parsedQty: number,
): string {
  return `「${updated.title}」库存已${direction === "add" ? `增加 ${parsedQty}` : `核减 ${parsedQty}`}，当前可售 ${updated.stock}`;
}
