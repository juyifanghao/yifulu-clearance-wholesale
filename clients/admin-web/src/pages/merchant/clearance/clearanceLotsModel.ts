import type { ClearanceLotEffectiveState } from "../../../domain/clearanceValidity";
import type { MerchantClearanceLotRecord as ClearanceLotRecord } from "../../../queries/merchantQueries";
import {
  effectiveLotState,
  isClearanceLotSoldTakeAll,
  isLotExpired,
  type LotTab,
} from "./clearanceHelpers";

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

/** 仅汇总有效在售（effectiveState === "PUBLISHED"）清仓批次的可售库存与权限可见状态。 */
export function computeClearanceInventorySummary(
  lots: readonly ClearanceLotRecord[],
  canReadInventory: boolean,
  nowMs: number = Date.now(),
  resolveState: ClearanceLotStateResolver = effectiveLotState,
): ClearanceLotInventorySummary {
  const publishedLots = lots.filter(
    (lot) => resolveState(lot, nowMs) === "PUBLISHED",
  );
  const anyInventoryKnown =
    canReadInventory &&
    (publishedLots.length === 0 || publishedLots.some((l) => l.hasInventory));
  const totalAvailableUnits = publishedLots.reduce(
    (sum, item) =>
      item.hasInventory ? sum + Math.max(0, item.onHand - item.reserved) : sum,
    0,
  );
  return { anyInventoryKnown, totalAvailableUnits };
}

/** 点击“已过期 / 下架 / 驳回”KPI 卡片时切至全量异常合集视图，确保角标数字与列表条数 1:1 一致。 */
export function resolveAbnormalClearanceTab(
  _counts?: ClearanceLotCounts,
): LotTab {
  return "abnormal";
}

export interface ClearanceResubmitGuard {
  visible: boolean;
  disabled: boolean;
  reason?: string;
}

/** 统一判定列表行与抽屉内「重新提审 / 直接重新提审」按钮的可见性、禁用态与原因提示。 */
export function getClearanceResubmitGuard(args: {
  lot: ClearanceLotRecord;
  canEdit: boolean;
  isMerchantActive: boolean;
  nowMs?: number;
}): ClearanceResubmitGuard {
  const { lot, canEdit, isMerchantActive, nowMs = Date.now() } = args;
  const isResubmittableState =
    lot.listingState === "SUSPENDED" || lot.listingState === "REJECTED";
  if (!isResubmittableState) {
    return { visible: false, disabled: true };
  }
  if (isClearanceLotSoldTakeAll(lot)) {
    return {
      visible: false,
      disabled: true,
      reason: "整批打包批次已售出，不可重新提审",
    };
  }
  if (!canEdit) {
    return {
      visible: true,
      disabled: true,
      reason: "当前岗位无清仓批次提审权限",
    };
  }
  if (!isMerchantActive) {
    return {
      visible: true,
      disabled: true,
      reason: "当前店铺处于暂停营业状态，暂不可重新提审",
    };
  }
  if (isLotExpired(lot, nowMs)) {
    return {
      visible: true,
      disabled: true,
      reason: "批次已过截止有效期，请先延长有效期后保存修订",
    };
  }
  return { visible: true, disabled: false };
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
    if (
      filters.tab === "abnormal" &&
      eff !== "EXPIRED" &&
      eff !== "SUSPENDED" &&
      eff !== "REJECTED"
    ) {
      return false;
    }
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
