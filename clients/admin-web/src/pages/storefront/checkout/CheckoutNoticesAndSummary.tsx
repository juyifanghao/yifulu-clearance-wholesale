import { ShieldCheck, Sparkles } from "lucide-react";
import { resolveCheckoutLineLabel } from "../../../domain/checkoutQuoteFallback";
import type { ResolvedCommercialDisclosures } from "../../../domain/listingAvailability";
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
import { catalogImageIds, formatYuan } from "../storefrontFormat";
import type {
  CatalogDetail,
  CheckoutCartChangeNotice,
  CheckoutLinePricing,
  CheckoutPriceDiffNotice,
  CheckoutQuoteView,
  CheckoutSelection,
  ShopDetail,
} from "../storefrontTypes";
import {
  computeCheckoutLineFallbackPricing,
  type NegotiatedQuoteFailure,
} from "./checkoutQuotePricing";

export interface CheckoutPrimaryActionView {
  mode: string;
  label: string;
}

export interface CheckoutNoticesAndSummaryProps {
  shop: ShopDetail | null;
  details: CatalogDetail[];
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
  primaryAction: CheckoutPrimaryActionView;
  onReturnToCart?: (message: string) => void;
  onVerifyPendingOrder: () => void;
  onReplayActiveHandle: () => void;
  onUnlockPendingHandle?: () => void;
  onFallbackToListingPrice: () => void;
  onPlaceOrder: () => void;
  onClose: () => void;
}

export function CheckoutNoticesAndSummary({
  shop,
  details,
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
  primaryAction,
  onReturnToCart,
  onVerifyPendingOrder,
  onReplayActiveHandle,
  onUnlockPendingHandle,
  onFallbackToListingPrice,
  onPlaceOrder,
  onClose,
}: CheckoutNoticesAndSummaryProps) {
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="flex items-center gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5">
          <SellerBadge
            sellerType={shop?.sellerType ?? details[0]?.sellerType}
            short
          />
          <b className="text-console font-bold text-ink-storefront">
            {shop?.shopName ?? details[0]?.merchantName ?? "源头店铺"}
          </b>
        </div>

        <div className="divide-y divide-line">
          {activeSelections.map((sel) => {
            const d = details.find((item) => item.id === sel.listingId);
            const imgs = catalogImageIds(d);
            const quotedLine = quote?.lines.find(
              (l) => l.listingId === sel.listingId,
            );
            const breakdown = pricingLines.find(
              (p) => p.listingId === sel.listingId,
            );
            const {
              unitCents: fallbackUnit,
              subtotalCents: fallbackSubtotal,
            } = computeCheckoutLineFallbackPricing(d, sel.quantity);
            const lineFulfillMode =
              quotedLine?.fulfillmentMode ?? d?.fulfillmentMode;

            return (
              <div
                key={sel.listingId}
                className="flex items-center gap-3 px-4 py-3"
              >
                <ProductPhoto
                  listingId={sel.listingId}
                  publicUrl={d?.publicUrl ?? d?.imageUrls?.[0]}
                  imageId={imgs[0]}
                  category={d?.category}
                  title={d?.title ?? "采购商品"}
                  className="h-14 w-14 shrink-0 rounded-lg border border-line"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <b className="block truncate text-console font-semibold text-ink-storefront">
                    {d?.title ?? quotedLine?.title ?? "采购商品"}
                  </b>
                  <small className="block text-caption text-ink-muted">
                    数量 × {sel.quantity}
                    {resolveCheckoutLineLabel({
                      hasQuotationId: Boolean(sel.quotationId),
                      hasQuotedLine: Boolean(quotedLine),
                      negotiatedQuoteFailed: Boolean(negotiatedQuoteFailure),
                      previewLoading,
                      breakdownUnitPriceCents: breakdown?.unitPriceCents,
                      fallbackUnitCents: fallbackUnit,
                    })}
                    {method === "SHIP"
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

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-storefront-border bg-brand-storefront-soft/60 px-4 py-3.5">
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
            运费：
            <b className="text-ink-storefront">
              {displayFreightCents === 0
                ? "¥0.00（包邮/免运费）"
                : `¥${formatYuan(displayFreightCents)}`}
            </b>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-baseline gap-1">
            <span className="text-dense font-semibold text-ink-storefront">
              {quote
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
            {primaryAction.label}
          </button>
        </div>
      </div>
    </div>
  );
}
