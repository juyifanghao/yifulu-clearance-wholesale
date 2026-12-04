import type { CatalogDetail } from "../storefrontTypes";
import { formatYuan } from "../storefrontFormat";
import { PriceDisplay, SfIcon } from "../StorefrontIcons";
import type { ProductDetailMatrixSummary } from "./productDetailMatrix";

interface ProductDetailActionBarProps {
  detail: Pick<CatalogDetail, "available" | "mixedPolicy" | "negotiable">;
  isClearance: boolean;
  isMultiSku: boolean;
  unit: string;
  activeUnitCents: number;
  estTotalCents: number;
  matrixSummary: ProductDetailMatrixSummary;
  inlineError: string;
  qtyValidationMsg: string;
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
  cartBusy,
  onBuyNow,
  onAddCart,
  onOpenBid,
  onOpenVisit,
}: ProductDetailActionBarProps) {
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

      {(inlineError || qtyValidationMsg) && (
        <div className="sf-inline-alert">{inlineError || qtyValidationMsg}</div>
      )}

      <div className="sf-detail-cta-row">
        <button
          type="button"
          className="sf-btn sf-btn-buy-now"
          disabled={
            isMultiSku
              ? matrixSummary.selectedSkuCount === 0
              : detail.available <= 0 || Boolean(qtyValidationMsg)
          }
          onClick={onBuyNow}
        >
          立即订购
        </button>

        {!isClearance && (
          <button
            type="button"
            className="sf-btn sf-btn-add-cart"
            disabled={
              cartBusy ||
              (isMultiSku
                ? matrixSummary.selectedSkuCount === 0
                : detail.available <= 0 || Boolean(qtyValidationMsg))
            }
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
            onClick={onOpenVisit}
          >
            <SfIcon name="calendar" size={17} />
            预约看货
          </button>
        )}
      </div>
    </>
  );
}
