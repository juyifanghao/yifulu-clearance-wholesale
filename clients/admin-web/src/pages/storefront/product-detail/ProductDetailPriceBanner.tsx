import type {
  CatalogDetail,
  PickupPointItem,
  WholesaleTierItem,
} from "../storefrontTypes";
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
import { PriceDisplay, SellerBadge, SfIcon } from "../StorefrontIcons";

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
  const stockPillMod =
    detail.availability === "SOLD_OUT"
      ? " is-sold-out"
      : detail.availability === "RESERVED"
        ? " is-reserved"
        : "";

  return (
    <>
      <div className="sf-detail-badges">
        <SellerBadge sellerType={detail.sellerType} />
        <span
          className={`sf-scene-pill ${isClearance ? "is-clearance" : "is-wholesale"}`}
        >
          {isClearance
            ? saleModeLabelOf(detail.saleMode)
            : isMultiSku
              ? "多规格源头批发"
              : "源头阶梯批发"}
        </span>
        <span className={`sf-stock-pill${stockPillMod}`}>
          {availabilityLabelOf(detail.availability)}
        </span>
        {loading && <span className="sf-syncing-pill">同步库存中…</span>}
      </div>

      <h1 className="sf-detail-title">{detail.title}</h1>

      {isClearance ? (
        <div className="sf-tier-banner sf-tier-banner-clearance">
          <div className="sf-clearance-price-row">
            <div>
              <span className="sf-tier-label">
                {isTakeAll ? "整批打包一口价" : "尾货清仓单价"}
              </span>
              <PriceDisplay
                cents={detail.priceCents}
                suffix={isTakeAll ? "（含清单全部实物）" : ` / ${unit}`}
                size="xl"
              />
            </div>
            {detail.negotiable && (
              <span className="sf-clearance-neg-badge">支持在线议价</span>
            )}
          </div>
          <div className="sf-clearance-meta-strip">
            <span>成色：{conditionLabelOf(detail.disclosure?.condition)}</span>
            {detail.disclosure?.manufactureYear ? (
              <span>年份：{detail.disclosure.manufactureYear}年</span>
            ) : null}
            {detail.disclosure?.publicLocation ? (
              <span>所在仓：{detail.disclosure.publicLocation}</span>
            ) : null}
            {deadlineInfo && (
              <span
                className={`sf-deadline-chip ${deadlineInfo.urgent ? "is-urgent" : ""}`}
              >
                <SfIcon name="clock" size={13} />
                截止日期：{deadlineInfo.dateText}
                {deadlineInfo.remainText
                  ? `（${deadlineInfo.remainText}）`
                  : ""}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="sf-tier-banner">
          <div className="sf-tier-columns">
            {tierCols.map((col) => {
              const active =
                !isMultiSku && matchedTier?.threshold === col.threshold;
              return (
                <button
                  key={col.threshold}
                  type="button"
                  className={`sf-tier-col sf-tier-col-btn ${active ? "is-active" : ""}`}
                  onClick={() => onSelectTierThreshold(col.clickQty)}
                >
                  <PriceDisplay cents={col.priceCents} size="lg" />
                  <span>
                    {col.rangeLabel}
                    {!isMultiSku ? " · 点击选用" : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {mixedBanner && (
            <div className="sf-mixed-banner">
              <SfIcon name="spark" size={14} />
              <span>{mixedBanner}</span>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function ProductDetailDeliveryRow({
  detail,
  pickupStores,
}: {
  detail: CatalogDetail;
  pickupStores: PickupPointItem[];
}) {
  return (
    <div className="sf-meta-row">
      <span className="sf-meta-label">配送方式</span>
      <div className="sf-meta-val">
        {supportsShipping(detail) && (
          <span
            className={`sf-fulfill-pill ${detail.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-dropship" : "is-warehouse"}`}
          >
            {fulfillmentModeInfo(detail.fulfillmentMode).badge}
          </span>
        )}
        {supportsShipping(detail) && (
          <span>
            快递物流（
            {(detail.deliveryFeeCents ?? 0) > 0
              ? `运费 ¥${formatYuan(detail.deliveryFeeCents)}`
              : "包邮"}
            ）
          </span>
        )}
        {supportsPickup(detail) && (
          <span className="sf-pickup-highlight">
            {pickupStores.length > 0
              ? `${pickupStores.length} 家自提门店免运费`
              : "支持门店免费自提"}
          </span>
        )}
      </div>
    </div>
  );
}
