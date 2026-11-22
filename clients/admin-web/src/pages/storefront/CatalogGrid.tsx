import type { CategoryOption, LiveUser } from "../../types";
import type {
  BuyerCenterTab,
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
  supportsPickup,
} from "./storefrontFormat";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
  categoryIconName,
} from "./StorefrontIcons";

export function ProductCardGrid({
  items,
  onSelectProduct,
  onOpenShop,
}: {
  items: CatalogItem[];
  onSelectProduct: (item: CatalogItem) => void;
  onOpenShop: (merchantId: string) => void;
}) {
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
                      <span>共 {item.assets.length} 项资产打包</span>
                    ) : (
                      <span>现货 {item.available} {unit}</span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="sf-card-price-block">
                  {tiers.length >= 2 ? (
                    <div className="sf-card-tier-strip">
                      <div className="sf-card-tier-col is-primary">
                        <PriceDisplay
                          cents={lowestUnitPriceCents(item)}
                          suffix="起"
                          size="md"
                        />
                        <small>{tiers[tiers.length - 1].rangeLabel}</small>
                      </div>
                      <div className="sf-card-tier-col">
                        <b className="sf-card-tier-subprice">
                          ¥{formatYuan(tiers[0].priceCents)}
                        </b>
                        <small>{tiers[0].rangeLabel}</small>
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
                  <span className="sf-tag sf-tag-pickup">免费门店自提</span>
                )}
                {!isClearance && Boolean(item.mixedGroupId) && (
                  <span className="sf-tag sf-tag-mixed">同店混批</span>
                )}
                {!isClearance && (item.minOrderQty ?? 0) > 0 && (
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
  categories,
  allItems,
  filteredItems,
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
  onResetFilters,
  onSelectProduct,
  onOpenShop,
  onOpenAuth,
  onOpenShopApply,
  onOpenBuyerCenter,
  onRetry,
}: {
  user: LiveUser | null;
  categories: CategoryOption[];
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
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
  onResetFilters: () => void;
  onSelectProduct: (item: CatalogItem) => void;
  onOpenShop: (merchantId: string) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenShopApply: () => void;
  onOpenBuyerCenter: (tab: BuyerCenterTab) => void;
  onRetry: () => void;
}) {
  const wholesaleHighlights = allItems
    .filter((item) => item.scene === "WHOLESALE")
    .slice(0, 2);
  const clearanceHighlights = allItems
    .filter((item) => item.scene === "CLEARANCE")
    .slice(0, 2);

  const wholesaleCount = allItems.filter((i) => i.scene === "WHOLESALE").length;
  const clearanceCount = allItems.filter((i) => i.scene === "CLEARANCE").length;

  return (
    <div className="sf-market-body">
      <section className="sf-container sf-hero-grid" aria-label="核心货源导览">
        <aside className="sf-cat-nav">
          <div className="sf-cat-nav-head">
            <SfIcon name="all" size={16} />
            <span>源头货源分类</span>
          </div>
          <ul className="sf-cat-nav-list">
            <li>
              <button
                type="button"
                className={selectedCategory === "ALL" ? "is-active" : ""}
                onClick={() => onCategoryChange("ALL")}
              >
                <SfIcon name="all" size={16} />
                <span className="sf-cat-name">全部源头分类</span>
                <small>{allItems.length}款</small>
              </button>
            </li>
            {categories.slice(0, 7).map((cat) => {
              const label = categoryNameOf(cat.code, categories);
              const scenes = cat.scenes ?? [];
              const tag =
                scenes.includes("WHOLESALE") && scenes.includes("CLEARANCE")
                  ? "批·清"
                  : scenes.includes("CLEARANCE")
                    ? "清仓"
                    : "批发";
              return (
                <li key={cat.code}>
                  <button
                    type="button"
                    className={selectedCategory === cat.code ? "is-active" : ""}
                    onClick={() => onCategoryChange(cat.code)}
                  >
                    <SfIcon name={categoryIconName(cat.code)} size={16} />
                    <span className="sf-cat-name">{label}</span>
                    <small>{tag}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div className="sf-hero-showcase">
          <div className="sf-channel-banner sf-channel-wholesale">
            <div className="sf-channel-copy">
              <span className="sf-channel-kicker">源头直供 · 阶梯低价</span>
              <h2>源头好货批发 · 阶梯低价直采</h2>
              <p>工厂产线与自营总仓直发，整箱拿货享三档阶梯批价，支持同店混批免凑单烦恼</p>
              <button
                type="button"
                className="sf-channel-cta"
                onClick={() => onSceneChange("WHOLESALE")}
              >
                逛源头批发 ({wholesaleCount})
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
              <span className="sf-channel-kicker">撤场资产 · 尾货特卖</span>
              <h2>企业撤场尾货清仓 · 整批捡漏直降</h2>
              <p>商超重型货架、304不锈钢操作台、全新外贸尾单透明披露，支持在线议价与预约现场看货</p>
              <button
                type="button"
                className="sf-channel-cta sf-channel-cta-clearance"
                onClick={() => onSceneChange("CLEARANCE")}
              >
                去清仓捡漏 ({clearanceCount})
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
              {user ? user.login.slice(0, 1).toUpperCase() : "易"}
            </div>
            <div>
              <strong>{user ? `您好，${user.login}` : "欢迎光临易富路"}</strong>
              <small>免登录逛全场 · 透明阶梯批发价</small>
            </div>
          </div>

          {user ? (
            <div className="sf-buyer-quick-btns">
              <button
                type="button"
                className="sf-btn sf-btn-primary sf-btn-sm"
                onClick={() => onOpenBuyerCenter("orders")}
              >
                我的订单与提货码
              </button>
              <button
                type="button"
                className="sf-btn sf-btn-outline sf-btn-sm"
                onClick={() => onOpenBuyerCenter("quotes")}
              >
                我的议价单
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
                免费注册采购
              </button>
            </div>
          )}

          <div className="sf-pickup-promo">
            <div className="sf-pickup-promo-head">
              <SfIcon name="location" size={16} />
              <b>3家直营门店支持免费自提</b>
            </div>
            <p>杭州城中总店 · 九堡城东仓店 · 滨江高新门市，线上下单免运费，凭码当面点货交接。</p>
            <button
              type="button"
              className="sf-pickup-filter-link"
              onClick={() => onPickupOnlyChange(!pickupOnly)}
            >
              {pickupOnly ? "查看全部配送与自提商品" : "只看支持免费自提商品 >"}
            </button>
          </div>

          <ul className="sf-trust-list">
            <li>
              <SfIcon name="shield" size={15} />
              <span>源头工厂直供 · 平台实名核验</span>
            </li>
            <li>
              <SfIcon name="check" size={15} />
              <span>整批资产透明验货 · 成色如实披露</span>
            </li>
            <li>
              <SfIcon name="invoice" size={15} />
              <span>易富路自营订单支持在线电子发票</span>
            </li>
          </ul>

          {!user?.merchants?.length && (
            <button
              type="button"
              className="sf-open-shop-banner"
              onClick={onOpenShopApply}
            >
              <SfIcon name="shop" size={15} />
              <span>工厂/批发商免费入驻开店 &gt;</span>
            </button>
          )}
        </aside>
      </section>

      <section className="sf-container sf-filter-panel" aria-label="商品筛选与排序">
        <div className="sf-filter-tabs-row">
          <div className="sf-channel-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={scene === "ALL"}
              className={scene === "ALL" ? "is-active" : ""}
              onClick={() => onSceneChange("ALL")}
            >
              全部推荐 <em>{allItems.length}</em>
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
            <label className="sf-pickup-check">
              <input
                type="checkbox"
                checked={pickupOnly}
                onChange={(e) => onPickupOnlyChange(e.target.checked)}
              />
              <span>支持到店自提</span>
            </label>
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
                className={sortBy === "MOQ_ASC" ? "is-active" : ""}
                onClick={() => onSortChange("MOQ_ASC")}
              >
                起批量低
              </button>
            </div>
          </div>
        </div>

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
            {categories.map((cat) => (
              <button
                key={cat.code}
                type="button"
                className={selectedCategory === cat.code ? "is-active" : ""}
                onClick={() => onCategoryChange(cat.code)}
              >
                {categoryNameOf(cat.code, categories)}
              </button>
            ))}
          </div>
        </div>

        <div className="sf-filter-row">
          <span className="sf-filter-label">卖家身份：</span>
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
          {(selectedCategory !== "ALL" ||
            sellerFilter !== "ALL" ||
            pickupOnly ||
            keyword.trim() !== "" ||
            scene !== "ALL") && (
            <button
              type="button"
              className="sf-filter-reset"
              onClick={onResetFilters}
            >
              清空筛选条件
            </button>
          )}
        </div>
      </section>

      <section className="sf-container sf-catalog-section" aria-label="在售货源列表">
        {loading ? (
          <div className="sf-state-box">
            <div className="sf-spinner" />
            <p>正在加载源头货源与实时库存…</p>
          </div>
        ) : error ? (
          <div className="sf-state-box sf-state-error">
            <h3>货源目录暂时未能加载</h3>
            <p>{error}</p>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={onRetry}
            >
              重新加载货源
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="sf-state-box">
            <h3>没有找到符合当前筛选条件的商品</h3>
            <p>试试切换其他类目、取消门店自提筛选，或清空搜索词查看全部源头好货</p>
            <button
              type="button"
              className="sf-btn sf-btn-outline"
              onClick={onResetFilters}
            >
              查看全部货源
            </button>
          </div>
        ) : (
          <ProductCardGrid
            items={filteredItems}
            onSelectProduct={onSelectProduct}
            onOpenShop={onOpenShop}
          />
        )}
      </section>
    </div>
  );
}
