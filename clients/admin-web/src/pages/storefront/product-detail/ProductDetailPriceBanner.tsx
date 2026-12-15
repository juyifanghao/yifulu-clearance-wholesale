import { Clock, Sparkles } from "lucide-react";
import { PriceDisplay, SellerBadge } from "../StorefrontPrimitives";
import {
  availabilityLabelOf,
  conditionLabelOf,
  formatClearanceDeadline,
  formatTierColumns,
  formatYuan,
  fulfillmentModeInfo,
  saleModeLabelOf,
  supportsPickup,
  supportsShipping,
} from "../storefrontFormat";
import type {
  CatalogDetail,
  PickupPointItem,
  WholesaleTierItem,
} from "../storefrontTypes";

interface ProductDetailPriceBannerProps {
  detail: CatalogDetail;
  isClearance: boolean;
  isTakeAll: boolean;
  isMultiSku: boolean;
  loading: boolean;
  unit: string;
  tierCols: ReturnType<typeof formatTierColumns>;
  matchedTier: WholesaleTierItem | null;
  mixedBanner: string;
  deadlineInfo: ReturnType<typeof formatClearanceDeadline>;
  onSelectTierThreshold: (threshold: number) => void;
}

export function ProductDetailPriceBanner({
  detail,
  isClearance,
  isTakeAll,
  isMultiSku,
  loading,
  unit,
  tierCols,
  matchedTier,
  mixedBanner,
  deadlineInfo,
  onSelectTierThreshold,
}: ProductDetailPriceBannerProps) {
  const stockBadgeTone =
    detail.availability === "SOLD_OUT"
      ? "bg-status-danger-soft text-status-danger"
      : detail.availability === "RESERVED"
        ? "bg-status-warning-soft text-status-warning-ink"
        : "bg-status-success-soft text-status-success-ink";
  const packagingHint =
    (detail.unitsPerPackage ?? 1) > 1
      ? [detail.packagingSpecText, detail.referenceBaseUnitPriceText]
          .filter(Boolean)
          .join(" · ")
      : "";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <SellerBadge sellerType={detail.sellerType} />
        <span
          className={`rounded px-2 py-0.5 text-2xs font-bold ${
            isClearance
              ? "bg-status-crimson-soft text-status-crimson"
              : "bg-brand-storefront-soft text-brand-storefront"
          }`}
        >
          {isClearance
            ? saleModeLabelOf(detail.saleMode)
            : isMultiSku
              ? "多规格源头批发"
              : "源头阶梯批发"}
        </span>
        <span
          className={`rounded px-2 py-0.5 text-2xs font-semibold ${stockBadgeTone}`}
        >
          {availabilityLabelOf(detail.availability)}
        </span>
        {loading && (
          <span className="rounded bg-canvas-muted px-2 py-0.5 text-2xs text-ink-muted">
            同步库存中…
          </span>
        )}
      </div>

      <h1 className="text-lg leading-snug font-bold text-ink-storefront sm:text-xl">
        {detail.title}
      </h1>

      {isClearance ? (
        <div className="space-y-2.5 rounded-xl border border-rose-200 bg-gradient-to-r from-status-crimson-soft to-rose-50/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-caption font-semibold text-status-crimson">
                {isTakeAll ? "整批打包一口价" : "尾货清仓单价"}
              </span>
              <PriceDisplay
                cents={detail.priceCents}
                suffix={isTakeAll ? "（含清单全部实物）" : ` / ${unit}`}
                size="xl"
              />
              {packagingHint && (
                <p
                  data-testid="detail-packaging-hint"
                  className="mt-1 text-caption font-medium text-ink-secondary"
                >
                  包装规格：{packagingHint}（按{unit}结算）
                </p>
              )}
            </div>
            {detail.negotiable && (
              <span className="rounded-full border border-rose-300 bg-white px-3 py-1 text-caption font-bold text-status-crimson">
                支持在线议价
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-rose-200/70 pt-2 text-caption text-ink-secondary">
            <span>成色：{conditionLabelOf(detail.disclosure?.condition)}</span>
            {detail.disclosure?.manufactureYear ? (
              <span>年份：{detail.disclosure.manufactureYear}年</span>
            ) : null}
            {detail.disclosure?.publicLocation ? (
              <span>所在仓：{detail.disclosure.publicLocation}</span>
            ) : null}
            {deadlineInfo && (
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold ${
                  deadlineInfo.urgent
                    ? "bg-status-danger-soft text-status-danger"
                    : "bg-white/80 text-ink-secondary"
                }`}
              >
                <Clock size={12} />
                截止日期：{deadlineInfo.dateText}
                {deadlineInfo.remainText
                  ? `（${deadlineInfo.remainText}）`
                  : ""}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border border-brand-storefront-border bg-gradient-to-r from-brand-storefront-soft to-[#fff9f5] p-3.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {tierCols.map((col) => {
              const active =
                !isMultiSku && matchedTier?.threshold === col.threshold;
              return (
                <button
                  key={col.threshold}
                  type="button"
                  className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors ${
                    active
                      ? "border-brand-storefront bg-surface shadow-xs"
                      : "border-transparent bg-surface/70 hover:border-brand-storefront-border hover:bg-surface"
                  }`}
                  onClick={() => onSelectTierThreshold(col.clickQty)}
                >
                  <PriceDisplay cents={col.priceCents} size="lg" />
                  <span className="mt-0.5 text-caption text-ink-muted">
                    {col.rangeLabel}
                    {!isMultiSku ? " · 点击选用" : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {packagingHint && (
            <div className="flex flex-wrap items-center gap-2 border-t border-brand-storefront-border/60 pt-2 text-caption">
              <span
                data-testid="detail-packaging-hint"
                className="rounded bg-white/90 px-2 py-0.5 font-medium text-ink-secondary"
              >
                包装规格：{packagingHint}（按{unit}结算）
              </span>
            </div>
          )}
          {mixedBanner && (
            <div className="flex items-center gap-1.5 border-t border-brand-storefront-border/60 pt-2 text-caption font-semibold text-brand-storefront">
              <Sparkles size={13} />
              <span>{mixedBanner}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ProductDetailDeliveryRow({
  detail,
  pickupStores,
}: {
  detail: CatalogDetail;
  pickupStores: PickupPointItem[];
}) {
  const fp = detail.freightPolicy;
  const resolveShippingFreightLabel = (): string => {
    if (fp?.mode === "FREIGHT_COLLECT") {
      const range =
        typeof fp.estimatedMinCents === "number" &&
        typeof fp.estimatedMaxCents === "number"
          ? `，预估 ¥${formatYuan(fp.estimatedMinCents)}~¥${formatYuan(fp.estimatedMaxCents)}`
          : typeof fp.estimatedMinCents === "number"
            ? `，预估 ¥${formatYuan(fp.estimatedMinCents)} 起`
            : "";
      return `专线运费到付（非包邮${range}）`;
    }
    if (fp?.mode === "NEGOTIATED_FREIGHT") {
      return "大宗协商运费（下单锁库待商家核定）";
    }
    if (fp?.mode === "FREE") {
      return "快递物流（包邮）";
    }
    if (fp?.mode === "PER_UNIT" || fp?.mode === "BY_WEIGHT") {
      const baseFee = fp.firstFeeCents ?? detail.deliveryFeeCents ?? 0;
      return `快递物流（按量/按重计费，首费 ¥${formatYuan(baseFee)} 起）`;
    }
    const fee = fp?.fixedFeeCents ?? detail.deliveryFeeCents ?? 0;
    return `快递物流（${fee > 0 ? `运费 ¥${formatYuan(fee)}` : "包邮"}）`;
  };

  return (
    <div className="flex flex-wrap items-center gap-3 text-dense">
      <span className="w-16 shrink-0 font-medium text-ink-muted">配送方式</span>
      <div className="flex flex-wrap items-center gap-2 text-ink-secondary">
        {supportsShipping(detail) && (
          <span
            className={`rounded px-2 py-0.5 text-2xs font-bold ${
              detail.fulfillmentMode === "SUPPLIER_DROPSHIP"
                ? "bg-purple-50 text-status-purple"
                : "bg-status-info-soft text-status-info"
            }`}
          >
            {fulfillmentModeInfo(detail.fulfillmentMode).badge}
          </span>
        )}
        {supportsShipping(detail) && (
          <span data-testid="detail-freight-label">
            {resolveShippingFreightLabel()}
          </span>
        )}
        {supportsPickup(detail) && (
          <span className="rounded bg-status-success-soft px-2 py-0.5 text-caption font-semibold text-status-success-emerald">
            {pickupStores.length > 0
              ? `${pickupStores.length} 家自提门店免运费`
              : "支持门店免费自提"}
          </span>
        )}
      </div>
    </div>
  );
}
