import type {
  AfterSalesPoolsSnapshot,
  AfterSalesType,
  ResolvedLineCap,
} from "../../../domain/afterSalesPoolCap";
import {
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_INPUT,
  SF_INPUT_INLINE,
  SF_SELECT,
  StorefrontCheckbox,
} from "../StorefrontPrimitives";
import { StorefrontInfoHint } from "../StorefrontWidgets";
import { formatYuan } from "../storefrontFormat";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import {
  lineBudgetRemainingCents,
  lineBudgetRemainingQty,
  parseYuanInputToCents,
  type AfterSalesResolutionModeOption,
  type ClearanceAssetOption,
  type PartialAssetClaimDraft,
} from "./afterSalesOpenModel";

export function AfterSalesPoolsSection({
  order,
  resolutionMode = "QUANTITY_REFUND",
  canNegotiatedCompensation = false,
  isTakeAllClearance = false,
  canPartialAssetReturn = false,
  clearanceAssets = [],
  clearanceRemainingCents = 0,
  assetClaims = [],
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
  onAddAssetClaim,
  onRemoveAssetClaim,
  onUpdateAssetClaim,
  onIncludeFreightChange,
}: {
  order: BuyerOrder;
  resolutionMode?: AfterSalesResolutionModeOption;
  canNegotiatedCompensation?: boolean;
  isTakeAllClearance?: boolean;
  canPartialAssetReturn?: boolean;
  clearanceAssets?: readonly ClearanceAssetOption[];
  clearanceRemainingCents?: number;
  assetClaims?: readonly PartialAssetClaimDraft[];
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
  onAddAssetClaim?: () => void;
  onRemoveAssetClaim?: (claimId: string) => void;
  onUpdateAssetClaim?: (
    claimId: string,
    patch: Partial<Omit<PartialAssetClaimDraft, "id">>,
  ) => void;
  onIncludeFreightChange: (checked: boolean) => void;
}) {
  const isCompensation = resolutionMode === "NEGOTIATED_COMPENSATION";
  const isPartialAssetReturn = resolutionMode === "PARTIAL_ASSET_RETURN";
  const isAmountBased = isCompensation || isPartialAssetReturn;
  const showResolutionSelector =
    Boolean(onSwitchResolutionMode) &&
    (canNegotiatedCompensation || isTakeAllClearance);
  const partialClaimsTotalCents = assetClaims.reduce((sum, item) => {
    const parsed = parseYuanInputToCents(item.amountYuan);
    return parsed && parsed > 0 ? sum + parsed : sum;
  }, 0);

  return (
    <div className="space-y-4">
      {showResolutionSelector && onSwitchResolutionMode && (
        <div className="space-y-2">
          <span className="block text-dense font-bold text-ink-storefront">
            售后赔付方式 *
          </span>
          <div
            className={`grid grid-cols-1 gap-2.5 ${
              isTakeAllClearance ? "sm:grid-cols-3" : "sm:grid-cols-2"
            }`}
            role="radiogroup"
            aria-label="售后赔付方式"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!isAmountBased}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                !isAmountBased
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
            {canNegotiatedCompensation && (
              <button
                type="button"
                role="radio"
                aria-checked={isCompensation}
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                  isCompensation
                    ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                    : "border-line bg-surface hover:border-brand-storefront-border"
                }`}
                onClick={() =>
                  onSwitchResolutionMode("NEGOTIATED_COMPENSATION")
                }
              >
                <b className="text-console font-bold text-ink-storefront">
                  协商定额折价赔偿（保留商品）
                </b>
                <small className="text-caption text-ink-muted">
                  局部损坏或少件不退货，填报定额折价赔偿金额
                </small>
              </button>
            )}
            {isTakeAllClearance && (
              <button
                type="button"
                role="radio"
                aria-checked={isPartialAssetReturn}
                disabled={!canPartialAssetReturn}
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  isPartialAssetReturn
                    ? "border-brand-storefront bg-brand-storefront-soft shadow-xs"
                    : "border-line bg-surface hover:border-brand-storefront-border"
                }`}
                onClick={() => onSwitchResolutionMode("PARTIAL_ASSET_RETURN")}
              >
                <b className="text-console font-bold text-ink-storefront">
                  部分子资产退赔
                </b>
                <small className="text-caption text-ink-muted">
                  {canPartialAssetReturn
                    ? "退回受损子资产并按明细索赔，其余整批保留"
                    : "整批签收后可申请部分子资产退赔"}
                </small>
              </button>
            )}
          </div>
        </div>
      )}

      {!isAmountBased && (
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

      {!isAmountBased && poolsLoading && (
        <div className={SF_ALERT_NOTICE}>
          正在核对各来源池剩余可退数量…
        </div>
      )}
      {!isAmountBased && poolsError && (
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

      {isPartialAssetReturn ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1 text-dense font-bold text-ink-storefront">
                <span>受损子资产退赔明细 *</span>
                <StorefrontInfoHint
                  ariaLabel="部分子资产退赔规则"
                  text="需将受损子资产寄回商家验收，验收通过后按约定金额原路退款；其余完好资产保留，不支持退还运费。"
                />
              </span>
              <small className="block text-caption text-ink-muted tabular-nums">
                当前合计 ¥{formatYuan(partialClaimsTotalCents)} / 剩余可赔上限 ¥
                {formatYuan(clearanceRemainingCents)}
              </small>
            </div>
            {onAddAssetClaim && (
              <button
                type="button"
                className={SF_BTN_OUTLINE_SM}
                disabled={assetClaims.length >= 50}
                onClick={onAddAssetClaim}
              >
                + 添加受损子资产
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {assetClaims.map((claim, idx) => {
              const matchedAsset = clearanceAssets.find(
                (asset) => asset.assetRef === claim.assetRef,
              );
              return (
                <div
                  key={claim.id}
                  className="space-y-2.5 rounded-xl border border-line bg-canvas-subtle p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-caption font-semibold text-ink-storefront">
                      子资产条目 #{idx + 1}
                    </span>
                    {onRemoveAssetClaim && assetClaims.length > 1 && (
                      <button
                        type="button"
                        className={SF_BTN_GHOST_SM}
                        onClick={() => onRemoveAssetClaim(claim.id)}
                      >
                        删除
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_96px_132px]">
                    <label className="block space-y-1">
                      <span className="text-caption font-medium text-ink-secondary">
                        受损子资产 *
                      </span>
                      {clearanceAssets.length > 0 ? (
                        <select
                          aria-label={`第 ${idx + 1} 条受损子资产`}
                          value={claim.assetRef}
                          onChange={(e) => {
                            const nextRef = e.target.value;
                            const chosen = clearanceAssets.find(
                              (asset) => asset.assetRef === nextRef,
                            );
                            onUpdateAssetClaim?.(claim.id, {
                              assetRef: nextRef,
                              lineId: chosen?.lineId ?? claim.lineId,
                            });
                          }}
                          className={SF_SELECT}
                        >
                          {clearanceAssets.map((asset) => (
                            <option
                              key={`${asset.lineId}:${asset.assetRef}`}
                              value={asset.assetRef}
                            >
                              {asset.assetRef} · {asset.name}（共 {asset.quantity}
                              {asset.unit}）
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          maxLength={80}
                          aria-label={`第 ${idx + 1} 条受损子资产`}
                          value={claim.assetRef}
                          onChange={(e) =>
                            onUpdateAssetClaim?.(claim.id, {
                              assetRef: e.target.value,
                            })
                          }
                          placeholder="输入子资产编号/名称"
                          className={SF_INPUT}
                        />
                      )}
                    </label>

                    <label className="block space-y-1">
                      <span className="text-caption font-medium text-ink-secondary">
                        受损数量 *
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={matchedAsset?.quantity}
                        aria-label={`第 ${idx + 1} 条受损数量`}
                        value={claim.damagedQty}
                        onChange={(e) =>
                          onUpdateAssetClaim?.(claim.id, {
                            damagedQty: e.target.value,
                          })
                        }
                        className={`${SF_INPUT} text-center tabular-nums`}
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-caption font-medium text-ink-secondary">
                        申请赔付（元） *
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`第 ${idx + 1} 条申请赔付（元）`}
                        value={claim.amountYuan}
                        onChange={(e) =>
                          onUpdateAssetClaim?.(claim.id, {
                            amountYuan: e.target.value,
                          })
                        }
                        placeholder="金额（元）"
                        className={`${SF_INPUT} text-right tabular-nums`}
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-caption font-medium text-ink-secondary">
                      子资产受损说明（选填）
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      aria-label={`第 ${idx + 1} 条受损说明`}
                      value={claim.issueNote}
                      onChange={(e) =>
                        onUpdateAssetClaim?.(claim.id, {
                          issueNote: e.target.value,
                        })
                      }
                      placeholder="如：扶手断裂、运输压损"
                      className={SF_INPUT}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        </div>
      ) : isCompensation ? (
        <div className="space-y-2.5">
          <span className="inline-flex items-center gap-1 text-dense font-bold text-ink-storefront">
            <span>填写协商折价索赔金额（元，保留商品不退货） *</span>
            <StorefrontInfoHint
              ariaLabel="协商折价赔偿规则"
              text="定额折价赔偿保留整批商品不退货、不支持退还运费；商家可直接同意或提出协商还价由您确认。"
            />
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

      {!isAmountBased && order.freightCents > 0 && (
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
