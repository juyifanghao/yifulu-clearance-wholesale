import type {
  AfterSalesPoolsSnapshot,
  AfterSalesType,
  ResolvedLineCap,
} from "../../../domain/afterSalesPoolCap";
import {
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_GHOST_SM,
  SF_INPUT_INLINE,
  SF_SELECT,
  StorefrontCheckbox,
} from "../StorefrontPrimitives";
import { formatYuan } from "../storefrontFormat";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import {
  lineBudgetRemainingCents,
  lineBudgetRemainingQty,
  type AfterSalesResolutionModeOption,
} from "./afterSalesOpenModel";

export function AfterSalesPoolsSection({
  order,
  resolutionMode = "QUANTITY_REFUND",
  canNegotiatedCompensation = false,
  afType,
  refundTarget,
  afQtys,
  afAmountsYuan = {},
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
  onSwitchResolutionMode,
  onSwitchType,
  onSwitchTarget,
  onReloadPools,
  onLineQtyChange,
  onLineAmountYuanChange,
  onIncludeFreightChange,
}: {
  order: BuyerOrder;
  resolutionMode?: AfterSalesResolutionModeOption;
  canNegotiatedCompensation?: boolean;
  afType: AfterSalesType;
  refundTarget: string;
  afQtys: Record<string, string>;
  afAmountsYuan?: Record<string, string>;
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
  onSwitchResolutionMode?: (next: AfterSalesResolutionModeOption) => void;
  onSwitchType: (next: AfterSalesType) => void;
  onSwitchTarget: (next: string) => void;
  onReloadPools: () => void;
  onLineQtyChange: (lineId: string, value: string) => void;
  onLineAmountYuanChange?: (lineId: string, value: string) => void;
  onIncludeFreightChange: (checked: boolean) => void;
}) {
  const isCompensation = resolutionMode === "NEGOTIATED_COMPENSATION";

  return (
    <div className="space-y-4">
      {canNegotiatedCompensation && onSwitchResolutionMode && (
        <div className="space-y-2">
          <span className="block text-dense font-bold text-ink-storefront">
            售后赔付方式 *
          </span>
          <div
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
            role="radiogroup"
            aria-label="售后赔付方式"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!isCompensation}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                !isCompensation
                  ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                  : "border-line bg-surface hover:border-brand-storefront-border"
              }`}
              onClick={() => onSwitchResolutionMode("QUANTITY_REFUND")}
            >
              <b className="text-console font-bold text-ink-storefront">
                按数量退货 / 仅退款
              </b>
              <small className="text-caption text-ink-muted">
                按销售件数退货或全批退款
              </small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isCompensation}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                isCompensation
                  ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                  : "border-line bg-surface hover:border-brand-storefront-border"
              }`}
              onClick={() => onSwitchResolutionMode("NEGOTIATED_COMPENSATION")}
            >
              <b className="text-console font-bold text-ink-storefront">
                协商定额折价赔偿（保留商品）
              </b>
              <small className="text-caption text-ink-muted">
                局部损坏或少件不退货，填报定额折价赔偿金额
              </small>
            </button>
          </div>
        </div>
      )}

      {!isCompensation && (
        <div className="space-y-2">
          <span className="block text-dense font-bold text-ink-storefront">
            选择服务类型 *
          </span>
          <div
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
            role="radiogroup"
          >
            <button
              type="button"
              role="radio"
              aria-checked={afType === "REFUND_ONLY"}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                afType === "REFUND_ONLY"
                  ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                  : "border-line bg-surface hover:border-brand-storefront-border"
              }`}
              onClick={() => onSwitchType("REFUND_ONLY")}
            >
              <b className="text-console font-bold text-ink-storefront">仅退款</b>
              <small className="text-caption text-ink-muted">
                未发货、少件破损或协商免退货退款
              </small>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={afType === "RETURN_REFUND"}
              disabled={!canReturnRefund}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                afType === "RETURN_REFUND"
                  ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                  : "border-line bg-surface hover:border-brand-storefront-border"
              }`}
              onClick={() => onSwitchType("RETURN_REFUND")}
            >
              <b className="text-console font-bold text-ink-storefront">
                退货退款
              </b>
              <small className="text-caption text-ink-muted">
                {totalReceivedQty === 0
                  ? "包裹签收后可申请退货退款"
                  : !canReturnRefund
                    ? "已签收商品暂无剩余可退数量"
                    : "已签收商品寄回退货并退款"}
              </small>
            </button>
          </div>
        </div>
      )}

      {!isCompensation && poolsLoading && (
        <div className={SF_ALERT_NOTICE}>
          正在核对各来源池剩余可退数量…
        </div>
      )}
      {!isCompensation && poolsError && (
        <div
          className={`${SF_ALERT_ERROR} flex flex-wrap items-center justify-between gap-2`}
        >
          <span>{poolsError}</span>
          <button
            type="button"
            className={SF_BTN_GHOST_SM}
            onClick={onReloadPools}
          >
            重新核对
          </button>
        </div>
      )}

      {isCompensation ? (
        <div className="space-y-2.5">
          <span className="block text-dense font-bold text-ink-storefront">
            填写协商折价索赔金额（元，保留商品不退货） *
          </span>
          <div className="divide-y divide-line rounded-xl border border-line bg-canvas-subtle">
            {order.lines.map((line) => {
              const shippedQty = Number(order.shipped?.[line.lineId] ?? 0);
              const remQty = lineBudgetRemainingQty(
                order,
                line.lineId,
                line.quantity,
              );
              const remCents = lineBudgetRemainingCents(
                order,
                line.lineId,
                line.goodsCents,
              );
              const eligible = shippedQty > 0 && remQty > 0 && remCents > 0;
              return (
                <div
                  key={line.lineId}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-console font-semibold text-ink-storefront">
                      {line.title}
                    </b>
                    <small className="text-caption text-ink-muted">
                      {eligible
                        ? `剩余可赔额度 ¥${formatYuan(remCents)}`
                        : "当前订单行暂不可发起定额折价赔偿"}
                    </small>
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={!eligible}
                    value={afAmountsYuan[line.lineId] ?? ""}
                    onChange={(e) =>
                      onLineAmountYuanChange?.(line.lineId, e.target.value)
                    }
                    placeholder="金额（元）"
                    className={`${SF_INPUT_INLINE} w-32 shrink-0 text-right tabular-nums`}
                    aria-label={`${line.title} 索赔金额（元）`}
                  />
                </div>
              );
            })}
          </div>
          <small className="block text-caption text-ink-muted">
            定额折价赔偿保留整批商品不退货、不支持退还运费；商家可直接同意或提出协商还价由您确认。
          </small>
        </div>
      ) : (
        <div className="space-y-2.5">
          <span className="block text-dense font-bold text-ink-storefront">
            申请数量 *
          </span>
          {afType === "REFUND_ONLY" && totalShippedQty > 0 && (
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                退款对应的货物
              </span>
              <select
                value={refundTarget}
                onChange={(event) => onSwitchTarget(event.target.value)}
                className={SF_SELECT}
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
              <small className="block text-caption font-medium text-status-warning-ink">
                当前订单同时存在已签收与未签收可退商品，请在上方选择本次退款对应的货物来源
              </small>
            )}
          <div className="divide-y divide-line rounded-xl border border-line bg-canvas-subtle">
            {order.lines.map((line) => {
              const cap = lineCaps[line.lineId];
              const maxLineQty = cap?.maxQty ?? 0;
              return (
                <div
                  key={line.lineId}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 ${
                    maxLineQty <= 0 ? "opacity-60" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-console font-semibold text-ink-storefront">
                      {line.title}
                    </b>
                    <small className="text-caption text-ink-muted">
                      {cap?.caption ?? `最多可退 ${maxLineQty}`}
                    </small>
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
                    className={`${SF_INPUT_INLINE} w-24 shrink-0 text-center tabular-nums`}
                    aria-label={`${line.title} 售后数量`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!isCompensation && order.freightCents > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas-subtle px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-dense text-ink-storefront">
            <StorefrontCheckbox
              checked={Boolean(canIncludeFreight && afIncludeFreight)}
              disabled={!canIncludeFreight}
              onCheckedChange={onIncludeFreightChange}
              ariaLabel={`包含运费全额退（¥${formatYuan(refundableFreightCents)}）`}
            />
            <span>
              包含运费全额退（¥{formatYuan(refundableFreightCents)}）
            </span>
          </div>
          {!canIncludeFreight && (
            <small className="text-caption text-ink-muted">
              整单未发货且全量退款时自动退还运费
            </small>
          )}
        </div>
      )}
    </div>
  );
}
