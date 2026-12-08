import type { CatalogDetail } from "../storefrontTypes";
import { formatYuan } from "../storefrontFormat";
import { PriceDisplay, SfIcon } from "../StorefrontIcons";
import type { ProductDetailMatrixSummary } from "./productDetailMatrix";

interface ProductDetailActionBarProps {
  detail: Pick<
    CatalogDetail,
    "available" | "availability" | "mixedPolicy" | "negotiable"
  >;
  isClearance: boolean;
  isMultiSku: boolean;
  unit: string;
  activeUnitCents: number;
  estTotalCents: number;
  matrixSummary: ProductDetailMatrixSummary;
  inlineError: string;
  qtyValidationMsg: string;
  waiveCartHint?: string;
  canBuyNowSingle?: boolean;
  canAddCartSingle?: boolean;
  cartBusy: boolean;
  onBuyNow: () => void;
  onAddCart: () => void;
  onOpenBid: () => void;
  onOpenVisit: () => void;
}

export function ProductDetailActionBar({
  detail,
  isClearance,
  isMultiSku,
  unit,
  activeUnitCents,
  estTotalCents,
  matrixSummary,
  inlineError,
  qtyValidationMsg,
  waiveCartHint,
  canBuyNowSingle,
  canAddCartSingle,
  cartBusy,
  onBuyNow,
  onAddCart,
  onOpenBid,
  onOpenVisit,
}: ProductDetailActionBarProps) {
  const clearanceUnavailable = isClearance && detail.available <= 0;
  const clearanceUnavailableTitle = clearanceUnavailable
    ? detail.availability === "RESERVED"
      ? "该批次已被预订，暂不可议价或预约看货"
      : "该清仓货源已售罄，暂不可议价或预约看货"
    : undefined;
  const buyNowDisabled = isMultiSku
    ? matrixSummary.selectedSkuCount === 0
    : !(canBuyNowSingle ?? (detail.available > 0 && !qtyValidationMsg));
  const addCartDisabled =
    cartBusy ||
    (isMultiSku
      ? matrixSummary.selectedSkuCount === 0
      : !(canAddCartSingle ?? (detail.available > 0 && !qtyValidationMsg)));
  const alertMessage = inlineError || qtyValidationMsg;

  return (
    <>
      {isMultiSku ? (
        <div className="sf-live-calc-bar sf-batch-summary-bar">
          <div className="sf-batch-summary-stats">
            <span>
              已选 <b>{matrixSummary.selectedSkuCount}</b> 款规格 · 共{" "}
              <b>{matrixSummary.totalQty}</b> {unit}
            </span>
            {detail.mixedPolicy?.enabled && matrixSummary.inPolicyCount > 0 && (
              <small
                className={
                  matrixSummary.mixSatisfied
                    ? "sf-mix-tag-ok"
                    : "sf-mix-tag-pending"
                }
              >
                {matrixSummary.unitConflict
                  ? `混批单位不一致（规则要求：${detail.mixedPolicy.quantityUnit || unit}）`
                  : matrixSummary.mixSatisfied
                    ? "已满混批门槛"
                    : "可先加入进货单与本店其他商品凑混批"}
              </small>
            )}
          </div>
          <div className="sf-batch-summary-total">
            <span>预计货款：</span>
            <PriceDisplay cents={matrixSummary.totalCents} size="lg" />
          </div>
        </div>
      ) : (
        <div className="sf-live-calc-bar">
          <div>
            <span>当前单价：</span>
            <b>¥{formatYuan(activeUnitCents)}</b>
            <small>/{unit}</small>
          </div>
          <div>
            <span>预计货款：</span>
            <PriceDisplay cents={estTotalCents} size="lg" />
          </div>
        </div>
      )}

      <div className="sf-detail-cta-row">
        <button
          type="button"
          className="sf-btn sf-btn-buy-now"
          disabled={buyNowDisabled}
          onClick={onBuyNow}
        >
          立即订购
        </button>

        {!isClearance && (
          <button
            type="button"
            className="sf-btn sf-btn-add-cart"
            disabled={addCartDisabled}
            onClick={onAddCart}
          >
            <SfIcon name="cart" size={18} />
            {cartBusy ? "正在加入…" : "加入进货单"}
          </button>
        )}

        {isClearance && detail.negotiable && (
          <button
            type="button"
            className="sf-btn sf-btn-add-cart"
            disabled={clearanceUnavailable}
            title={clearanceUnavailableTitle}
            onClick={onOpenBid}
          >
            <SfIcon name="gavel" size={17} />
            在线议价
          </button>
        )}

        {isClearance && (
          <button
            type="button"
            className="sf-btn sf-btn-outline"
            disabled={clearanceUnavailable}
            title={clearanceUnavailableTitle}
            onClick={onOpenVisit}
          >
            <SfIcon name="calendar" size={17} />
            预约看货
          </button>
        )}
      </div>

      {alertMessage ? (
        <div className="sf-inline-alert" role="alert">
          {alertMessage}
        </div>
      ) : waiveCartHint ? (
        <div className="sf-inline-notice" role="status">
          {waiveCartHint}
        </div>
      ) : null}
    </>
  );
}
