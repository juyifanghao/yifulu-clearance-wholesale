import type { ClearanceLotEffectiveState } from "../../../domain/clearanceValidity";
import type { MerchantClearanceLotRecord as ClearanceLotRecord } from "../../../queries/merchantQueries";
import { effectiveLotState, type LotTab } from "./clearanceHelpers";

export type ClearanceSaleModeFilter = "ALL" | "PIECE" | "TAKE_ALL";

export interface ClearanceLotsFilterState {
  tab: LotTab;
  query: string;
  saleModeFilter: ClearanceSaleModeFilter;
}

export const INITIAL_CLEARANCE_LOTS_FILTERS: ClearanceLotsFilterState = {
  tab: "all",
  query: "",
  saleModeFilter: "ALL",
};

export type ClearanceDrawerState =
  | { kind: "closed" }
  | { kind: "create" }
  | { kind: "revise"; lot: ClearanceLotRecord };

export const CLOSED_CLEARANCE_DRAWER: ClearanceDrawerState = {
  kind: "closed",
};

export interface ClearanceLotCounts {
  all: number;
  published: number;
  expired: number;
  pending: number;
  suspended: number;
  rejected: number;
}

export interface ClearanceLotInventorySummary {
  anyInventoryKnown: boolean;
  totalAvailableUnits: number;
}

export type ClearanceLotStateResolver = (
  lot: Pick<
    ClearanceLotRecord,
    "listingState" | "effectiveState" | "expired" | "expiresAt"
  >,
  nowMs?: number,
) => ClearanceLotEffectiveState;

export interface FilterClearanceLotsOptions {
  nowMs: number;
  categoryNameMap: ReadonlyMap<string, string>;
  supplierNameMap: ReadonlyMap<string, string>;
  resolveState?: ClearanceLotStateResolver;
}

/** 统计清仓批次各有效状态数量（含时间推进后的自动过期状态）。 */
export function computeClearanceLotCounts(
  lots: readonly ClearanceLotRecord[],
  nowMs: number,
  resolveState: ClearanceLotStateResolver = effectiveLotState,
): ClearanceLotCounts {
  let published = 0;
  let expired = 0;
  let pending = 0;
  let suspended = 0;
  let rejected = 0;

  for (const lot of lots) {
    const state = resolveState(lot, nowMs);
    if (state === "PUBLISHED") published += 1;
    else if (state === "EXPIRED") expired += 1;
    else if (state === "PENDING_REVIEW") pending += 1;
    else if (state === "SUSPENDED") suspended += 1;
    else if (state === "REJECTED") rejected += 1;
  }

  return {
    all: lots.length,
    published,
    expired,
    pending,
    suspended,
    rejected,
  };
}

/** 汇总当前清仓批次列表的可售库存与权限可见状态。 */
export function computeClearanceInventorySummary(
  lots: readonly ClearanceLotRecord[],
  canReadInventory: boolean,
): ClearanceLotInventorySummary {
  const anyInventoryKnown =
    canReadInventory && (lots.length === 0 || lots.some((l) => l.hasInventory));
  const totalAvailableUnits = lots.reduce(
    (sum, item) =>
      item.hasInventory ? sum + Math.max(0, item.onHand - item.reserved) : sum,
    0,
  );
  return { anyInventoryKnown, totalAvailableUnits };
}

/** 点击“已过期 / 下架 / 驳回”KPI 卡片时决定优先跳转的页签。 */
export function resolveAbnormalClearanceTab(
  counts: ClearanceLotCounts,
): LotTab {
  if (counts.expired > 0) return "expired";
  if (counts.rejected > 0) return "rejected";
  return "suspended";
}

/** 按页签、售卖模式与关键词对清仓批次列表进行纯函数筛选。 */
export function filterClearanceLots(
  lots: readonly ClearanceLotRecord[],
  filters: ClearanceLotsFilterState,
  {
    nowMs,
    categoryNameMap,
    supplierNameMap,
    resolveState = effectiveLotState,
  }: FilterClearanceLotsOptions,
): ClearanceLotRecord[] {
  const normalizedQuery = filters.query.trim().toLowerCase();

  return lots.filter((lot) => {
    const eff = resolveState(lot, nowMs);
    if (filters.tab === "published" && eff !== "PUBLISHED") return false;
    if (filters.tab === "expired" && eff !== "EXPIRED") return false;
    if (filters.tab === "pending" && eff !== "PENDING_REVIEW") return false;
    if (filters.tab === "suspended" && eff !== "SUSPENDED") return false;
    if (filters.tab === "rejected" && eff !== "REJECTED") return false;
    if (
      filters.saleModeFilter !== "ALL" &&
      lot.saleMode !== filters.saleModeFilter
    ) {
      return false;
    }
    if (filters.query) {
      const supName = lot.supplierId
        ? (supplierNameMap.get(lot.supplierId) ?? "")
        : "";
      const hay = `${lot.title}${lot.lotId}${lot.category}${
        categoryNameMap.get(lot.category) ?? ""
      }${supName}${lot.assets.map((a) => a.name).join("")}`;
      if (!hay.toLowerCase().includes(normalizedQuery)) return false;
    }
    return true;
  });
}

/** 按 lotId 去重追加游标分页返回的清仓批次。 */
export function appendUniqueClearanceLots(
  prev: readonly ClearanceLotRecord[],
  incoming: readonly ClearanceLotRecord[],
): ClearanceLotRecord[] {
  const seen = new Set(prev.map((item) => item.lotId));
  return [...prev, ...incoming.filter((item) => !seen.has(item.lotId))];
}

/** 生成清仓批次下架后的本地乐观快照。 */
export function applyClearanceLotSuspendPatch(
  lot: ClearanceLotRecord,
  reason = "商家下架调整清仓信息",
): ClearanceLotRecord {
  return {
    ...lot,
    listingState: "SUSPENDED",
    effectiveState: "SUSPENDED",
    listingVersion: lot.listingVersion + 1,
    reviewReason: reason,
  };
}

/** 生成清仓批次重新提审后的本地乐观快照。 */
export function applyClearanceLotResubmitPatch(
  lot: ClearanceLotRecord,
): ClearanceLotRecord {
  return {
    ...lot,
    listingState: "PENDING_REVIEW",
    effectiveState: "PENDING_REVIEW",
    listingVersion: lot.listingVersion + 1,
    reviewReason: "",
  };
}
