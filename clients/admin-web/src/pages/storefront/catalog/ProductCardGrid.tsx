import { memo, useMemo, useState } from "react";
import { Handshake, ShoppingCart, Star, Store } from "lucide-react";
import { formatStorefrontYuan } from "../../../domain/money";
import { resolveCatalogItemSellability } from "../app/storefrontCatalogRules";
import { StorefrontLink } from "../StorefrontLink";
import { PriceDisplay, ProductPhoto } from "../StorefrontPrimitives";
import {
  buildStorefrontProductPath,
  buildStorefrontShopPath,
} from "../storefrontRouting";
import {
  catalogImageIds,
  conditionLabelOf,
  formatStorefrontDisplayTitle,
  isWholesaleMoqWaivable,
  itemUnitLabel,
  lowerWholesaleTierOf,
  minPurchaseTotalCentsOf,
  moqUnitPriceCentsOf,
  supportsPickup,
} from "../storefrontFormat";
import type { CatalogItem } from "../storefrontTypes";
import { buildMultiSkuSpuSet } from "./catalogGridModel";

function resolveCompactCornerBadge(item: CatalogItem): {
  label: string;
  className: string;
} {
  if (item.scene === "CLEARANCE") {
    return {
      label: item.saleMode === "TAKE_ALL" ? "尾货特卖" : "企业清仓",
      className: "bg-status-crimson/92 text-white",
    };
  }
  if (item.sellerType === "SELF_OPERATED") {
    return {
      label: "源头直采",
      className: "bg-brand-storefront/90 text-white",
    };
  }
  if (item.sellerType === "FACTORY") {
    return {
      label: "源头厂货",
      className: "bg-brand-storefront-accent/90 text-white",
    };
  }
  if (item.category === "PACKAGING") {
    return {
      label: "爆款耗材",
      className: "bg-status-warning-orange/90 text-white",
    };
  }
  return {
    label: "源头批发",
    className: "bg-brand-storefront-accent/90 text-white",
  };
}

export const ProductCardGrid = memo(function ProductCardGrid({
  items,
  multiSkuKeys,
  favoriteIds,
  onSelectProduct,
  onOpenShop,
  onQuickAddToCart,
  onToggleFavorite,
}: {
  items: CatalogItem[];
  multiSkuKeys?: Set<string>;
  favoriteIds?: Set<string>;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onOpenShop?: (merchantId: string) => void;
  onQuickAddToCart?: (item: CatalogItem) => Promise<void>;
  onToggleFavorite?: (item: CatalogItem) => void;
}) {
  const [addingId, setAddingId] = useState<string | null>(null);
  const resolvedMultiSet = useMemo(
    () => multiSkuKeys ?? buildMultiSkuSpuSet(items),
    [items, multiSkuKeys],
  );

  return (
    <div
      data-testid="storefront-product-grid"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
    >
      {items.map((item) => {
        const isWholesale = item.scene === "WHOLESALE";
        const sellability = resolveCatalogItemSellability(item);
        const displayPrice = moqUnitPriceCentsOf(item);
        const minPurchaseTotal = minPurchaseTotalCentsOf(item);
        const lowerTier = lowerWholesaleTierOf(item);
        const moqWaivable = isWholesaleMoqWaivable(item);
        const hasMixedSupport = Boolean(
          item.supportsMixedBatch ??
            (isWholesale && (item.mixedPolicy?.enabled || moqWaivable)),
        );
        const freightModeTag =
          item.freightPolicy?.mode === "FREIGHT_COLLECT"
            ? "专线到付"
            : item.freightPolicy?.mode === "NEGOTIATED_FREIGHT"
              ? "协商运费"
              : "";
        const hasMultiUnitPackaging =
          (item.unitsPerPackage ?? 1) > 1 &&
          Boolean(item.packagingSpecText || item.referenceBaseUnitPriceText);
        const packagingHint = [
          item.packagingSpecText,
          item.referenceBaseUnitPriceText,
        ]
          .filter(Boolean)
          .join(" · ");
        const unit = itemUnitLabel(item);
        const moq = Math.max(1, item.minOrderQty ?? 1);
        const hasPickup = supportsPickup(item);
        const hasMultiSku =
          isWholesale &&
          Boolean(item.spuId) &&
          resolvedMultiSet.has(`${item.merchantId}:${item.spuId}`);
        const condText = conditionLabelOf(item.disclosure?.condition);
        const cornerBadge = resolveCompactCornerBadge(item);
        const isFavorited = Boolean(favoriteIds?.has(item.id));
        const imageId = catalogImageIds(item)[0];
        const productPath = buildStorefrontProductPath(item.id);
        const displayTitle = formatStorefrontDisplayTitle(item.title, {
          stripSelfOperatedPrefix: item.sellerType === "SELF_OPERATED",
        });
        const fulfillmentBadge =
          item.fulfillmentMode === "SUPPLIER_DROPSHIP"
            ? { label: "厂家代发", className: "bg-indigo-50 text-indigo-700" }
            : item.fulfillmentMode === "COMPANY_WAREHOUSE" ||
                (!item.fulfillmentMode && item.sellerType === "SELF_OPERATED")
              ? {
                  label: "自营仓现货",
                  className: "bg-emerald-50 text-emerald-700",
                }
              : null;
        const flawHotspotCount = !isWholesale
          ? (item.disclosure?.flawHotspots?.length ?? 0)
          : 0;
        const stockText =
          !sellability.soldOut && item.available > 0
            ? !isWholesale && item.saleMode === "TAKE_ALL" && item.available === 1
              ? "仅剩 1 整批"
              : `现货 ${item.available} ${unit}`
            : "";

        const secondaryTags: Array<{
          key: string;
          label: string;
          className: string;
        }> = [];
        if (fulfillmentBadge) {
          secondaryTags.push({
            key: "fulfillment",
            label: fulfillmentBadge.label,
            className: fulfillmentBadge.className,
          });
        }
        if (flawHotspotCount > 0) {
          secondaryTags.push({
            key: "flaw-hotspots",
            label: `${flawHotspotCount}处实拍打点`,
            className: "bg-status-crimson-soft text-status-crimson",
          });
        }
        if (freightModeTag) {
          secondaryTags.push({
            key: "freight",
            label: freightModeTag,
            className: "bg-status-warning-bg text-status-warning-ink",
          });
        }
        if (lowerTier) {
          secondaryTags.push({
            key: "lower-tier",
            label: `满${lowerTier.threshold}${unit} ¥${formatStorefrontYuan(lowerTier.unitPriceCents)}`,
            className: "bg-brand-storefront-soft text-brand-storefront-deep",
          });
        }
        if (hasMixedSupport) {
          secondaryTags.push({
            key: "mixed",
            label: "支持混批",
            className: "bg-brand-storefront-soft text-brand-storefront-deep",
          });
        }
        if (isWholesale && hasPickup && moq > 1) {
          secondaryTags.push({
            key: "pickup",
            label: "自提免邮",
            className: "bg-brand-storefront-soft text-brand-storefront-deep",
          });
        }
        if (!isWholesale && item.negotiable) {
          secondaryTags.push({
            key: "negotiable",
            label: "可议价",
            className: "bg-brand-storefront-soft text-brand-storefront-deep",
          });
        }
        const visibleTags = secondaryTags.slice(0, 3);

        const subHighlight = isWholesale
          ? moq > 1
            ? moqWaivable
              ? `${moq}${unit}起批`
              : `${moq}${unit}起批 · 最低 ¥${formatStorefrontYuan(minPurchaseTotal)}`
            : hasPickup
              ? `1${unit}起购 · 到店自提免运费`
              : `1${unit}起购`
          : hasPickup
            ? "到店自提免运费"
            : item.negotiable
              ? "支持在线议价看货"
              : condText
                ? `${condText}实拍`
                : "企业清仓直出";

        return (
          <article
            key={item.id}
            className={`group flex flex-col overflow-hidden rounded-xl border border-[#eceef2] bg-white shadow-[0_2px_8px_rgba(15,23,42,0.04)] transition-all duration-200 ${
              sellability.soldOut
                ? "opacity-70 grayscale-[30%]"
                : "hover:-translate-y-0.5 hover:border-brand-storefront-border hover:shadow-[0_10px_24px_rgba(255,80,0,0.10)]"
            }`}
          >
            {/* ⑥ 明亮干净主图区 + 克制小角标 + 收藏星标 */}
            <div className="relative aspect-square w-full overflow-hidden border-b border-[#f3f4f6] bg-[#f8f9fb]">
              <StorefrontLink
                to={productPath}
                aria-label={`查看 ${item.title}`}
                className="block h-full w-full text-left"
                onPlainClick={() => onSelectProduct(item)}
              >
                <ProductPhoto
                  listingId={item.id}
                  imageId={imageId}
                  publicUrl={item.publicUrl}
                  category={item.category}
                  title={item.title}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              </StorefrontLink>

              {/* 左上角克制小角标（不遮挡主体） */}
              <span
                className={`pointer-events-none absolute top-2 left-2 rounded px-1.5 py-0.5 text-[10px] leading-tight font-bold shadow-2xs ${cornerBadge.className}`}
              >
                {cornerBadge.label}
              </span>

              {/* 右上角收藏星标 */}
              {onToggleFavorite && (
                <button
                  type="button"
                  aria-label={
                    isFavorited ? `取消收藏 ${item.title}` : `收藏 ${item.title}`
                  }
                  className={`absolute top-2 right-2 inline-flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-xs transition-all ${
                    isFavorited
                      ? "border-brand-storefront-border bg-white/95 text-brand-storefront shadow-xs"
                      : "border-black/5 bg-white/80 text-ink-muted opacity-75 sm:opacity-65 group-hover:opacity-100 hover:bg-white hover:text-brand-storefront"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(item);
                  }}
                >
                  <Star size={13} fill={isFavorited ? "currentColor" : "none"} />
                </button>
              )}

              {sellability.unpurchasable && (
                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/60 py-1 text-center text-caption font-semibold text-white">
                  {sellability.badgeLabel}
                </span>
              )}
            </div>

            {/* 底部清晰层级：完整品名 + 醒目批价 + 起批量/库存与履约标签 */}
            <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
              <div className="space-y-1.5">
                <StorefrontLink
                  to={productPath}
                  title={item.title}
                  className="line-clamp-2 min-h-[36px] w-full text-left text-[13px] leading-[18px] font-medium text-ink-storefront transition-colors group-hover:text-brand-storefront"
                  onPlainClick={() => onSelectProduct(item)}
                >
                  {displayTitle}
                </StorefrontLink>

                <div className="flex items-baseline justify-between gap-1">
                  <PriceDisplay
                    cents={displayPrice}
                    size="md"
                    suffix={`/${unit}`}
                  />
                  {hasMultiSku && (
                    <span className="shrink-0 whitespace-nowrap rounded bg-brand-storefront-soft px-1.5 py-0.5 text-[10px] font-medium text-brand-storefront-hover">
                      多规格
                    </span>
                  )}
                </div>

                {hasMultiUnitPackaging && packagingHint && (
                  <p
                    title={packagingHint}
                    data-testid="product-card-packaging"
                    className="truncate rounded bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary"
                  >
                    {packagingHint}
                  </p>
                )}

                <div className="flex items-center justify-between gap-1.5 text-[11px] leading-tight text-ink-muted">
                  <span className="min-w-0 truncate">{subHighlight}</span>
                  {stockText && (
                    <span
                      data-testid="product-card-stock"
                      className="shrink-0 whitespace-nowrap font-medium text-ink-secondary tabular-nums"
                    >
                      {stockText}
                    </span>
                  )}
                </div>

                {/* 单行定高优先标签条（最多 3 枚，确保同行卡片严格等高） */}
                <div
                  data-testid="product-card-tags"
                  className="flex h-[20px] items-center gap-1 overflow-hidden whitespace-nowrap"
                >
                  {visibleTags.map((tag) => (
                    <span
                      key={tag.key}
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium ${tag.className}`}
                    >
                      {tag.label}
                    </span>
                  ))}
                </div>
              </div>

              {/* 商家入口 + 轻量快捷操作 */}
              <div className="flex items-center justify-between gap-1.5 border-t border-[#f3f4f6] pt-2">
                {onOpenShop ? (
                  <StorefrontLink
                    to={buildStorefrontShopPath(item.merchantId)}
                    title={item.merchantName}
                    className="inline-flex min-w-0 flex-1 items-center gap-1 text-[11px] text-ink-muted transition-colors hover:text-brand-storefront"
                    onPlainClick={() => onOpenShop(item.merchantId)}
                  >
                    <Store size={11} className="shrink-0" />
                    <span className="truncate">{item.merchantName}</span>
                  </StorefrontLink>
                ) : (
                  <span
                    title={item.merchantName}
                    className="inline-flex min-w-0 flex-1 items-center gap-1 text-[11px] text-ink-muted"
                  >
                    <Store size={11} className="shrink-0" />
                    <span className="truncate">{item.merchantName}</span>
                  </span>
                )}

                {isWholesale && onQuickAddToCart ? (
                  <button
                    type="button"
                    disabled={sellability.unpurchasable || addingId === item.id}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-[11px] font-semibold text-brand-storefront transition-colors hover:bg-brand-storefront hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                    onClick={() => {
                      if (hasMultiSku) {
                        onSelectProduct(item);
                        return;
                      }
                      setAddingId(item.id);
                      void onQuickAddToCart(item).finally(() =>
                        setAddingId(null),
                      );
                    }}
                  >
                    <ShoppingCart size={11} />
                    {addingId === item.id
                      ? "加入中"
                      : hasMultiSku
                        ? "选规格"
                        : "进货单"}
                  </button>
                ) : !isWholesale ? (
                  <button
                    type="button"
                    disabled={sellability.unpurchasable}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-rose-200 bg-status-crimson-soft px-2 py-0.5 text-[11px] font-semibold text-status-crimson transition-colors hover:bg-status-crimson hover:text-white disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                    onClick={() =>
                      onSelectProduct(item, item.negotiable ? "bid" : undefined)
                    }
                  >
                    <Handshake size={11} />
                    {sellability.soldOut
                      ? "已售罄"
                      : item.negotiable
                        ? "议价"
                        : "看货"}
                  </button>
                ) : null}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
});
