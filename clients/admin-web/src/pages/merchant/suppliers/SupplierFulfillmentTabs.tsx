import { formatMoneyFromCents } from "../../../domain/money";
import { CopyId, EmptyState, formatBuyerContact } from "../../../components/ui";
import type {
  FulfillmentDispatchItem,
  SupplierReconciliationReport,
} from "../../../types";
import { dispatchQuantity } from "../api/merchantSupplierApi";
import {
  dispatchStateText,
  dispatchTone,
  parseTrackingSummaryEntries,
} from "./supplierHelpers";

export interface SupplierDispatchesTabProps {
  dispatches: FulfillmentDispatchItem[];
  totalLoadedCount: number;
  supplierNames: ReadonlyMap<string, string>;
  nextCursor: string | null;
  loadingMore: boolean;
  onLoadMore: () => Promise<void> | void;
}

export function SupplierDispatchesTab({
  dispatches,
  totalLoadedCount,
  supplierNames,
  nextCursor,
  loadingMore,
  onLoadMore,
}: SupplierDispatchesTabProps) {
  return (
    <>
      <div className="supplier-table suppliers-dispatch-table">
        <div className="supplier-table-head">
          <span>派单 / 关联订单</span>
          <span>代发供应商</span>
          <span>收件客户信息</span>
          <span>商品明细与发货进度</span>
          <span>状态</span>
        </div>
        {dispatches.map((d) => {
          const totalQty = d.lines.reduce(
            (sum, l) => sum + dispatchQuantity(d, l),
            0,
          );
          const shippedQty = d.lines.reduce(
            (sum, l) => sum + (d.shipped?.[l.lineId] ?? 0),
            0,
          );
          return (
            <div className="supplier-table-row" key={d.id}>
              <span>
                <CopyId id={d.id} />
                <small>
                  订单 <CopyId id={d.orderId} />
                </small>
              </span>
              <span>
                <b>{supplierNames.get(d.supplierId) ?? "合作供应商"}</b>
                <small>
                  <CopyId id={d.supplierId} />
                </small>
              </span>
              <span>
                <b>{formatBuyerContact(d.receiver, d.phone, "收件客户")}</b>
                <small>{d.address || "—"}</small>
              </span>
              <span>
                <b>
                  已发 {shippedQty} / 应发 {totalQty} 件 · 已付待核实{" "}
                  {Object.values(d.pendingAttributionQty ?? {}).reduce(
                    (a, b) => a + b,
                    0,
                  )}{" "}
                  件 · 安全可发{" "}
                  {Object.values(d.shippableQty ?? {}).reduce(
                    (a, b) => a + b,
                    0,
                  )}{" "}
                  件
                </b>
                <small>
                  {d.lines
                    .map((l) => `${l.title} × ${dispatchQuantity(d, l)}`)
                    .join("；")}
                </small>
              </span>
              <span>
                <i
                  className={`supplier-status-pill tone-${dispatchTone(
                    d.state,
                  )}`}
                >
                  {dispatchStateText[d.state] ?? d.state}
                </i>
              </span>
            </div>
          );
        })}
        {dispatches.length === 0 && (
          <EmptyState
            title="暂无代发派单记录"
            desc="买家购买代发商品并完成付款后，系统将自动按供应商拆分生成派单"
          />
        )}
      </div>
      {nextCursor && (
        <div className="supplier-table-footer">
          <span>已加载 {totalLoadedCount} 单派单</span>
          <button
            type="button"
            className="is-primary"
            disabled={loadingMore}
            onClick={() => void onLoadMore()}
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
    </>
  );
}

export function SupplierReconciliationTab({
  report,
}: {
  report: SupplierReconciliationReport | null;
}) {
  return (
    <div className="supplier-table suppliers-recon-table">
      <div className="supplier-table-head">
        <span>订单 / 派单</span>
        <span>供应商与代发商品</span>
        <span>下单 / 已发 / 签收</span>
        <span>已发参考成本</span>
        <span>签收参考成本</span>
        <span>物流单号与退款标注</span>
      </div>
      {(report?.rows ?? []).map((row) => {
        const trackingEntries = parseTrackingSummaryEntries(row.trackingSummary);
        return (
          <div
            className="supplier-table-row"
            key={`${row.dispatchId}-${row.lineId}`}
          >
            <span>
              <CopyId id={row.orderId} />
              <small>
                派单 <CopyId id={row.dispatchId} />
              </small>
            </span>
            <span>
              <b>{row.supplierName || "合作供应商"}</b>
              <small>
                {row.title}
                {row.supplierSkuCode ? ` (${row.supplierSkuCode})` : ""}
              </small>
            </span>
            <span>
              <b>
                {row.orderedQty} / {row.shippedQty} / {row.receivedQty} ·
                已付待核实 {row.pendingAttributionQty} · 安全可发{" "}
                {row.shippableQty}
              </b>
              <small>
                {dispatchStateText[row.dispatchState] ?? row.dispatchState}
              </small>
            </span>
            <span>
              <b>
                {row.shippedCostCents != null
                  ? formatMoneyFromCents(row.shippedCostCents)
                  : "未设底价"}
              </b>
            </span>
            <span>
              <b>
                {row.receivedCostCents != null
                  ? formatMoneyFromCents(row.receivedCostCents)
                  : "未设底价"}
              </b>
            </span>
            <span className="recon-tracking-cell">
              {trackingEntries.length > 0 ? (
                <div className="recon-tracking-list">
                  {trackingEntries.map((entry, idx) => (
                    <div
                      className="recon-tracking-entry"
                      key={`${entry.trackingNo}-${idx}`}
                    >
                      <b className="recon-tracking-no">
                        {entry.carrier && entry.trackingNo
                          ? `${entry.carrier} ${entry.trackingNo}`
                          : entry.carrier || entry.trackingNo || entry.displayText}
                      </b>
                      {entry.sourceLabel && (
                        <em className="recon-tracking-source">
                          {entry.sourceLabel}
                        </em>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <b>待回传单号</b>
              )}
              {row.refundedQty > 0 && (
                <small>本行已退 {row.refundedQty} 件</small>
              )}
            </span>
          </div>
        );
      })}
      {(report?.rows.length ?? 0) === 0 && (
        <EmptyState
          title="暂无代发结算对账明细"
          desc="产生代发订单后，可在此核对参考采购成本并一键导出 CSV 对账单"
        />
      )}
    </div>
  );
}
