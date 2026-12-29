import { Footprints, Star, Trash2 } from "lucide-react";
import { StorefrontLink } from "./StorefrontLink";
import {
  PriceDisplay,
  ProductPhoto,
  SF_BTN_GHOST_SM,
  StorefrontDialog,
} from "./StorefrontPrimitives";
import { catalogImageIds, itemUnitLabel, moqUnitPriceCentsOf } from "./storefrontFormat";
import { buildStorefrontProductPath } from "./storefrontRouting";
import type { CatalogItem } from "./storefrontTypes";

export type BuyerQuickListMode = "favorites" | "footprints";

export function BuyerQuickListModal({
  open,
  mode,
  items,
  loading = false,
  staleCount = 0,
  onClearStale,
  onClose,
  onSelectProduct,
  onRemoveFavorite,
  onClearFootprints,
}: {
  open: boolean;
  mode: BuyerQuickListMode;
  items: CatalogItem[];
  loading?: boolean;
  staleCount?: number;
  onClearStale?: () => void;
  onClose: () => void;
  onSelectProduct: (item: CatalogItem) => void;
  onRemoveFavorite: (listingId: string) => void;
  onClearFootprints: () => void;
}) {
  const isFav = mode === "favorites";
  const dialogTitle = isFav
    ? `我的收藏（${items.length}）`
    : `最近浏览足迹（${items.length}）`;

  return (
    <StorefrontDialog
      open={open}
      onClose={onClose}
      ariaLabel={dialogTitle}
      title={dialogTitle}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-3">
        {isFav && staleCount > 0 && (
          <div
            data-testid="stale-favorites-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-caption text-amber-900"
          >
            <span>有 {staleCount} 件收藏商品已下架或失效</span>
            {onClearStale && (
              <button
                type="button"
                className={`${SF_BTN_GHOST_SM} text-status-danger hover:bg-status-danger-soft`}
                onClick={onClearStale}
              >
                <Trash2 size={12} />
                一键清理失效收藏
              </button>
            )}
          </div>
        )}

        {!isFav && items.length > 0 && (
          <div className="flex justify-end text-caption text-ink-muted">
            <button
              type="button"
              className={`${SF_BTN_GHOST_SM} text-status-danger hover:bg-status-danger-soft`}
              onClick={onClearFootprints}
            >
              <Trash2 size={12} />
              清空足迹
            </button>
          </div>
        )}

        {loading && items.length === 0 ? (
          <div
            role="status"
            aria-busy="true"
            className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-canvas-subtle py-10 text-center text-caption text-ink-muted"
          >
            正在加载…
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-canvas-subtle py-10 text-center">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-brand-storefront-soft text-brand-storefront">
              {isFav ? <Star size={18} /> : <Footprints size={18} />}
            </span>
            <p className="text-console font-semibold text-ink-storefront">
              {isFav ? "暂无收藏货源" : "暂无浏览足迹"}
            </p>
          </div>
        ) : (
          <div className="grid max-h-[420px] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
            {items.map((item) => {
              const imageId = catalogImageIds(item)[0];
              return (
                <div
                  key={item.id}
                  className="group flex items-center gap-3 rounded-xl border border-line bg-surface p-2.5 transition-colors hover:border-brand-storefront-border hover:bg-brand-storefront-soft/30"
                >
                  <StorefrontLink
                    to={buildStorefrontProductPath(item.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onPlainClick={() => {
                      onClose();
                      onSelectProduct(item);
                    }}
                  >
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[#f8f9fb]">
                      <ProductPhoto
                        listingId={item.id}
                        imageId={imageId}
                        publicUrl={item.publicUrl}
                        category={item.category}
                        title={item.title}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="truncate text-dense font-semibold text-ink-storefront group-hover:text-brand-storefront">
                        {item.title}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <PriceDisplay
                          cents={moqUnitPriceCentsOf(item)}
                          size="sm"
                          suffix={`/${itemUnitLabel(item)}`}
                        />
                      </div>
                      <div className="truncate text-2xs text-ink-muted">
                        {item.merchantName}
                      </div>
                    </div>
                  </StorefrontLink>
                  {isFav && (
                    <button
                      type="button"
                      aria-label={`取消收藏 ${item.title}`}
                      className="shrink-0 rounded-md p-1.5 text-ink-placeholder transition-colors hover:bg-status-danger-soft hover:text-status-danger"
                      onClick={() => onRemoveFavorite(item.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </StorefrontDialog>
  );
}
