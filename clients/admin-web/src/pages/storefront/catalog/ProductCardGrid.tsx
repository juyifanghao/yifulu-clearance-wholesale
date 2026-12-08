import { useMemo, useState } from "react";
import type { CatalogItem } from "../storefrontTypes";
import {
  conditionLabelOf,
  formatYuan,
  saleModeLabelOf,
} from "../storefrontFormat";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "../StorefrontIcons";
import {
  buildMultiSkuSpuSet,
  buildProductCardDisplayState,
} from "./catalogGridModel";

/** 商品卡片网格：供商城首页目录与店铺主页复用，完整保留阶梯价、徽标与快捷加车锁态。 */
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
    <div className="sf-product-grid">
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

        return (
          <article
            key={item.id}
            className={`sf-product-card ${soldOut ? "is-soldout" : ""}`}
            onClick={() => onSelectProduct(item)}
          >
            <div className="sf-card-media">
              <ProductPhoto
                listingId={item.id}
                imageId={imageId}
                category={item.category}
                title={item.title}
                className="sf-card-photo"
              />
              <span
                className={`sf-card-scene-ribbon ${isClearance ? "is-clearance" : "is-wholesale"}`}
              >
                {isClearance ? saleModeLabelOf(item.saleMode) : "源头批发"}
              </span>
              {soldOut && (
                <span
                  className={`sf-card-soldout-mask${insufficientForMoq ? " is-insufficient-moq" : ""}`}
                >
                  {badgeLabel}
                </span>
              )}

              {!soldOut && (
                <div className="sf-card-quick-overlay">
                  {isClearance ? (
                    <button
                      type="button"
                      className="sf-card-quick-btn is-clearance"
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
                      className="sf-card-quick-btn"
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
                      className="sf-card-quick-btn"
                      disabled={addingId === item.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        setAddingId(item.id);
                        void onQuickAddToCart(item).finally(() =>
                          setAddingId(""),
                        );
                      }}
                    >
                      <SfIcon name="plus" size={13} />
                      <span>
                        {addingId === item.id ? "加入中…" : "进货单"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="sf-card-body">
              <h3 className="sf-card-title" title={item.title}>
                <SellerBadge sellerType={item.sellerType} short />
                <span>{item.title}</span>
              </h3>

              {isClearance ? (
                <div className="sf-card-price-block">
                  <div className="sf-card-price-main">
                    <PriceDisplay
                      cents={item.priceCents}
                      suffix={isTakeAll ? "整批一口价" : `/${unit}`}
                      size="md"
                    />
                    {item.negotiable && (
                      <span className="sf-tag-negotiable">可议价</span>
                    )}
                  </div>
                  <div className="sf-card-moq-line">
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
              ) : (
                <div className="sf-card-price-block">
                  {displayTiers.length >= 2 ? (
                    <div className="sf-card-tier-strip">
                      <div className="sf-card-tier-col">
                        <b className="sf-card-tier-subprice">
                          ¥{formatYuan(displayTiers[0].priceCents)}
                        </b>
                        <small>{displayTiers[0].rangeLabel}</small>
                      </div>
                      <div className="sf-card-tier-col is-bulk">
                        <PriceDisplay
                          cents={displayTiers[displayTiers.length - 1].priceCents}
                          size="md"
                        />
                        <small>
                          {displayTiers[displayTiers.length - 1].rangeLabel}
                        </small>
                      </div>
                    </div>
                  ) : (
                    <div className="sf-card-price-main">
                      <PriceDisplay
                        cents={item.priceCents}
                        suffix={`/${unit}`}
                        size="md"
                      />
                      <span className="sf-card-moq-inline">
                        {item.minOrderQty || 1}
                        {unit}起批
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="sf-card-tags">
                {hasPickup && (
                  <span className="sf-tag sf-tag-pickup">免费自提</span>
                )}
                {!isClearance && Boolean(item.mixedGroupId) && (
                  <span className="sf-tag sf-tag-mixed">同店混批</span>
                )}
                {!isClearance && isMultiSku && (
                  <span className="sf-tag sf-tag-neutral">多规格可选</span>
                )}
                {!isClearance &&
                  !isMultiSku &&
                  displayTiers.length >= 2 &&
                  (item.minOrderQty ?? 0) > 0 && (
                    <span className="sf-tag sf-tag-neutral">
                      {item.minOrderQty}
                      {unit}起批
                    </span>
                  )}
                {isClearance && isTakeAll && (
                  <span className="sf-tag sf-tag-clearance">整批买断</span>
                )}
              </div>

              <div className="sf-card-footer">
                {onOpenShop ? (
                  <button
                    type="button"
                    className="sf-card-shop-btn"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenShop(item.merchantId);
                    }}
                  >
                    <SfIcon name="shop" size={13} />
                    <span className="sf-card-shop-name">{item.merchantName}</span>
                    <span className="sf-card-shop-enter">进店 &gt;</span>
                  </button>
                ) : (
                  <div className="sf-card-shop-static">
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
