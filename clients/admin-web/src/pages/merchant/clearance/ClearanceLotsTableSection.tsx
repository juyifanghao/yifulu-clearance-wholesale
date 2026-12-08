import { EmptyState, QueryErrorBanner } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type { ClearanceLotRecord } from "../api/merchantClearanceApi";
import { SupplierTableSkeleton, SupplierTabs } from "../shared";
import type { LotTab } from "./clearanceHelpers";
import type { ClearanceLotCounts } from "./clearanceLotsModel";
import { ClearanceLotTableRow } from "./ClearanceLotTableRow";

export interface ClearanceLotsTableSectionProps {
  tab: LotTab;
  counts: ClearanceLotCounts;
  lotsCount: number;
  filtered: readonly ClearanceLotRecord[];
  lotNowMs: number;
  loading: boolean;
  loadingMore: boolean;
  loadError: QueryErrorInfo | null;
  nextCursor: string | null;
  canReadInventory: boolean;
  canEdit: boolean;
  busyLotId: string | null;
  categoryNameMap: ReadonlyMap<string, string>;
  supplierNameMap: ReadonlyMap<string, string>;
  onTabChange: (tab: LotTab) => void;
  onReload: () => void;
  onLoadMore: () => void;
  onEditLot: (lot: ClearanceLotRecord) => void;
  onSuspendLot: (lot: ClearanceLotRecord) => void;
  onResubmitLot: (lot: ClearanceLotRecord) => void;
}

/** 清仓批次列表卡片区：承载状态页签、错误重试、骨架屏、数据表格与游标加载更多页脚。 */
export function ClearanceLotsTableSection({
  tab,
  counts,
  lotsCount,
  filtered,
  lotNowMs,
  loading,
  loadingMore,
  loadError,
  nextCursor,
  canReadInventory,
  canEdit,
  busyLotId,
  categoryNameMap,
  supplierNameMap,
  onTabChange,
  onReload,
  onLoadMore,
  onEditLot,
  onSuspendLot,
  onResubmitLot,
}: ClearanceLotsTableSectionProps) {
  return (
    <section className="supplier-table-card">
      <SupplierTabs
        value={tab}
        onChange={onTabChange}
        items={[
          { value: "all", label: "全部", count: counts.all },
          { value: "published", label: "在售", count: counts.published },
          { value: "expired", label: "已过期", count: counts.expired },
          { value: "pending", label: "待审核", count: counts.pending },
          { value: "suspended", label: "已下架", count: counts.suspended },
          { value: "rejected", label: "已驳回", count: counts.rejected },
        ]}
      />
      {loadError && (
        <div className="supplier-card-error-pad">
          <QueryErrorBanner error={loadError} onRetry={onReload} />
        </div>
      )}
      {loading ? (
        <SupplierTableSkeleton rows={6} />
      ) : loadError ? null : (
        <>
          <div className="supplier-table clearance-lots-table">
            <div className="supplier-table-head">
              <span>清仓商品与明细</span>
              <span>售卖方式</span>
              <span>价格</span>
              <span>可售 / 锁定待发</span>
              <span>成色与截止日</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {filtered.map((lot) => (
              <ClearanceLotTableRow
                key={lot.lotId}
                lot={lot}
                lotNowMs={lotNowMs}
                canReadInventory={canReadInventory}
                canEdit={canEdit}
                busy={busyLotId === lot.lotId}
                categoryNameMap={categoryNameMap}
                supplierNameMap={supplierNameMap}
                onEdit={onEditLot}
                onSuspend={onSuspendLot}
                onResubmit={onResubmitLot}
              />
            ))}
            {filtered.length === 0 && (
              <EmptyState
                title="暂无清仓批次记录"
                desc="点击右上角「发布清仓批次」可创建按件销售或整批打包清仓批次"
              />
            )}
          </div>
          {(lotsCount > 0 || nextCursor) && (
            <div className="supplier-table-footer">
              <div>
                <span>已加载 {lotsCount} 个清仓批次</span>
              </div>
              <div className="supplier-pagination">
                <span>当前筛选 {filtered.length} 条</span>
                {nextCursor && (
                  <button
                    type="button"
                    className="supplier-outline-button"
                    disabled={loadingMore}
                    onClick={onLoadMore}
                  >
                    {loadingMore ? "加载中…" : "加载更多"}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
