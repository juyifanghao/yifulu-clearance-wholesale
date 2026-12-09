import type {
  CatalogDetail,
  CheckoutCartChangeNotice,
  CheckoutLinePricing,
  CheckoutPriceDiffNotice,
  CheckoutQuoteView,
  CheckoutSelection,
  ShopDetail,
} from "../storefrontTypes";
import { resolveCheckoutLineLabel } from "../../../domain/checkoutQuoteFallback";
import type { ResolvedCommercialDisclosures } from "../../../domain/listingAvailability";
import type { TxRecoveryHandle } from "../../../services/txRecoveryStore";
import { catalogImageIds, formatYuan } from "../storefrontFormat";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "../StorefrontIcons";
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
  error: string;
  displayGoodsCents: number;
  displayFreightCents: number;
  displayTotalCents: number;
  primaryAction: CheckoutPrimaryActionView;
  onReturnToCart?: (message: string) => void;
  onVerifyPendingOrder: () => void;
  onReplayActiveHandle: () => void;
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
  error,
  displayGoodsCents,
  displayFreightCents,
  displayTotalCents,
  primaryAction,
  onReturnToCart,
  onVerifyPendingOrder,
  onReplayActiveHandle,
  onFallbackToListingPrice,
  onPlaceOrder,
  onClose,
}: CheckoutNoticesAndSummaryProps) {
  return (
    <>
      <div className="sf-checkout-items-card">
        <div className="sf-checkout-shop-bar">
          <SellerBadge
            sellerType={shop?.sellerType ?? details[0]?.sellerType}
            short
          />
          <b>{shop?.shopName ?? details[0]?.merchantName ?? "源头店铺"}</b>
        </div>

        <div className="sf-checkout-lines">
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
              <div key={sel.listingId} className="sf-checkout-line">
                <ProductPhoto
                  listingId={sel.listingId}
                  imageId={imgs[0]}
                  category={d?.category}
                  title={d?.title ?? "采购商品"}
                  className="sf-checkout-thumb"
                />
                <div className="sf-checkout-line-info">
                  <b>{d?.title ?? quotedLine?.title ?? "采购商品"}</b>
                  <small>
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
                <div className="sf-checkout-line-amount">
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
        className="sf-commercial-disclosure-card"
        aria-label="交易主体与履约开票说明"
      >
        <div className="sf-commercial-disclosure-head">
          <SfIcon name="shield" size={15} />
          <b>交易主体与履约开票说明</b>
        </div>
        <dl className="sf-commercial-disclosure-list">
          <div>
            <dt>销售与收款主体</dt>
            <dd>
              <SellerBadge
                sellerType={commercialDisclosures.effectiveSellerType}
                short
              />
              <span>{commercialDisclosures.sellerAndPayeeText}</span>
            </dd>
          </div>
          <div>
            <dt>履约发货方</dt>
            <dd
              className={
                commercialDisclosures.mixedFulfillment ? "is-mixed-warn" : ""
              }
            >
              {commercialDisclosures.fulfillmentText}
            </dd>
          </div>
          <div>
            <dt>运费计价规则</dt>
            <dd>{commercialDisclosures.freightRuleText}</dd>
          </div>
          <div>
            <dt>发票开具规则</dt>
            <dd>{commercialDisclosures.invoiceRuleText}</dd>
          </div>
        </dl>
      </section>

      {cartChangeNotice && (
        <div className="sf-price-diff-banner" role="alert">
          <div className="sf-price-diff-title">
            <SfIcon name="spark" size={16} />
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
              <div className="sf-price-diff-grid">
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
                className="sf-btn sf-btn-ghost sf-btn-sm"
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
        <div className="sf-price-diff-banner" role="alert">
          <div className="sf-price-diff-title">
            <SfIcon name="spark" size={16} />
            <strong>
              应付总额由 ¥{formatYuan(priceDiffNotice.prevTotalCents)} 变更为 ¥
              {formatYuan(priceDiffNotice.nextTotalCents)}
              ，请核对后再次点击「确认新价并提交」
            </strong>
          </div>
          <div className="sf-price-diff-grid">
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
          className="sf-checkout-unknown-panel"
          data-testid="checkout-unknown-panel"
        >
          <div className="sf-checkout-unknown-head">
            <strong>订单提交结果待确认（已启用防重复下单保护）</strong>
            <span>
              为避免重复锁库存与重复下单，请先向服务端只读核对原幂等凭证状态。
            </span>
          </div>
          <div className="sf-checkout-unknown-actions">
            <button
              type="button"
              className="sf-btn sf-btn-buy-now"
              data-testid="checkout-verify-btn"
              disabled={verifyingPending || submitting}
              onClick={onVerifyPendingOrder}
            >
              {verifyingPending ? "核对中…" : "只读核对提交结果"}
            </button>
            {canReplayActiveHandle && pendingHandle.quoteId && (
              <button
                type="button"
                className="sf-btn sf-btn-ghost"
                data-testid="checkout-replay-btn"
                disabled={verifyingPending || submitting}
                onClick={onReplayActiveHandle}
              >
                按原结算单重试提交
              </button>
            )}
            <button
              type="button"
              className="sf-btn sf-btn-ghost"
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
          className="sf-inline-alert"
          role="alert"
          data-testid="checkout-quote-invalid-alert"
        >
          <div>
            <strong>{negotiatedQuoteFailure.message}</strong>
            <p>
              当前议价单已无法用于锁价下单，下方参考金额已回落为商品挂牌价。您可以关闭返回重新议价，或主动切换为按挂牌原价重新结算。
            </p>
          </div>
        </div>
      ) : (
        error && <div className="sf-inline-alert">{error}</div>
      )}

      <div className="sf-checkout-summary-bar">
        <div className="sf-summary-breakdown">
          <span>
            {quote
              ? "货款总额："
              : negotiatedQuoteFailure
                ? "挂牌参考货款："
                : "预计货款："}
            <b>¥{formatYuan(displayGoodsCents)}</b>
          </span>
          <span>
            运费：
            <b>
              {displayFreightCents === 0
                ? "¥0.00（包邮/免运费）"
                : `¥${formatYuan(displayFreightCents)}`}
            </b>
          </span>
        </div>

        <div className="sf-summary-submit">
          <div className="sf-payable-box">
            <span>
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
              className="sf-btn sf-btn-ghost"
              disabled={submitting || previewLoading}
              onClick={onClose}
            >
              关闭并返回
            </button>
          )}
          <button
            type="button"
            className="sf-btn sf-btn-buy-now sf-btn-submit-order"
            disabled={submitting || previewLoading || Boolean(pendingHandle) || deliveryConflict}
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
    </>
  );
}
