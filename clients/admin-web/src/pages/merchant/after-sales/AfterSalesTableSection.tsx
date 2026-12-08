import { CopyId, EmptyState, QueryErrorBanner } from "../../../components/ui";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import { formatMoneyFromCents } from "../../../domain/money";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type { MerchantAfterSalesDetail } from "../api/merchantAfterSalesApi";
import { SupplierTableSkeleton } from "../shared";
import {
  getAfterSalesRowActionMeta,
  resolveAfterSalesStateMeta,
} from "./afterSalesModel";

export interface AfterSalesTableSectionProps {
  casesCount: number;
  filtered: ReadonlyArray<MerchantAfterSalesDetail>;
  selectedId: string | null;
  loading: boolean;
  loadingMore: boolean;
  loadError: QueryErrorInfo | null;
  nextCursor: string | null;
  onSelectCase: (id: string) => void;
  onReload: () => void;
  onLoadMore: () => void;
}

/** 商家售后工单表格、错误横幅、骨架屏、空态与分页底部条 */
export function AfterSalesTableSection({
  casesCount,
  filtered,
  selectedId,
  loading,
  loadingMore,
  loadError,
  nextCursor,
  onSelectCase,
  onReload,
  onLoadMore,
}: AfterSalesTableSectionProps) {
  return (
    <>
      {loadError && (
        <div className="supplier-card-error-pad">
          <QueryErrorBanner error={loadError} onRetry={onReload} />
        </div>
      )}
      {loading ? (
        <SupplierTableSkeleton rows={5} />
      ) : loadError ? null : (
        <>
          <div className="supplier-table aftersales-merchant-table">
            <div className="supplier-table-head">
              <span>售后单 / 关联订单</span>
              <span>售后类型</span>
              <span>涉及商品与原因</span>
              <span>申请退款金额</span>
              <span>状态</span>
              <span>申请时间</span>
              <span>操作</span>
            </div>
            {filtered.map((item) => {
              const meta = resolveAfterSalesStateMeta(item.state);
              const actionMeta = getAfterSalesRowActionMeta(item.state);
              return (
                <div
                  className={`supplier-table-row ${
                    selectedId === item.id ? "is-selected" : ""
                  }`}
                  key={item.id}
                  onClick={() => onSelectCase(item.id)}
                >
                  <span>
                    <CopyId id={item.id} />
                    <small>
                      订单 <CopyId id={item.orderId} />
                    </small>
                  </span>
                  <span>
                    <i
                      className={`supplier-source-tag ${
                        item.type === "RETURN_REFUND" ? "is-blue" : ""
                      }`}
                    >
                      {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
                    </i>
                  </span>
                  <span>
                    <b>{item.orderLinesSummary}</b>
                    <small>{item.reason}</small>
                  </span>
                  <span className="shipping-amount">
                    {formatMoneyFromCents(item.totalRefundCents)}
                  </span>
                  <span>
                    <i className={`supplier-status-pill tone-${meta.tone}`}>
                      {meta.label}
                    </i>
                  </span>
                  <span>{formatShanghaiDateTime(item.createdAt) || "—"}</span>
                  <span className="shipping-row-actions">
                    <button
                      type="button"
                      className={actionMeta.isPrimary ? "is-primary" : ""}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCase(item.id);
                      }}
                    >
                      {actionMeta.label}
                    </button>
                  </span>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <EmptyState
                title="当前没有匹配的售后工单"
                desc="买家提交退款或退货申请后会实时展示在此列表中"
              />
            )}
          </div>
          {(casesCount > 0 || nextCursor) && (
            <div className="supplier-table-footer">
              <div>
                <span>已加载 {casesCount} 条售后工单</span>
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
    </>
  );
}
