import { ShieldCheck, Sparkles } from "lucide-react";
import { resolveCheckoutLineLabel } from "../../../domain/checkoutQuoteFallback";
import type { ResolvedCommercialDisclosures } from "../../../domain/listingAvailability";
import type { BuyerCheckoutContextResponseDTOLineSummaryDTO } from "../../../generated/contracts";
import type { TxRecoveryHandle } from "../../../services/txRecoveryStore";
import {
  PriceDisplay,
  ProductPhoto,
  SF_ALERT_ERROR,
  SF_BTN_BUY_NOW,
  SF_BTN_GHOST,
  SF_BTN_GHOST_SM,
  SellerBadge,
} from "../StorefrontPrimitives";
import { isDirectPublicMediaUrl } from "../storefrontApi";
import { formatYuan } from "../storefrontFormat";
import type {
  CheckoutCartChangeNotice,
  CheckoutLinePricing,
  CheckoutPriceDiffNotice,
  CheckoutQuoteView,
  CheckoutSelection,
  ShopDetail,
} from "../storefrontTypes";
import type { NegotiatedQuoteFailure } from "./checkoutQuotePricing";

export interface CheckoutPrimaryActionView {
  mode: string;
  label: string;
}

export interface CheckoutNoticesAndSummaryProps {
  shop: ShopDetail | null;
  contextLines?: ReadonlyArray<BuyerCheckoutContextResponseDTOLineSummaryDTO>;
  contextRequiresDisclosureAck?: boolean;
  activeSelections: CheckoutSelection[];
  quote: CheckoutQuoteView | null;
  pricingLines: CheckoutLinePricing[];
  method: "SHIP" | "PICKUP";
  fromCart: boolean;
  deliveryConflict?: boolean;
  previewLoading: boolean;
  submitting: boolean;
  verifyingPending: boolean;
  negotiatedQuoteFailure: NegotiatedQuoteFailure | null;
  commercialDisclosures: ResolvedCommercialDisclosures;
  cartChangeNotice: CheckoutCartChangeNotice | null;
  priceDiffNotice: CheckoutPriceDiffNotice | null;
  pendingHandle: TxRecoveryHandle | null;
  canReplayActiveHandle: boolean;
  canUnlockActiveHandle?: boolean;
  error: string;
  displayGoodsCents: number;
  displayFreightCents: number;
  displayTotalCents: number;
  purchasePurpose?:
    | "PERSONAL_USE"
    | "STORE_RESTOCK"
    | "ENTERPRISE_PROCUREMENT";
  disclosureAcknowledged?: boolean;
  onPurchasePurposeChange?: (
    next: "PERSONAL_USE" | "STORE_RESTOCK" | "ENTERPRISE_PROCUREMENT",
  ) => void;
  onDisclosureAcknowledgedChange?: (checked: boolean) => void;
  primaryAction: CheckoutPrimaryActionView;
  onReturnToCart?: (message: string) => void;
  onVerifyPendingOrder: () => void;
  onReplayActiveHandle: () => void;
  onUnlockPendingHandle?: () => void;
  onFallbackToListingPrice: () => void;
  onPlaceOrder: () => void;
  onClose: () => void;
}

const PURCHASE_PURPOSE_OPTIONS: ReadonlyArray<{
  value: "ENTERPRISE_PROCUREMENT" | "STORE_RESTOCK" | "PERSONAL_USE";
  label: string;
  desc: string;
}> = [
  {
    value: "ENTERPRISE_PROCUREMENT",
    label: "企业采购",
    desc: "公司集中采购或工程项目用料",
  },
  {
    value: "STORE_RESTOCK",
    label: "个体门店进货",
    desc: "实体门店或经营户补货转售",
  },
  {
    value: "PERSONAL_USE",
    label: "个人自用",
    desc: "个人消费自用采购",
  },
];

export function CheckoutNoticesAndSummary({
  shop,
  contextLines = [],
  contextRequiresDisclosureAck = false,
  activeSelections,
  quote,
  pricingLines,
  method,
  fromCart,
  deliveryConflict = false,
  previewLoading,
  submitting,
  verifyingPending,
  negotiatedQuoteFailure,
  commercialDisclosures,
  cartChangeNotice,
  priceDiffNotice,
  pendingHandle,
  canReplayActiveHandle,
  canUnlockActiveHandle = false,
  error,
  displayGoodsCents,
  displayFreightCents,
  displayTotalCents,
  purchasePurpose = "ENTERPRISE_PROCUREMENT",
  disclosureAcknowledged = false,
  onPurchasePurposeChange,
  onDisclosureAcknowledgedChange,
  primaryAction,
  onReturnToCart,
  onVerifyPendingOrder,
  onReplayActiveHandle,
  onUnlockPendingHandle,
  onFallbackToListingPrice,
  onPlaceOrder,
  onClose,
}: CheckoutNoticesAndSummaryProps) {
  const isMixedFreight =
    quote?.freightSettlement === "MIXED" ||
    (quote?.freightMode === "MIXED" &&
      quote?.freightSettlement !== "COLLECT_ON_DELIVERY" &&
      quote?.freightSettlement !== "PREPAID_ONLINE");
  const isFreightCollect =
    !isMixedFreight &&
    (quote?.freightSettlement === "COLLECT_ON_DELIVERY" ||
      quote?.freightMode === "FREIGHT_COLLECT");
  const hasMixedOnlineAndCollect = isFreightCollect && displayFreightCents > 0;
  const isNegotiatedFreight =
    Boolean(quote?.freightPendingConfirmation) ||
    quote?.freightMode === "NEGOTIATED_FREIGHT";
  const requiresDisclosureAck = Boolean(
    quote?.requiresDisclosureAck ?? contextRequiresDisclosureAck,
  );
  const disclosureSummaries = contextLines
    .map((line) => line.disclosureSummary?.trim() ?? "")
    .filter(Boolean);
  const freightCollectRange =
    typeof quote?.estimatedFreightMinCents === "number" &&
    typeof quote?.estimatedFreightMaxCents === "number"
      ? `预估到付运费 ¥${formatYuan(quote.estimatedFreightMinCents)} ~ ¥${formatYuan(quote.estimatedFreightMaxCents)}`
      : typeof quote?.estimatedFreightMinCents === "number"
        ? `预估到付运费约 ¥${formatYuan(quote.estimatedFreightMinCents)} 起`
        : "";
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5">
          <div className="flex items-center gap-2">
            <SellerBadge sellerType={shop?.sellerType} short />
            <b className="text-console font-bold text-ink-storefront">
              {shop?.shopName ?? "源头店铺"}
            </b>
          </div>
          {shop?.servicePhone && (
            <span className="text-caption text-ink-muted tabular-nums">
              客服电话：{shop.servicePhone}
            </span>
          )}
        </div>

        <div className="divide-y divide-line">
          {activeSelections.map((sel) => {
            const ctxLine = contextLines.find(
              (item) => item.listingId === sel.listingId,
            );
            const quotedLine = quote?.lines.find(
              (l) => l.listingId === sel.listingId,
            );
            const breakdown = pricingLines.find(
              (p) => p.listingId === sel.listingId,
            );
            const firstImage = ctxLine?.firstImage ?? "";
            const isDirectUrl = isDirectPublicMediaUrl(firstImage);
            const fallbackUnit = ctxLine?.unitPriceCents ?? 0;
            const fallbackSubtotal = ctxLine?.lineGoodsCents ?? 0;
            const lineFulfillMode = quotedLine?.fulfillmentMode;
            const qtyLabel = ctxLine?.unit
              ? `数量 × ${sel.quantity} ${ctxLine.unit}`
              : `数量 × ${sel.quantity}`;

            return (
              <div
                key={sel.listingId}
                className="flex items-center gap-3 px-4 py-3"
              >
                <ProductPhoto
                  listingId={sel.listingId}
                  publicUrl={isDirectUrl ? firstImage : undefined}
                  imageId={!isDirectUrl && firstImage ? firstImage : undefined}
                  title={ctxLine?.title ?? quotedLine?.title ?? "采购商品"}
                  className="h-14 w-14 shrink-0 rounded-lg border border-line"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <b className="block truncate text-console font-semibold text-ink-storefront">
                    {ctxLine?.title ?? quotedLine?.title ?? "采购商品"}
                  </b>
                  <small className="block text-caption text-ink-muted">
                    {qtyLabel}
                    {resolveCheckoutLineLabel({
                      hasQuotationId: Boolean(sel.quotationId),
                      hasQuotedLine: Boolean(quotedLine),
                      negotiatedQuoteFailed: Boolean(negotiatedQuoteFailure),
                      previewLoading,
                      breakdownUnitPriceCents: breakdown?.unitPriceCents,
                      fallbackUnitCents: fallbackUnit,
                    })}
                    {method === "SHIP" && lineFulfillMode
                      ? lineFulfillMode === "SUPPLIER_DROPSHIP"
                        ? " · 厂家直发"
                        : " · 自有仓直发"
                      : ""}
                  </small>
                </div>
                <div className="shrink-0 text-right">
                  <PriceDisplay
                    cents={quotedLine ? quotedLine.goodsCents : fallbackSubtotal}
                    size="sm"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <section
        className="rounded-xl border border-line bg-canvas-subtle p-4"
        aria-label="交易主体与履约开票说明"
      >
        <div className="mb-2.5 flex items-center gap-1.5 text-dense font-bold text-ink-storefront">
          <ShieldCheck size={15} className="text-brand-storefront" />
          <b>交易主体与履约开票说明</b>
        </div>
        <dl className="grid grid-cols-1 gap-2 text-dense sm:grid-cols-2">
          <div className="space-y-0.5">
            <dt className="text-caption font-medium text-ink-muted">
              销售与收款主体
            </dt>
            <dd className="flex flex-wrap items-center gap-1.5 text-ink-storefront">
              <SellerBadge
                sellerType={commercialDisclosures.effectiveSellerType}
                short
              />
              <span>{commercialDisclosures.sellerAndPayeeText}</span>
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="text-caption font-medium text-ink-muted">
              履约发货方
            </dt>
            <dd
              className={
                commercialDisclosures.mixedFulfillment
                  ? "font-semibold text-status-warning-ink"
                  : "text-ink-storefront"
              }
            >
              {commercialDisclosures.fulfillmentText}
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="text-caption font-medium text-ink-muted">
              运费计价规则
            </dt>
            <dd className="text-ink-storefront">
              {commercialDisclosures.freightRuleText}
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="text-caption font-medium text-ink-muted">
              发票开具规则
            </dt>
            <dd className="text-ink-storefront">
              {commercialDisclosures.invoiceRuleText}
            </dd>
          </div>
        </dl>
      </section>

      <section
        className="rounded-xl border border-line bg-surface p-4"
        aria-label="采购用途声明"
      >
        <div className="mb-2 text-dense font-bold text-ink-storefront">
          采购用途声明
        </div>
        <div
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
          role="radiogroup"
          aria-label="选择采购用途"
        >
          {PURCHASE_PURPOSE_OPTIONS.map((opt) => {
            const active = purchasePurpose === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={submitting}
                onClick={() => onPurchasePurposeChange?.(opt.value)}
                className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                  active
                    ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                    : "border-line bg-canvas-subtle text-ink-secondary hover:border-line-strong"
                }`}
              >
                <div className="text-dense font-semibold">{opt.label}</div>
                <div className="text-2xs text-ink-muted">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </section>

      {isMixedFreight && (
        <div
          className="space-y-1 rounded-xl border border-amber-300 bg-status-warning-soft p-3.5 text-dense text-status-warning-ink"
          role="note"
          data-testid="checkout-freight-mixed-banner"
        >
          <strong className="block font-bold">
            混合运费提醒：线上预付运费 ¥{formatYuan(displayFreightCents)} + 部分商品专线运费到付（线下付给承运物流商）
          </strong>
          {freightCollectRange && (
            <p>{freightCollectRange}（单列参考，不计入本次线上应付）</p>
          )}
          {quote?.freightNote && (
            <p className="text-caption">专线说明：{quote.freightNote}</p>
          )}
        </div>
      )}

      {isFreightCollect && (
        <div
          className="space-y-1 rounded-xl border border-amber-300 bg-status-warning-soft p-3.5 text-dense text-status-warning-ink"
          role="note"
          data-testid="checkout-freight-collect-banner"
        >
          <strong className="block font-bold">
            {hasMixedOnlineAndCollect
              ? `部分商品专线运费到付提醒（线上运费 ¥${formatYuan(displayFreightCents)} + 部分商品专线到付，到付运费线下付给承运物流商）`
              : "专线运费到付提醒（非包邮 · 线上运费 ¥0.00，运费到货后线下付给承运物流商）"}
          </strong>
          {freightCollectRange && <p>{freightCollectRange}</p>}
          {quote?.freightNote && (
            <p className="text-caption">专线说明：{quote.freightNote}</p>
          )}
        </div>
      )}

      {isNegotiatedFreight && (
        <div
          className="space-y-1 rounded-xl border border-amber-300 bg-status-warning-soft p-3.5 text-dense text-status-warning-ink"
          role="note"
          data-testid="checkout-negotiated-freight-banner"
        >
          <strong className="block font-bold">
            大宗协商运费 · 提交锁单后待商家核定运费与装卸条款
          </strong>
          <p className="text-caption">
            本次提交将先原子锁定库存，暂不扣款；待商家录入核定运费并经您在订单中心确认最终到手总价后，才会开放支付（不满意可直接拒绝并释放库存）。
          </p>
          {quote?.handlingTerms && (
            <p className="text-caption font-medium">
              装卸/物流责任条款：{quote.handlingTerms}
            </p>
          )}
        </div>
      )}

      {requiresDisclosureAck && (
        <div
          className="space-y-2 rounded-xl border border-amber-400 bg-status-warning-soft/80 p-4 text-dense text-status-warning-ink"
          data-testid="clearance-disclosure-ack-box"
        >
          <strong className="block font-bold">
            清仓商品成色、瑕疵及交接售后披露（必读并勾选确认）
          </strong>
          {disclosureSummaries.length > 0 && (
            <p className="text-caption">
              成色与瑕疵说明：{disclosureSummaries.join("；")}
            </p>
          )}
          <label className="mt-1 flex cursor-pointer items-start gap-2 text-dense font-semibold text-ink-storefront">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-storefront"
              checked={disclosureAcknowledged}
              disabled={submitting}
              aria-label="确认知悉清仓商品瑕疵与交接售后条款"
              onChange={(e) =>
                onDisclosureAcknowledgedChange?.(e.target.checked)
              }
            />
            <span>
              我已充分阅读并知悉上述清仓商品成色、瑕疵及交接/售后披露条款，同意按现状采购
            </span>
          </label>
        </div>
      )}

      {cartChangeNotice && (
        <div
          className="space-y-2 rounded-xl border border-amber-300 bg-status-warning-soft p-3.5 text-dense text-status-warning-ink"
          role="alert"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <Sparkles size={16} className="shrink-0 text-status-warning" />
            <strong>{cartChangeNotice.summaryText}</strong>
          </div>
          {cartChangeNotice.changeLabels.length > 0 && (
            <p>明细变动：{cartChangeNotice.changeLabels.join("；")}</p>
          )}
          {cartChangeNotice.prevTotalCents !== null &&
            cartChangeNotice.nextTotalCents !== null &&
            cartChangeNotice.prevGoodsCents !== null &&
            cartChangeNotice.nextGoodsCents !== null &&
            cartChangeNotice.prevFreightCents !== null &&
            cartChangeNotice.nextFreightCents !== null && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption tabular-nums">
                <span>
                  商品小计：¥{formatYuan(cartChangeNotice.prevGoodsCents)} →{" "}
                  <b>¥{formatYuan(cartChangeNotice.nextGoodsCents)}</b>
                </span>
                <span>
                  运费：¥{formatYuan(cartChangeNotice.prevFreightCents)} →{" "}
                  <b>¥{formatYuan(cartChangeNotice.nextFreightCents)}</b>
                </span>
                <span>
                  应付总额：¥{formatYuan(cartChangeNotice.prevTotalCents)} →{" "}
                  <b>¥{formatYuan(cartChangeNotice.nextTotalCents)}</b>
                </span>
              </div>
            )}
          {!quote && fromCart && onReturnToCart && (
            <div>
              <button
                type="button"
                className={SF_BTN_GHOST_SM}
                onClick={() =>
                  onReturnToCart("已返回进货单，请调整商品后再发起结算")
                }
              >
                返回进货单
              </button>
            </div>
          )}
        </div>
      )}

      {priceDiffNotice && (
        <div
          className="space-y-2 rounded-xl border border-amber-300 bg-status-warning-soft p-3.5 text-dense text-status-warning-ink"
          role="alert"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <Sparkles size={16} className="shrink-0 text-status-warning" />
            <strong>
              应付总额由 ¥{formatYuan(priceDiffNotice.prevTotalCents)} 变更为 ¥
              {formatYuan(priceDiffNotice.nextTotalCents)}
              ，请核对后再次点击「确认新价并提交」
            </strong>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption tabular-nums">
            <span>
              商品小计：¥{formatYuan(priceDiffNotice.prevGoodsCents)} →{" "}
              <b>¥{formatYuan(priceDiffNotice.nextGoodsCents)}</b>
            </span>
            <span>
              运费：¥{formatYuan(priceDiffNotice.prevFreightCents)} →{" "}
              <b>¥{formatYuan(priceDiffNotice.nextFreightCents)}</b>
            </span>
            <span>
              应付总额：¥{formatYuan(priceDiffNotice.prevTotalCents)} →{" "}
              <b>¥{formatYuan(priceDiffNotice.nextTotalCents)}</b>
            </span>
          </div>
        </div>
      )}

      {pendingHandle && !submitting && (
        <div
          className="space-y-3 rounded-xl border border-amber-300 bg-status-warning-soft p-4"
          data-testid="checkout-unknown-panel"
        >
          <div className="space-y-1">
            <strong className="block text-console font-bold text-status-warning-ink">
              订单提交结果待确认（防重复下单保护中）
            </strong>
            <span className="block text-dense text-status-warning-ink">
              为避免重复下单，请先查询该笔订单是否已提交成功。
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              className={SF_BTN_BUY_NOW}
              data-testid="checkout-verify-btn"
              disabled={verifyingPending || submitting}
              onClick={onVerifyPendingOrder}
            >
              {verifyingPending ? "查询中…" : "查询提交结果"}
            </button>
            {canReplayActiveHandle && Boolean(quote) && (
              <button
                type="button"
                className={SF_BTN_GHOST}
                data-testid="checkout-replay-btn"
                disabled={verifyingPending || submitting}
                onClick={onReplayActiveHandle}
              >
                重新提交订单
              </button>
            )}
            {canUnlockActiveHandle && (
              <button
                type="button"
                className={SF_BTN_GHOST}
                data-testid="checkout-unlock-btn"
                disabled={verifyingPending || submitting}
                onClick={onUnlockPendingHandle}
              >
                解除锁定，重新结算
              </button>
            )}
            <button
              type="button"
              className={SF_BTN_GHOST}
              disabled={verifyingPending || submitting}
              onClick={onClose}
            >
              暂时收起（保留待确认状态）
            </button>
          </div>
        </div>
      )}

      {negotiatedQuoteFailure && !quote ? (
        <div
          className={`${SF_ALERT_ERROR} space-y-1`}
          role="alert"
          data-testid="checkout-quote-invalid-alert"
        >
          <strong className="block font-bold">
            {negotiatedQuoteFailure.message}
          </strong>
          <p className="text-caption font-normal">
            当前议价单已无法用于锁价下单，下方参考金额已回落为商品挂牌价。您可以关闭返回重新议价，或主动切换为按挂牌原价重新结算。
          </p>
        </div>
      ) : (
        error && <div className={SF_ALERT_ERROR}>{error}</div>
      )}

      <div
        data-testid="checkout-sticky-summary-bar"
        className="sticky bottom-0 z-10 -mx-5 flex flex-wrap items-center justify-between gap-4 border-t border-brand-storefront-border bg-surface/98 px-5 py-3.5 shadow-[0_-6px_18px_rgba(15,23,42,0.08)] backdrop-blur-sm"
      >
        <div className="flex flex-col gap-1 text-dense text-ink-secondary tabular-nums">
          <span>
            {quote
              ? "货款总额："
              : negotiatedQuoteFailure
                ? "挂牌参考货款："
                : "预计货款："}
            <b className="text-ink-storefront">
              ¥{formatYuan(displayGoodsCents)}
            </b>
          </span>
          <span>
            {isMixedFreight ? "线上预付运费：" : "运费："}
            <b className="text-ink-storefront">
              {isNegotiatedFreight
                ? "待商家核定（下单先锁库存）"
                : isMixedFreight
                  ? `¥${formatYuan(displayFreightCents)}（另含专线到付，线下结算）`
                  : hasMixedOnlineAndCollect
                    ? `线上运费 ¥${formatYuan(displayFreightCents)} + 部分商品专线到付（线下付给物流商）`
                    : isFreightCollect
                      ? "¥0.00（专线运费到付，线下付给物流商）"
                      : displayFreightCents === 0
                        ? "¥0.00（包邮/免运费）"
                        : `¥${formatYuan(displayFreightCents)}`}
            </b>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-baseline gap-1">
            <span className="text-dense font-semibold text-ink-storefront">
              {isNegotiatedFreight
                ? "锁定货款（待核运费）："
                : isMixedFreight
                  ? "本次线上应付总额："
                  : quote
                    ? "应付总额："
                    : negotiatedQuoteFailure
                      ? "挂牌参考总额："
                      : "预计总额："}
            </span>
            <PriceDisplay cents={displayTotalCents} size="xl" />
          </div>
          {primaryAction.mode === "FALLBACK_LISTING" && (
            <button
              type="button"
              className={SF_BTN_GHOST}
              disabled={submitting || previewLoading}
              onClick={onClose}
            >
              关闭并返回
            </button>
          )}
          <button
            type="button"
            className={SF_BTN_BUY_NOW}
            disabled={
              submitting ||
              previewLoading ||
              Boolean(pendingHandle) ||
              deliveryConflict
            }
            onClick={() =>
              primaryAction.mode === "FALLBACK_LISTING"
                ? onFallbackToListingPrice()
                : onPlaceOrder()
            }
          >
            {primaryAction.mode === "SUBMIT" && isNegotiatedFreight
              ? "提交锁单（待核运费）"
              : primaryAction.label}
          </button>
        </div>
      </div>
    </div>
  );
}
