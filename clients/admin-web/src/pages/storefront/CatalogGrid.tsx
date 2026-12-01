import { useMemo, useState } from "react";
import type { CategoryOption, LiveUser } from "../../types";
import type {
  BuyerCenterTab,
  BuyerLiveStats,
  BuyerOrderBucket,
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";
import {
  catalogImageIds,
  categoryNameOf,
  conditionLabelOf,
  formatTierColumns,
  formatYuan,
  itemUnitLabel,
  lowestUnitPriceCents,
  saleModeLabelOf,
  sellerBadgeInfo,
  supportsPickup,
} from "./storefrontFormat";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
  categoryIconName,
} from "./StorefrontIcons";
import { ProductGridSkeleton } from "./StorefrontWidgets";

export function buildMultiSkuSpuSet(sourceItems: CatalogItem[]): Set<string> {
  const counts = new Map<string, number>();
  for (const item of sourceItems) {
    if (item.scene === "WHOLESALE" && item.spuId) {
      const key = `${item.merchantId}::${item.spuId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const result = new Set<string>();
  for (const [key, cnt] of counts.entries()) {
    if (cnt >= 2) result.add(key);
  }
  return result;
}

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
        const imgs = catalogImageIds(item);
        const unit = itemUnitLabel(item);
        const isClearance = item.scene === "CLEARANCE";
        const isTakeAll = isClearance && item.saleMode === "TAKE_ALL";
        const tiers =
          !isClearance && item.tiers
            ? formatTierColumns(item.tiers, item.minOrderQty, unit)
            : [];
        const hasPickup = supportsPickup(item);
        const soldOut = item.availability !== "AVAILABLE" || item.available <= 0;
        const isMultiSku =
          !isClearance &&
          Boolean(
            item.spuId && resolvedMultiSet.has(`${item.merchantId}::${item.spuId}`),
          );

        const displayTiers =
          tiers.length <= 2
            ? tiers
            : [tiers[0], tiers[tiers.length - 1]];

        return (
          <article
            key={item.id}
            className={`sf-product-card ${soldOut ? "is-soldout" : ""}`}
            onClick={() => onSelectProduct(item)}
          >
            <div className="sf-card-media">
              <ProductPhoto
                listingId={item.id}
                imageId={imgs[0]}
                category={item.category}
                title={item.title}
                className="sf-card-photo"
              />
              <span
                className={`sf-card-scene-ribbon ${isClearance ? "is-clearance" : "is-wholesale"}`}
              >
                {isClearance ? saleModeLabelOf(item.saleMode) : "源头批发"}
              </span>
              {soldOut && <span className="sf-card-soldout-mask">已抢光</span>}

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

export function CatalogGrid({
  user,
  buyerStats,
  categories,
  allItems,
  filteredItems,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  loading,
  error,
  scene,
  selectedCategory,
  sellerFilter,
  pickupOnly,
  sortBy,
  keyword,
  onSceneChange,
  onCategoryChange,
  onSellerFilterChange,
  onPickupOnlyChange,
  onSortChange,
  onClearKeyword,
  onResetFilters,
  onSelectProduct,
  onQuickAddToCart,
  onOpenShop,
  onOpenAuth,
  onOpenShopApply,
  onOpenBuyerCenter,
  onRetry,
}: {
  user: LiveUser | null;
  buyerStats: BuyerLiveStats;
  categories: CategoryOption[];
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  loading: boolean;
  error: string;
  scene: StorefrontScene;
  selectedCategory: string;
  sellerFilter: "ALL" | "SELF_OPERATED" | "FACTORY" | "MERCHANT";
  pickupOnly: boolean;
  sortBy: StorefrontSort;
  keyword: string;
  onSceneChange: (next: StorefrontScene) => void;
  onCategoryChange: (code: string) => void;
  onSellerFilterChange: (
    next: "ALL" | "SELF_OPERATED" | "FACTORY" | "MERCHANT",
  ) => void;
  onPickupOnlyChange: (next: boolean) => void;
  onSortChange: (next: StorefrontSort) => void;
  onClearKeyword: () => void;
  onResetFilters: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onOpenShop: (merchantId: string) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenShopApply: () => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
  ) => void;
  onRetry: () => void;
}) {
  const enabledCategories = useMemo(
    () => categories.filter((c) => c.enabled !== false),
    [categories],
  );

  const countByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of allItems) {
      map.set(item.category, (map.get(item.category) ?? 0) + 1);
    }
    return map;
  }, [allItems]);

  const multiSkuKeys = useMemo(() => buildMultiSkuSpuSet(allItems), [allItems]);

  const wholesaleHighlights = allItems
    .filter((item) => item.scene === "WHOLESALE")
    .slice(0, 2);
  const clearanceHighlights = allItems
    .filter((item) => item.scene === "CLEARANCE")
    .slice(0, 2);

  const wholesaleCount = allItems.filter((i) => i.scene === "WHOLESALE").length;
  const clearanceCount = allItems.filter((i) => i.scene === "CLEARANCE").length;

  const heroCollapsed =
    keyword.trim() !== "" || selectedCategory !== "ALL" || scene !== "ALL";

  const hasAnyFilter =
    heroCollapsed || sellerFilter !== "ALL" || pickupOnly;

  return (
    <div className="sf-market-body">
      {!heroCollapsed && (
        <section className="sf-container sf-hero-grid" aria-label="核心货源导览">
          <aside className="sf-cat-nav">
            <div className="sf-cat-nav-head">
              <SfIcon name="all" size={16} />
              <span>全部分类</span>
            </div>
            <ul className="sf-cat-nav-list">
              <li>
                <button
                  type="button"
                  className={selectedCategory === "ALL" ? "is-active" : ""}
                  onClick={() => onCategoryChange("ALL")}
                >
                  <SfIcon name="all" size={15} />
                  <span className="sf-cat-name">全部货源</span>
                  <small>{allItems.length}款</small>
                </button>
              </li>
              {enabledCategories.map((cat) => {
                const label = categoryNameOf(cat.code, enabledCategories);
                const itemCount = countByCategory.get(cat.code) ?? 0;
                return (
                  <li key={cat.code}>
                    <button
                      type="button"
                      className={selectedCategory === cat.code ? "is-active" : ""}
                      onClick={() => onCategoryChange(cat.code)}
                    >
                      <SfIcon name={categoryIconName(cat.code)} size={15} />
                      <span className="sf-cat-name">{label}</span>
                      <small>{itemCount}款</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <div className="sf-hero-showcase">
            <div className="sf-channel-banner sf-channel-wholesale">
              <div className="sf-channel-copy">
                <span className="sf-channel-kicker">源头厂货 · 阶梯批价</span>
                <h2>工厂与自营仓直采</h2>
                <p>多规格批量采购 · 阶梯批价 · 同店混批</p>
                <button
                  type="button"
                  className="sf-channel-cta"
                  onClick={() => onSceneChange("WHOLESALE")}
                >
                  进入源头批发 ({wholesaleCount})
                  <SfIcon name="arrowRight" size={15} />
                </button>
              </div>
              {wholesaleHighlights.length > 0 && (
                <div className="sf-channel-picks">
                  {wholesaleHighlights.map((item) => {
                    const imgs = catalogImageIds(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="sf-mini-pick"
                        onClick={() => onSelectProduct(item)}
                      >
                        <ProductPhoto
                          listingId={item.id}
                          imageId={imgs[0]}
                          category={item.category}
                          title={item.title}
                          className="sf-mini-pick-photo"
                        />
                        <span>¥{formatYuan(lowestUnitPriceCents(item))}起</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="sf-channel-banner sf-channel-clearance">
              <div className="sf-channel-copy">
                <span className="sf-channel-kicker">撤场设备 · 尾货特卖</span>
                <h2>企业闲置与尾货清仓</h2>
                <p>实拍成色 · 支持议价与现场看货</p>
                <button
                  type="button"
                  className="sf-channel-cta sf-channel-cta-clearance"
                  onClick={() => onSceneChange("CLEARANCE")}
                >
                  进入清仓频道 ({clearanceCount})
                  <SfIcon name="arrowRight" size={15} />
                </button>
              </div>
              {clearanceHighlights.length > 0 && (
                <div className="sf-channel-picks">
                  {clearanceHighlights.map((item) => {
                    const imgs = catalogImageIds(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="sf-mini-pick"
                        onClick={() => onSelectProduct(item)}
                      >
                        <ProductPhoto
                          listingId={item.id}
                          imageId={imgs[0]}
                          category={item.category}
                          title={item.title}
                          className="sf-mini-pick-photo"
                        />
                        <span>¥{formatYuan(item.priceCents)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <aside className="sf-service-card">
            <div className="sf-buyer-greet">
              <div className="sf-buyer-avatar">
                {user ? user.login.slice(0, 1).toUpperCase() : "采"}
              </div>
              <div>
                <strong>{user ? `Hi，${user.login}` : "采购中心"}</strong>
                <small>批发 · 清仓 · 自提</small>
              </div>
            </div>

            {user ? (
              <div className="sf-user-kpi-grid">
                <button
                  type="button"
                  title={
                    buyerStats.pendingPay === null
                      ? "暂时无法获取待付款统计，请点击查看或刷新重试"
                      : buyerStats.ordersTruncated
                        ? "基于最近一页订单统计，点击进入查看全部"
                        : undefined
                  }
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_PAY")}
                >
                  <b>
                    {buyerStats.pendingPay === null
                      ? "—"
                      : `${buyerStats.pendingPay}${buyerStats.ordersTruncated ? "+" : ""}`}
                  </b>
                  <span>待付款</span>
                </button>
                <button
                  type="button"
                  title={
                    buyerStats.pendingReceive === null
                      ? "暂时无法获取待收货统计，请点击查看或刷新重试"
                      : buyerStats.ordersTruncated
                        ? "基于最近一页订单统计，点击进入查看全部"
                        : undefined
                  }
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
                >
                  <b>
                    {buyerStats.pendingReceive === null
                      ? "—"
                      : `${buyerStats.pendingReceive}${buyerStats.ordersTruncated ? "+" : ""}`}
                  </b>
                  <span>待收货</span>
                </button>
                <button
                  type="button"
                  title={
                    buyerStats.pendingPickup === null
                      ? "暂时无法获取待自提统计，请点击查看或刷新重试"
                      : buyerStats.ordersTruncated
                        ? "基于最近一页订单统计，点击进入查看全部"
                        : undefined
                  }
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
                >
                  <b>
                    {buyerStats.pendingPickup === null
                      ? "—"
                      : `${buyerStats.pendingPickup}${buyerStats.ordersTruncated ? "+" : ""}`}
                  </b>
                  <span>待自提</span>
                </button>
                <button
                  type="button"
                  title={
                    buyerStats.activeInquiries === null
                      ? "暂时无法获取议价看货统计，请点击查看或刷新重试"
                      : buyerStats.inquiriesTruncated
                        ? "基于最近一页议价看货统计，点击进入查看全部"
                        : undefined
                  }
                  onClick={() => onOpenBuyerCenter("quotes")}
                >
                  <b>
                    {buyerStats.activeInquiries === null
                      ? "—"
                      : `${buyerStats.activeInquiries}${buyerStats.inquiriesTruncated ? "+" : ""}`}
                  </b>
                  <span>议价看货</span>
                </button>
              </div>
            ) : (
              <div className="sf-buyer-quick-btns">
                <button
                  type="button"
                  className="sf-btn sf-btn-primary sf-btn-sm"
                  onClick={() => onOpenAuth("login")}
                >
                  会员登录
                </button>
                <button
                  type="button"
                  className="sf-btn sf-btn-outline sf-btn-sm"
                  onClick={() => onOpenAuth("register")}
                >
                  免费注册
                </button>
              </div>
            )}

            <div className="sf-pickup-promo">
              <div className="sf-pickup-promo-head">
                <SfIcon name="location" size={15} />
                <b>支持到店自提免运费</b>
              </div>
              <p>下单后凭 8 位提货码到店取货</p>
              <button
                type="button"
                className="sf-pickup-filter-link"
                onClick={() => onPickupOnlyChange(!pickupOnly)}
              >
                {pickupOnly ? "查看全部商品" : "只看到店自提 >"}
              </button>
            </div>

            <ul className="sf-trust-list">
              <li>
                <SfIcon name="shield" size={14} />
                <span>实名核验源头工厂与商行</span>
              </li>
              <li>
                <SfIcon name="invoice" size={14} />
                <span>自营订单支持电子普票与专票</span>
              </li>
            </ul>

            {(!user?.merchants?.length ||
              user.merchants[0]?.state === "REJECTED") && (
              <button
                type="button"
                className="sf-open-shop-banner"
                onClick={onOpenShopApply}
              >
                <SfIcon name="shop" size={15} />
                <span>
                  {user?.merchants?.[0]?.state === "REJECTED"
                    ? "入驻申请已驳回 · 点击整改重提 >"
                    : "工厂/批发商免费入驻 >"}
                </span>
              </button>
            )}
          </aside>
        </section>
      )}

      <section
        className={`sf-container sf-filter-panel ${heroCollapsed ? "is-compact-top" : ""}`}
        aria-label="商品筛选与排序"
      >
        {hasAnyFilter && (
          <div className="sf-active-crumb-bar">
            <div className="sf-active-crumb-left">
              <button
                type="button"
                className="sf-crumb-root"
                onClick={onResetFilters}
              >
                全部货源
              </button>
              <span className="sf-crumb-arrow">&gt;</span>

              {scene !== "ALL" && (
                <button
                  type="button"
                  className="sf-active-filter-chip"
                  onClick={() => onSceneChange("ALL")}
                >
                  <span>
                    频道：{scene === "WHOLESALE" ? "源头批发" : "企业清仓"}
                  </span>
                  <SfIcon name="close" size={12} />
                </button>
              )}

              {selectedCategory !== "ALL" && (
                <button
                  type="button"
                  className="sf-active-filter-chip"
                  onClick={() => onCategoryChange("ALL")}
                >
                  <span>
                    类目：{categoryNameOf(selectedCategory, enabledCategories)}
                  </span>
                  <SfIcon name="close" size={12} />
                </button>
              )}

              {sellerFilter !== "ALL" && (
                <button
                  type="button"
                  className="sf-active-filter-chip"
                  onClick={() => onSellerFilterChange("ALL")}
                >
                  <span>
                    卖家：{sellerBadgeInfo(sellerFilter)?.label ?? "指定类型"}
                  </span>
                  <SfIcon name="close" size={12} />
                </button>
              )}

              {pickupOnly && (
                <button
                  type="button"
                  className="sf-active-filter-chip"
                  onClick={() => onPickupOnlyChange(false)}
                >
                  <span>仅看到店自提</span>
                  <SfIcon name="close" size={12} />
                </button>
              )}

              {keyword.trim() !== "" && (
                <button
                  type="button"
                  className="sf-active-filter-chip"
                  onClick={onClearKeyword}
                >
                  <span>搜索：“{keyword.trim()}”</span>
                  <SfIcon name="close" size={12} />
                </button>
              )}
            </div>

            <button
              type="button"
              className="sf-filter-reset"
              onClick={onResetFilters}
            >
              清空筛选
            </button>
          </div>
        )}

        <div className="sf-filter-row">
          <span className="sf-filter-label">货源类目：</span>
          <div className="sf-filter-pills">
            <button
              type="button"
              className={selectedCategory === "ALL" ? "is-active" : ""}
              onClick={() => onCategoryChange("ALL")}
            >
              全部
            </button>
            {enabledCategories.map((cat) => (
              <button
                key={cat.code}
                type="button"
                className={selectedCategory === cat.code ? "is-active" : ""}
                onClick={() => onCategoryChange(cat.code)}
              >
                {categoryNameOf(cat.code, enabledCategories)}
              </button>
            ))}
          </div>
        </div>

        <div className="sf-filter-row">
          <span className="sf-filter-label">卖家类型：</span>
          <div className="sf-filter-pills">
            {(
              [
                ["ALL", "全部"],
                ["SELF_OPERATED", "易富路自营"],
                ["FACTORY", "源头工厂"],
                ["MERCHANT", "实力商家"],
              ] as const
            ).map(([code, text]) => (
              <button
                key={code}
                type="button"
                className={sellerFilter === code ? "is-active" : ""}
                onClick={() => onSellerFilterChange(code)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>

        <div className="sf-filter-tabs-row sf-sort-row-bottom">
          <div className="sf-channel-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={scene === "ALL"}
              className={scene === "ALL" ? "is-active" : ""}
              onClick={() => onSceneChange("ALL")}
            >
              全部 <em>{allItems.length}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scene === "WHOLESALE"}
              className={scene === "WHOLESALE" ? "is-active" : ""}
              onClick={() => onSceneChange("WHOLESALE")}
            >
              源头批发 <em>{wholesaleCount}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scene === "CLEARANCE"}
              className={scene === "CLEARANCE" ? "is-active" : ""}
              onClick={() => onSceneChange("CLEARANCE")}
            >
              企业清仓 <em>{clearanceCount}</em>
            </button>
          </div>

          <div className="sf-sort-group">
            <div className="sf-sort-pills" role="group" aria-label="排序方式">
              <button
                type="button"
                className={sortBy === "RECOMMENDED" ? "is-active" : ""}
                onClick={() => onSortChange("RECOMMENDED")}
              >
                综合
              </button>
              <button
                type="button"
                className={sortBy === "PRICE_ASC" ? "is-active" : ""}
                onClick={() => onSortChange("PRICE_ASC")}
              >
                低价优先
              </button>
              <button
                type="button"
                className={sortBy === "PRICE_DESC" ? "is-active" : ""}
                onClick={() => onSortChange("PRICE_DESC")}
              >
                高价优先
              </button>
              <button
                type="button"
                className={sortBy === "MOQ_ASC" ? "is-active" : ""}
                onClick={() => onSortChange("MOQ_ASC")}
              >
                起批量低
              </button>
            </div>

            <label className="sf-pickup-check">
              <input
                type="checkbox"
                checked={pickupOnly}
                onChange={(e) => onPickupOnlyChange(e.target.checked)}
              />
              <span>支持到店自提</span>
            </label>

            <span
              className="sf-result-count"
              title={
                hasMore
                  ? "已按服务端条件分页加载，点击下方「加载更多货源」可继续浏览后续货源"
                  : undefined
              }
            >
              {hasMore
                ? `已加载 ${filteredItems.length}+ 款`
                : `共 ${filteredItems.length} 款`}
            </span>
          </div>
          {hasMore &&
            (sortBy !== "RECOMMENDED" ||
              sellerFilter !== "ALL" ||
              pickupOnly) && (
              <div className="sf-filter-scope-note">
                当前卖家类型、自提筛选与价格/起批量排序基于已加载的 {allItems.length} 款货源；点击下方「加载更多货源」可将更多商品纳入对比。
              </div>
            )}
        </div>
      </section>

      <section className="sf-container sf-catalog-section" aria-label="在售货源列表">
        {loading ? (
          <ProductGridSkeleton count={10} />
        ) : error ? (
          <div className="sf-state-box sf-state-error">
            <h3>货源目录暂时未能加载</h3>
            <p>{error}</p>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={onRetry}
            >
              重新加载
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="sf-state-box">
            <h3>未找到符合筛选条件的货源</h3>
            <p>
              {hasMore
                ? "当前已加载页中暂无匹配项，可点击下方继续加载更多货源或调整筛选条件"
                : "建议尝试放宽类目、切换交易频道或清空搜索关键词"}
            </p>
            <div className="sf-load-more-bar">
              {hasMore && onLoadMore && (
                <button
                  type="button"
                  className="sf-btn sf-btn-primary"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore ? "加载中…" : "加载更多货源"}
                </button>
              )}
              <button
                type="button"
                className="sf-btn sf-btn-outline"
                onClick={onResetFilters}
              >
                清空筛选查看全部
              </button>
            </div>
          </div>
        ) : (
          <>
            <ProductCardGrid
              items={filteredItems}
              multiSkuKeys={multiSkuKeys}
              onSelectProduct={onSelectProduct}
              onOpenShop={onOpenShop}
              onQuickAddToCart={onQuickAddToCart}
            />
            {hasMore && onLoadMore && (
              <div className="sf-load-more-bar">
                <button
                  type="button"
                  className="sf-btn sf-btn-outline"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore ? "加载中…" : "加载更多货源"}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
