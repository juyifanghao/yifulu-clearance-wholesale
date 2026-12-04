import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { formatYuan } from "../storefrontFormat";
import type {
  AfterSalesPoolsSnapshot,
  AfterSalesType,
  ResolvedLineCap,
} from "../../../domain/afterSalesPoolCap";

export function AfterSalesPoolsSection({
  order,
  afType,
  refundTarget,
  afQtys,
  afIncludeFreight,
  pools,
  poolsLoading,
  poolsError,
  poolSummary,
  selectableParcels,
  lineCaps,
  totalReceivedQty,
  totalShippedQty,
  canReturnRefund,
  canIncludeFreight,
  refundableFreightCents,
  onSwitchType,
  onSwitchTarget,
  onReloadPools,
  onLineQtyChange,
  onIncludeFreightChange,
}: {
  order: BuyerOrder;
  afType: AfterSalesType;
  refundTarget: string;
  afQtys: Record<string, string>;
  afIncludeFreight: boolean;
  pools: AfterSalesPoolsSnapshot | null;
  poolsLoading: boolean;
  poolsError: string;
  poolSummary: {
    totalPreReceiptAvailable: number;
    totalPostReceiptAvailable: number;
    anyRequiresPoolSelection: boolean;
  };
  selectableParcels: Array<{ shipment: BuyerShipment; remainingQty: number }>;
  lineCaps: Record<string, ResolvedLineCap>;
  totalReceivedQty: number;
  totalShippedQty: number;
  canReturnRefund: boolean;
  canIncludeFreight: boolean;
  refundableFreightCents: number;
  onSwitchType: (next: AfterSalesType) => void;
  onSwitchTarget: (next: string) => void;
  onReloadPools: () => void;
  onLineQtyChange: (lineId: string, value: string) => void;
  onIncludeFreightChange: (checked: boolean) => void;
}) {
  return (
    <>
      <div className="sf-block-field">
        <span>选择服务类型 *</span>
        <div className="sf-af-type-radios" role="radiogroup">
          <button
            type="button"
            role="radio"
            aria-checked={afType === "REFUND_ONLY"}
            className={`sf-af-radio-card ${afType === "REFUND_ONLY" ? "is-selected" : ""}`}
            onClick={() => onSwitchType("REFUND_ONLY")}
          >
            <b>仅退款</b>
            <small>未发货、少件破损或协商免退货退款</small>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={afType === "RETURN_REFUND"}
            disabled={!canReturnRefund}
            className={`sf-af-radio-card ${afType === "RETURN_REFUND" ? "is-selected" : ""} ${!canReturnRefund ? "is-disabled" : ""}`}
            onClick={() => onSwitchType("RETURN_REFUND")}
          >
            <b>退货退款</b>
            <small>
              {totalReceivedQty === 0
                ? "包裹签收后可申请退货退款"
                : !canReturnRefund
                  ? "已签收商品暂无剩余可退数量"
                  : "已签收商品寄回退货并退款"}
            </small>
          </button>
        </div>
      </div>

      {poolsLoading && (
        <div className="sf-inline-notice">
          正在核对各来源池剩余可退数量…
        </div>
      )}
      {poolsError && (
        <div className="sf-inline-alert">
          <span>{poolsError}</span>{" "}
          <button
            type="button"
            className="sf-btn sf-btn-ghost sf-btn-sm"
            onClick={onReloadPools}
          >
            重新核对
          </button>
        </div>
      )}

      <div className="sf-block-field">
        <span>申请数量 *</span>
        {afType === "REFUND_ONLY" && totalShippedQty > 0 && (
          <label>
            退款对应的货物
            <select
              value={refundTarget}
              onChange={(event) => onSwitchTarget(event.target.value)}
            >
              <option value="">自动识别唯一来源</option>
              <option value="PRE_RECEIPT">
                未签收商品
                {pools
                  ? `（可退 ${poolSummary.totalPreReceiptAvailable} 件）`
                  : ""}
              </option>
              {totalReceivedQty > 0 &&
                (!pools || poolSummary.totalPostReceiptAvailable > 0) && (
                  <option value="POST_RECEIPT">
                    已签收商品
                    {pools
                      ? `（可退 ${poolSummary.totalPostReceiptAvailable} 件）`
                      : ""}
                  </option>
                )}
              {selectableParcels.map(({ shipment: parcel, remainingQty }) => (
                <option key={parcel.id} value={parcel.id}>
                  在途包裹 · {parcel.carrier} {parcel.trackingNo || parcel.id}
                  {pools ? `（可退 ${remainingQty} 件）` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {afType === "REFUND_ONLY" &&
          pools &&
          !refundTarget &&
          poolSummary.anyRequiresPoolSelection && (
            <small>
              当前订单同时存在已签收与未签收可退商品，请在上方选择本次退款对应的货物来源
            </small>
          )}
        <div className="sf-af-lines-picker">
          {order.lines.map((line) => {
            const cap = lineCaps[line.lineId];
            const maxLineQty = cap?.maxQty ?? 0;
            return (
              <div key={line.lineId} className="sf-af-line-pick">
                <div className="sf-af-line-pick-title">
                  <b>{line.title}</b>
                  <small>{cap?.caption ?? `最多可退 ${maxLineQty}`}</small>
                </div>
                <input
                  type="number"
                  min={0}
                  max={maxLineQty}
                  disabled={
                    poolsLoading || Boolean(poolsError) || maxLineQty <= 0
                  }
                  value={afQtys[line.lineId] ?? "0"}
                  onChange={(e) => onLineQtyChange(line.lineId, e.target.value)}
                  aria-label={`${line.title} 售后数量`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {order.freightCents > 0 && (
        <div className="sf-af-freight-row">
          <label className="sf-af-freight-toggle">
            <input
              type="checkbox"
              checked={Boolean(canIncludeFreight && afIncludeFreight)}
              disabled={!canIncludeFreight}
              onChange={(e) => onIncludeFreightChange(e.target.checked)}
            />
            <span>
              包含运费全额退（¥{formatYuan(refundableFreightCents)}）
            </span>
          </label>
          {!canIncludeFreight && (
            <small>整单未发货且全量退款时自动退还运费</small>
          )}
        </div>
      )}
    </>
  );
}
