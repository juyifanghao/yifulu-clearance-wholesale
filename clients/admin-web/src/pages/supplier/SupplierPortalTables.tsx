import { CopyId, EmptyState, QueryErrorBanner, formatBuyerContact } from "../../components/ui";
import type { FulfillmentDispatchItem, SupplierShipmentItem } from "../../types";
import type { QueryErrorInfo } from "../../utils/useRequestEpoch";
import { dispatchQuantity } from "../merchant/api/merchantSupplierApi";
import { SupplierTableSkeleton } from "../merchant/shared";
import { SupplierPortalFilterHeader } from "./SupplierPortalToolbar";
import {
  dispatchStateText,
  dispatchTone,
  trackingSourceText,
  type PortalViewState,
} from "./supplierPortalModel";

export function SupplierPortalContentCard({
  view,
  loading,
  loadingMore,
  loadError,
  dispatches,
  filteredDispatches,
  shipments,
  filteredShipments,
  dispatchesNextCursor,
  shipmentsNextCursor,
  onPatchView,
  onRetry,
  onCopyAddress,
  onOpenShipModal,
  onOpenCorrectModal,
  onLoadMoreDispatches,
  onLoadMoreShipments,
}: {
  view: PortalViewState;
  loading: boolean;
  loadingMore: boolean;
  loadError: QueryErrorInfo | null;
  dispatches: FulfillmentDispatchItem[];
  filteredDispatches: FulfillmentDispatchItem[];
  shipments: SupplierShipmentItem[];
  filteredShipments: SupplierShipmentItem[];
  dispatchesNextCursor: string | null;
  shipmentsNextCursor: string | null;
  onPatchView: (patch: Partial<PortalViewState>) => void;
  onRetry: () => void;
  onCopyAddress: (d: FulfillmentDispatchItem) => void;
  onOpenShipModal: (d: FulfillmentDispatchItem) => void;
  onOpenCorrectModal: (sh: SupplierShipmentItem) => void;
  onLoadMoreDispatches: () => void;
  onLoadMoreShipments: () => void;
}) {
  return (
    <section className="supplier-table-card">
      <SupplierPortalFilterHeader
        view={view}
        loadError={loadError}
        dispatchCount={dispatches.length}
        shipmentCount={shipments.length}
        onPatchView={onPatchView}
      />
      {loading ? (
        <SupplierTableSkeleton rows={5} />
      ) : loadError ? (
        <div className="supplier-card-error-pad">
          <QueryErrorBanner
            error={loadError}
            onRetry={onRetry}
            title="无法读取当前供应商数据"
          />
        </div>
      ) : view.tab === "dispatches" ? (
        <SupplierDispatchesTable
          dispatches={dispatches}
          filteredDispatches={filteredDispatches}
          copiedId={view.copiedId}
          nextCursor={dispatchesNextCursor}
          loadingMore={loadingMore}
          onCopyAddress={onCopyAddress}
          onOpenShipModal={onOpenShipModal}
          onLoadMore={onLoadMoreDispatches}
        />
      ) : (
        <SupplierShipmentsTable
          shipments={shipments}
          filteredShipments={filteredShipments}
          nextCursor={shipmentsNextCursor}
          loadingMore={loadingMore}
          onOpenCorrectModal={onOpenCorrectModal}
          onLoadMore={onLoadMoreShipments}
        />
      )}
    </section>
  );
}

export function SupplierDispatchesTable({
  dispatches,
  filteredDispatches,
  copiedId,
  nextCursor,
  loadingMore,
  onCopyAddress,
  onOpenShipModal,
  onLoadMore,
}: {
  dispatches: FulfillmentDispatchItem[];
  filteredDispatches: FulfillmentDispatchItem[];
  copiedId: string | null;
  nextCursor: string | null;
  loadingMore: boolean;
  onCopyAddress: (d: FulfillmentDispatchItem) => void;
  onOpenShipModal: (d: FulfillmentDispatchItem) => void;
  onLoadMore: () => void;
}) {
  return (
    <>
      <div className="supplier-table supplier-portal-dispatch-table">
        <div className="supplier-table-head">
          <span>派单 / 订单</span>
          <span>收件信息</span>
          <span>待发商品明细</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {filteredDispatches.map((d) => {
          const isPartial =
            d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL";
          const isCancelled = d.state === "CANCELLED";
          const canShip = !isCancelled && (d.state === "PENDING" || isPartial);
          return (
            <div className="supplier-table-row" key={d.id}>
              <span>
                <CopyId id={d.id} />
                <small>
                  订单 <CopyId id={d.orderId} />
                </small>
              </span>
              <span>
                <b>{formatBuyerContact(d.receiver, d.phone, "收件客户")}</b>
                <small>{d.address || "—"}</small>
              </span>
              <span className="portal-lines-cell">
                {d.lines.map((l) => {
                  const shipped = d.shipped?.[l.lineId] ?? 0;
                  return (
                    <div key={l.lineId} className="portal-line-row">
                      <b>{l.title}</b>
                      {l.supplierSkuCode && (
                        <i className="supplier-source-tag">
                          货号 {l.supplierSkuCode}
                        </i>
                      )}
                      <small>
                        已发 {shipped} / 应发 {dispatchQuantity(d, l)} · 已付待核实{" "}
                        {d.pendingAttributionQty?.[l.lineId] ?? 0} （可能占未发{" "}
                        {d.pendingUnshippedQty?.[l.lineId] ?? 0}） · 安全可发{" "}
                        {d.shippableQty?.[l.lineId] ?? 0}
                      </small>
                    </div>
                  );
                })}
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
              <span className="shipping-row-actions">
                <button type="button" onClick={() => onCopyAddress(d)}>
                  {copiedId === d.id ? "已复制" : "复制收件信息"}
                </button>
                {canShip ? (
                  <button
                    type="button"
                    className="is-primary"
                    onClick={() => onOpenShipModal(d)}
                  >
                    {isPartial ? "继续发货" : "录单发货"}
                  </button>
                ) : isCancelled ? (
                  <span className="portal-done-tag">—</span>
                ) : (
                  <span className="portal-done-tag">已发完</span>
                )}
              </span>
            </div>
          );
        })}
        {filteredDispatches.length === 0 && (
          <EmptyState
            title="暂无匹配的代发派单"
            desc="分配到当前供应商的订单付款后会自动推送至此"
          />
        )}
      </div>
      {nextCursor && (
        <div className="supplier-table-footer">
          <span>已加载 {dispatches.length} 单派单</span>
          <button
            type="button"
            className="is-primary"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
    </>
  );
}

export function SupplierShipmentsTable({
  shipments,
  filteredShipments,
  nextCursor,
  loadingMore,
  onOpenCorrectModal,
  onLoadMore,
}: {
  shipments: SupplierShipmentItem[];
  filteredShipments: SupplierShipmentItem[];
  nextCursor: string | null;
  loadingMore: boolean;
  onOpenCorrectModal: (sh: SupplierShipmentItem) => void;
  onLoadMore: () => void;
}) {
  return (
    <>
      <div className="supplier-table supplier-portal-shipment-table">
        <div className="supplier-table-head">
          <span>包裹 / 订单</span>
          <span>快递公司与运单号</span>
          <span>录入来源</span>
          <span>发货 / 签收件数</span>
          <span>操作</span>
        </div>
        {filteredShipments.map((sh) => {
          const totalShipped = Object.values(sh.quantities ?? {}).reduce(
            (a, b) => a + b,
            0,
          );
          const totalReceived = Object.values(sh.received ?? {}).reduce(
            (a, b) => a + b,
            0,
          );
          const alreadyCorrected = (sh.trackingCorrectionCount ?? 0) >= 1;
          const canCorrect = totalReceived === 0 && !alreadyCorrected;
          return (
            <div className="supplier-table-row" key={sh.id}>
              <span>
                <CopyId id={sh.id} />
                <small>
                  订单 <CopyId id={sh.orderId} />
                </small>
              </span>
              <span>
                <b>
                  {sh.carrier} · {sh.trackingNo}
                </b>
                {sh.previousTrackingNo && (
                  <small>更正前原单号：{sh.previousTrackingNo}</small>
                )}
              </span>
              <span>
                <i className="supplier-source-tag">
                  {trackingSourceText[sh.trackingSource ?? ""] ??
                    sh.trackingSource ??
                    trackingSourceText.SUPPLIER_PORTAL}
                </i>
              </span>
              <span>
                <b>
                  已发 {totalShipped} 件 / 签收 {totalReceived} 件
                </b>
              </span>
              <span className="shipping-row-actions">
                {canCorrect ? (
                  <button
                    type="button"
                    onClick={() => onOpenCorrectModal(sh)}
                  >
                    更正单号
                  </button>
                ) : (
                  <span className="portal-done-tag">
                    {totalReceived > 0 ? "买家已签收" : "已更正过单号"}
                  </span>
                )}
              </span>
            </div>
          );
        })}
        {filteredShipments.length === 0 && (
          <EmptyState title="暂无已发包裹" desc="发货后显示包裹记录" />
        )}
      </div>
      {nextCursor && (
        <div className="supplier-table-footer">
          <span>已加载 {shipments.length} 个包裹</span>
          <button
            type="button"
            className="is-primary"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
    </>
  );
}
