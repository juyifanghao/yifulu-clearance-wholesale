import { useMemo, useState } from "react";
import { Plus, Store } from "lucide-react";
import { PriceDisplay, ProductPhoto, SellerBadge } from "../StorefrontPrimitives";
import {
  conditionLabelOf,
  formatYuan,
  saleModeLabelOf,
} from "../storefrontFormat";
import type { CatalogItem } from "../storefrontTypes";
import {
  buildMultiSkuSpuSet,
  buildProductCardDisplayState,
} from "./catalogGridModel";

export function ProductCardGrid({
  items,
  multiSkuKeys,
  onSelectProduct,
  onOpenShop,
  onQuickAddToCart,
}: {
  items: CatalogItem[];
  multiSkuKeys?: Set<string>;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onOpenShop?: (merchantId: string) => void;
  onQuickAddToCart?: (item: CatalogItem) => Promise<void>;
}) {
  const [addingId, setAddingId] = useState("");

  const resolvedMultiSet = useMemo(
    () => multiSkuKeys ?? buildMultiSkuSpuSet(items),
    [items, multiSkuKeys],
  );

  return (
    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((item) => {
        const {
          imageId,
          unit,
          isClearance,
          isTakeAll,
          displayTiers,
          hasPickup,
          soldOut,
          insufficientForMoq,
          badgeLabel,
          isMultiSku,
        } = buildProductCardDisplayState(item, resolvedMultiSet);

        const rawFallbackId = isClearance
          ? item.disclosure?.images?.[0]
          : item.images?.[0];

        return (
          <article
            key={item.id}
            className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card transition-all hover:-translate-y-0.5 hover:border-brand-storefront-border hover:shadow-brand-hover ${
              soldOut ? "opacity-80" : ""
            }`}
            onClick={() => onSelectProduct(item)}
          >
            <div className="relative aspect-square w-full overflow-hidden bg-canvas-subtle">
              <ProductPhoto
                listingId={item.id}
                imageId={imageId}
                publicUrl={item.publicUrl}
                fallbackImageId={rawFallbackId}
                category={item.category}
                title={item.title}
                className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
              />
              <span
                className={`absolute top-2 left-2 rounded-md px-2 py-0.5 text-2xs font-bold text-white shadow-2xs ${
                  isClearance ? "bg-status-crimson" : "bg-brand-storefront"
                }`}
              >
                {isClearance ? saleModeLabelOf(item.saleMode) : "源头批发"}
              </span>

              {soldOut && (
                <span
                  className={`absolute inset-x-3 bottom-3 rounded-lg px-2.5 py-1.5 text-center text-caption font-bold text-white backdrop-blur-[2px] ${
                    insufficientForMoq ? "bg-amber-700/85" : "bg-slate-900/75"
                  }`}
                >
                  {badgeLabel}
                </span>
              )}

              {!soldOut && (
                <div className="absolute right-2 bottom-2 opacity-95 transition-opacity group-hover:opacity-100">
                  {isClearance ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-full bg-status-crimson px-3 py-1 text-caption font-bold text-white shadow-md hover:bg-rose-700"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectProduct(
                          item,
                          item.negotiable ? "bid" : undefined,
                        );
                      }}
                    >
                      {item.negotiable ? "去议价" : "立即抢购"}
                    </button>
                  ) : isMultiSku || !onQuickAddToCart ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-full bg-brand-storefront px-3 py-1 text-caption font-bold text-white shadow-md hover:bg-brand-storefront-hover"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectProduct(item);
                      }}
                    >
                      选规格
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={addingId === item.id}
                      className="inline-flex items-center gap-1 rounded-full bg-brand-storefront px-3 py-1 text-caption font-bold text-white shadow-md hover:bg-brand-storefront-hover disabled:opacity-60"
                      onClick={(event) => {
                        event.stopPropagation();
                        setAddingId(item.id);
                        void onQuickAddToCart(item).finally(() =>
                          setAddingId(""),
                        );
                      }}
                    >
                      <Plus size={12} strokeWidth={2.5} />
                      <span>
                        {addingId === item.id ? "加入中…" : "进货单"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-1 flex-col justify-between gap-2 p-3">
              <div className="space-y-2">
                <h3
                  className="line-clamp-2 min-h-[36px] text-console leading-[18px] font-medium text-ink-storefront"
                  title={item.title}
                >
                  <span className="mr-1 inline-block align-middle">
                    <SellerBadge sellerType={item.sellerType} short />
                  </span>
                  <span className="align-middle">{item.title}</span>
                </h3>

                {isClearance ? (
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <PriceDisplay
                        cents={item.priceCents}
                        suffix={isTakeAll ? "整批一口价" : `/${unit}`}
                        size="md"
                      />
                      {item.negotiable && (
                        <span className="rounded border border-rose-200 bg-status-crimson-soft px-1.5 py-0.5 text-2xs font-bold text-status-crimson">
                          可议价
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-caption text-ink-muted">
                      <span>{conditionLabelOf(item.disclosure?.condition)}</span>
                      {Array.isArray(item.assets) && item.assets.length > 1 ? (
                        <span>共 {item.assets.length} 项打包</span>
                      ) : (
                        <span>
                          现货 {item.available} {unit}
                        </span>
                      )}
                    </div>
                  </div>
                ) : displayTiers.length >= 2 ? (
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-brand-storefront-soft/70 px-2 py-1.5">
                    <div className="flex flex-col">
                      <b className="text-dense font-bold text-ink-secondary tabular-nums">
                        ¥{formatYuan(displayTiers[0].priceCents)}
                      </b>
                      <small className="text-2xs text-ink-muted">
                        {displayTiers[0].rangeLabel}
                      </small>
                    </div>
                    <div className="flex flex-col border-l border-brand-storefront-border/60 pl-1.5">
                      <PriceDisplay
                        cents={displayTiers[displayTiers.length - 1].priceCents}
                        size="sm"
                      />
                      <small className="text-2xs font-medium text-brand-storefront">
                        {displayTiers[displayTiers.length - 1].rangeLabel}
                      </small>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-baseline justify-between gap-1">
                    <PriceDisplay
                      cents={item.priceCents}
                      suffix={`/${unit}`}
                      size="md"
                    />
                    <span className="text-caption text-ink-muted">
                      {item.minOrderQty || 1}
                      {unit}起批
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap gap-1">
                  {hasPickup && (
                    <span className="rounded bg-status-success-soft px-1.5 py-0.5 text-2xs font-semibold text-status-success-emerald">
                      免费自提
                    </span>
                  )}
                  {!isClearance && Boolean(item.mixedGroupId) && (
                    <span className="rounded bg-brand-storefront-soft px-1.5 py-0.5 text-2xs font-semibold text-brand-storefront">
                      同店混批
                    </span>
                  )}
                  {!isClearance && isMultiSku && (
                    <span className="rounded bg-canvas-muted px-1.5 py-0.5 text-2xs font-medium text-ink-secondary">
                      多规格可选
                    </span>
                  )}
                  {!isClearance &&
                    !isMultiSku &&
                    displayTiers.length >= 2 &&
                    (item.minOrderQty ?? 0) > 0 && (
                      <span className="rounded bg-canvas-muted px-1.5 py-0.5 text-2xs font-medium text-ink-secondary">
                        {item.minOrderQty}
                        {unit}起批
                      </span>
                    )}
                  {isClearance && isTakeAll && (
                    <span className="rounded bg-status-crimson-soft px-1.5 py-0.5 text-2xs font-semibold text-status-crimson">
                      整批买断
                    </span>
                  )}
                </div>
              </div>

              <div className="border-t border-line/80 pt-2">
                {onOpenShop ? (
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-1.5 text-caption text-ink-muted transition-colors hover:text-brand-storefront"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenShop(item.merchantId);
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      <Store size={12} className="shrink-0" />
                      <span className="truncate">{item.merchantName}</span>
                    </span>
                    <span className="shrink-0 font-medium">进店 &gt;</span>
                  </button>
                ) : (
                  <div className="flex items-center justify-between text-caption text-ink-muted">
                    <span>
                      现货 {item.available} {unit}
                    </span>
                    <span>{hasPickup ? "支持自提/物流" : "现货速发"}</span>
                  </div>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
