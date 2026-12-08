import {
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatCategory,
} from "../../../components/ui";
import type { Product } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type { MerchantWholesaleDetail } from "../api/merchantWholesaleApi";
import { SupplierTableSkeleton, SupplierTabs } from "../shared";
import type { OfferStatusCounts, QuoteTab } from "./offerHelpers";
import { OfferTableRow } from "./OfferTableRow";

export interface OffersTableSectionProps {
  tab: QuoteTab;
  counts: OfferStatusCounts;
  loadError: QueryErrorInfo | null;
  isTableLoading: boolean;
  pageRows: ReadonlyArray<Product>;
  filteredCount: number;
  selected: ReadonlySet<string>;
  allVisibleSelected: boolean;
  pages: number;
  currentPage: number;
  nextCursor: string | null;
  loadingMore: boolean;
  batchBusy: boolean;
  resubmittingId: string | null;
  canCreate: boolean;
  canEdit: boolean;
  canAdjustStock: boolean;
  canReadInventory: boolean;
  isMerchantActive: boolean;
  categoryLabelMap: ReadonlyMap<string, string>;
  supplierNameMap: ReadonlyMap<string, string>;
  resolveDetail: (product: Product) => MerchantWholesaleDetail | undefined;
  isDropshipProduct: (product: Product) => boolean;
  hasProductInventoryAccess: (product: Product) => boolean;
  onSelectTab: (tab: QuoteTab) => void;
  onRetryLoad: () => void;
  onToggleAll: () => void;
  onToggleOne: (id: string) => void;
  onOpenEditor: (product: Product) => void;
  onOpenStockAdjust: (product: Product) => void;
  onOpenCloneVariant: (product: Product) => void;
  onSuspend: (product: Product) => void;
  onResubmit: (product: Product) => void;
  onBatchResubmit: () => void;
  onBatchSuspend: () => void;
  onLoadMore: () => void;
  onPageChange: (page: number) => void;
}

/** 批发商品列表卡片：状态页签、异常/骨架屏、数据表格、批量操作与分页器。 */
export function OffersTableSection({
  tab,
  counts,
  loadError,
  isTableLoading,
  pageRows,
  filteredCount,
  selected,
  allVisibleSelected,
  pages,
  currentPage,
  nextCursor,
  loadingMore,
  batchBusy,
  resubmittingId,
  canCreate,
  canEdit,
  canAdjustStock,
  canReadInventory,
  isMerchantActive,
  categoryLabelMap,
  supplierNameMap,
  resolveDetail,
  isDropshipProduct,
  hasProductInventoryAccess,
  onSelectTab,
  onRetryLoad,
  onToggleAll,
  onToggleOne,
  onOpenEditor,
  onOpenStockAdjust,
  onOpenCloneVariant,
  onSuspend,
  onResubmit,
  onBatchResubmit,
  onBatchSuspend,
  onLoadMore,
  onPageChange,
}: OffersTableSectionProps) {
  return (
    <section className="supplier-table-card offers-table-card">
      <SupplierTabs
        value={tab}
        onChange={onSelectTab}
        items={[
          { value: "all", label: "全部", count: counts.all },
          { value: "published", label: "在售", count: counts.published },
          { value: "suspended", label: "已下架", count: counts.suspended },
          { value: "pending", label: "待审核", count: counts.pending },
          { value: "abnormal", label: "需修改", count: counts.abnormal },
        ]}
      />
      {loadError && (
        <div className="supplier-card-error-pad">
          <QueryErrorBanner error={loadError} onRetry={onRetryLoad} />
        </div>
      )}
      {isTableLoading ? (
        <SupplierTableSkeleton rows={7} />
      ) : loadError ? null : (
        <>
          <div className="supplier-table offers-table">
            <div className="supplier-table-head">
              <label className="supplier-checkbox">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={onToggleAll}
                  aria-label="全选当前页"
                />
                <i />
              </label>
              <span>商品信息与货源</span>
              <span>货号 / 规格</span>
              <span>阶梯批发价</span>
              <span>起批规则</span>
              <span>可售库存</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {pageRows.map((product) => {
              const detail = resolveDetail(product);
              const supplierName = detail?.supplierId
                ? (supplierNameMap.get(detail.supplierId) ?? "合作厂家")
                : "合作厂家";
              const categoryLabel =
                categoryLabelMap.get(product.category) ??
                formatCategory(product.category);
              return (
                <OfferTableRow
                  key={product.id}
                  product={product}
                  detail={detail}
                  dropship={isDropshipProduct(product)}
                  showStock={hasProductInventoryAccess(product)}
                  canReadInventory={canReadInventory}
                  supplierName={supplierName}
                  categoryLabel={categoryLabel}
                  selected={selected.has(product.id)}
                  canCreate={canCreate}
                  canEdit={canEdit}
                  canAdjustStock={canAdjustStock}
                  isMerchantActive={isMerchantActive}
                  resubmitting={resubmittingId === product.id}
                  onToggleSelect={onToggleOne}
                  onOpenEditor={onOpenEditor}
                  onOpenStockAdjust={onOpenStockAdjust}
                  onOpenCloneVariant={onOpenCloneVariant}
                  onSuspend={onSuspend}
                  onResubmit={onResubmit}
                />
              );
            })}
            {pageRows.length === 0 && (
              <EmptyState
                title="没有匹配的批发商品"
                desc="可点击右上角「发布批发商品」创建单规格或同款多规格商品，或切换筛选条件"
              />
            )}
          </div>
          <div className="supplier-table-footer">
            <div>
              <label className="supplier-checkbox compact">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={onToggleAll}
                  aria-label="底部全选"
                />
                <i />
              </label>
              <span>已选 {selected.size} 项</span>
              <button
                type="button"
                className={selected.size ? "is-primary" : ""}
                disabled={!selected.size || !canEdit || batchBusy}
                onClick={onBatchResubmit}
              >
                批量重新提审
              </button>
              <button
                type="button"
                disabled={!selected.size || !canEdit || batchBusy}
                onClick={onBatchSuspend}
              >
                批量下架
              </button>
            </div>
            <div className="supplier-pagination">
              <span>共 {filteredCount} 条</span>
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
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => onPageChange(currentPage - 1)}
                aria-label="上一页"
              >
                <Icon name="back" size={14} />
              </button>
              {Array.from({ length: pages }, (_, index) => index + 1)
                .slice(0, 5)
                .map((number) => (
                  <button
                    type="button"
                    key={number}
                    className={number === currentPage ? "is-active" : ""}
                    onClick={() => onPageChange(number)}
                  >
                    {number}
                  </button>
                ))}
              <button
                type="button"
                disabled={currentPage >= pages}
                onClick={() => onPageChange(currentPage + 1)}
                aria-label="下一页"
              >
                <Icon name="chevron" size={14} />
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
