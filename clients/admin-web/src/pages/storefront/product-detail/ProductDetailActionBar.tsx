import { Calendar, Gavel, ShoppingCart } from "lucide-react";
import {
  PriceDisplay,
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_ADD_CART,
  SF_BTN_BUY_NOW,
  SF_BTN_LG,
} from "../StorefrontPrimitives";
import { formatYuan } from "../storefrontFormat";
import type { CatalogDetail } from "../storefrontTypes";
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
  loadError?: string;
  onRetryLoadDetail?: () => void;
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
  loadError,
  onRetryLoadDetail,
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
    <div className="space-y-3 border-t border-line pt-3.5">
      {isMultiSku ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas-subtle px-4 py-2.5 text-dense">
          <div className="flex flex-col gap-0.5">
            <span>
              已选 <b>{matrixSummary.selectedSkuCount}</b> 款规格 · 共{" "}
              <b>{matrixSummary.totalQty}</b> {unit}
            </span>
            {detail.mixedPolicy?.enabled && matrixSummary.inPolicyCount > 0 && (
              <small
                className={
                  matrixSummary.mixSatisfied
                    ? "text-caption font-semibold text-status-success"
                    : "text-caption text-brand-storefront"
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
          <div className="flex items-baseline gap-1.5">
            <span className="text-ink-muted">预计货款：</span>
            <PriceDisplay cents={matrixSummary.totalCents} size="lg" />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas-subtle px-4 py-2.5 text-dense">
          <div>
            <span className="text-ink-muted">当前单价：</span>
            <b className="font-bold text-ink-storefront">
              ¥{formatYuan(activeUnitCents)}
            </b>
            <small className="text-ink-muted">/{unit}</small>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-ink-muted">预计货款：</span>
            <PriceDisplay cents={estTotalCents} size="lg" />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={`${SF_BTN_BUY_NOW} flex-1 sm:flex-none sm:min-w-[168px]`}
          disabled={buyNowDisabled}
          onClick={onBuyNow}
        >
          立即订购
        </button>

        {!isClearance && (
          <button
            type="button"
            className={`${SF_BTN_ADD_CART} flex-1 sm:flex-none sm:min-w-[168px]`}
            disabled={addCartDisabled}
            onClick={onAddCart}
          >
            <ShoppingCart size={17} />
            {cartBusy ? "正在加入…" : "加入进货单"}
          </button>
        )}

        {isClearance && detail.negotiable && (
          <button
            type="button"
            className={SF_BTN_ADD_CART}
            disabled={clearanceUnavailable}
            title={clearanceUnavailableTitle}
            onClick={onOpenBid}
          >
            <Gavel size={16} />
            在线议价
          </button>
        )}

        {isClearance && (
          <button
            type="button"
            className={`${SF_BTN_LG} border border-line-strong bg-surface text-ink-storefront hover:border-brand-storefront hover:text-brand-storefront`}
            disabled={clearanceUnavailable}
            title={clearanceUnavailableTitle}
            onClick={onOpenVisit}
          >
            <Calendar size={16} />
            预约看货
          </button>
        )}
      </div>

      {alertMessage ? (
        <div
          className={`${SF_ALERT_ERROR} flex flex-wrap items-center justify-between gap-2`}
          role="alert"
        >
          <span>{alertMessage}</span>
          {loadError && onRetryLoadDetail ? (
            <button
              type="button"
              className="shrink-0 rounded-md border border-status-danger/40 bg-surface px-2.5 py-1 text-caption font-semibold text-status-danger hover:bg-red-50"
              onClick={onRetryLoadDetail}
            >
              重新加载
            </button>
          ) : null}
        </div>
      ) : waiveCartHint ? (
        <div className={SF_ALERT_NOTICE} role="status">
          {waiveCartHint}
        </div>
      ) : null}
    </div>
  );
}
