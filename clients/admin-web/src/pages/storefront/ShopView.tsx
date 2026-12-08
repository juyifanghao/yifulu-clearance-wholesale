import { useEffect, useMemo, useState } from "react";
import type { CategoryOption } from "../../types";
import type {
  CatalogItem,
  ShopDetail,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";
import { categoryNameOf, sortPickupPoints } from "./storefrontFormat";
import {
  shopLogoUrl,
  storefrontApi,
  translateStorefrontError,
} from "./storefrontApi";
import { SellerBadge, SfIcon } from "./StorefrontIcons";
import { ProductCardGrid, buildMultiSkuSpuSet } from "./CatalogGrid";
import { ProductGridSkeleton } from "./StorefrontWidgets";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  computeSceneCounts,
  filterCatalogItemsExcludingScene,
  isSceneEnabled,
  sortCatalogItems,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";

interface ShopLoadState {
  shop: ShopDetail | null;
  items: CatalogItem[];
  loading: boolean;
  error: string;
  failedLogoKey: string;
}

export function ShopView({
  merchantId,
  categories,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  onBackToMarket,
  onSelectProduct,
  onQuickAddToCart,
}: {
  merchantId: string;
  categories: CategoryOption[];
  capabilities?: StorefrontCapabilities;
  onBackToMarket: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart?: (item: CatalogItem) => Promise<void>;
}) {
  const [shopState, setShopState] = useState<ShopLoadState>({
    shop: null,
    items: [],
    loading: true,
    error: "",
    failedLogoKey: "",
  });
  const [scene, setScene] = useState<StorefrontScene>("ALL");
  const [shopCategory, setShopCategory] = useState("ALL");
  const [sortBy, setSortBy] = useState<StorefrontSort>("RECOMMENDED");
  const [shopQuery, setShopQuery] = useState("");
  const { shop, items, loading, error, failedLogoKey } = shopState;

  useEffect(() => {
    let cancelled = false;
    setShopState((prev) => ({
      ...prev,
      loading: true,
      error: "",
      failedLogoKey: "",
    }));
    setScene("ALL");
    setShopCategory("ALL");
    setSortBy("RECOMMENDED");
    setShopQuery("");
    Promise.all([
      storefrontApi.loadShop(merchantId),
      storefrontApi.loadCatalog({ merchantId }),
    ])
      .then(([loadedShop, loadedItems]) => {
        if (cancelled) return;
        setShopState({
          shop: loadedShop,
          items: loadedItems,
          loading: false,
          error: "",
          failedLogoKey: "",
        });
      })
      .catch((cause) => {
        if (!cancelled) {
          setShopState((prev) => ({
            ...prev,
            loading: false,
            error: translateStorefrontError(cause, "店铺信息暂时未能读取"),
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [merchantId]);

  useEffect(() => {
    if (scene !== "ALL" && !isSceneEnabled(scene, capabilities)) {
      setScene("ALL");
    }
  }, [capabilities, scene]);

  const shopCategoryCodes = useMemo(() => {
    const codes = new Set<string>();
    for (const c of shop?.categories ?? []) {
      if (c) codes.add(c);
    }
    for (const item of items) {
      if (item.category) codes.add(item.category);
    }
    return Array.from(codes);
  }, [items, shop?.categories]);

  const multiSkuKeys = useMemo(() => buildMultiSkuSpuSet(items), [items]);

  const preSceneItems = useMemo(
    () =>
      filterCatalogItemsExcludingScene(items, {
        selectedCategory: shopCategory,
        appliedKeyword: shopQuery,
      }),
    [items, shopCategory, shopQuery],
  );

  const shopSceneCounts = useMemo(
    () => computeSceneCounts(preSceneItems),
    [preSceneItems],
  );

  const filtered = useMemo(() => {
    const matched =
      scene === "ALL"
        ? preSceneItems
        : preSceneItems.filter((item) => item.scene === scene);
    return sortCatalogItems(matched, sortBy);
  }, [preSceneItems, scene, sortBy]);

  const pickupPoints = useMemo(
    () => sortPickupPoints(shop?.pickupPoints),
    [shop?.pickupPoints],
  );
  const currentLogoKey = shop?.logoRef
    ? `${shop.merchantId}::${shop.logoRef}`
    : "";
  const logoFailed = Boolean(currentLogoKey && failedLogoKey === currentLogoKey);

  return (
    <div className="sf-shop-page sf-container">
      <div className="sf-subpage-nav">
        <button
          type="button"
          className="sf-back-btn"
          onClick={onBackToMarket}
        >
          <SfIcon name="chevronLeft" size={18} />
          返回商品列表
        </button>
      </div>

      {loading ? (
        <ProductGridSkeleton count={10} />
      ) : error || !shop ? (
        <div className="sf-state-box sf-state-error">
          <h3>未能打开该店铺</h3>
          <p>{error || "店铺可能已暂停营业"}</p>
          <button
            type="button"
            className="sf-btn sf-btn-primary"
            onClick={onBackToMarket}
          >
            返回商城首页
          </button>
        </div>
      ) : (
        <>
          <section className="sf-shop-hero-card">
            <div className="sf-shop-hero-main">
              <div className="sf-shop-logo-lg">
                {shop.logoRef && !logoFailed ? (
                  <img
                    src={shopLogoUrl(shop.merchantId)}
                    alt={shop.shopName}
                    className="sf-shop-logo-img"
                    onError={() =>
                      setShopState((prev) => ({
                        ...prev,
                        failedLogoKey: currentLogoKey,
                      }))
                    }
                  />
                ) : (
                  (shop.shopName || "店").slice(0, 1)
                )}
              </div>
              <div className="sf-shop-hero-info">
                <div className="sf-shop-title-row">
                  <h1>{shop.shopName}</h1>
                  <SellerBadge sellerType={shop.sellerType} />
                </div>
                {shop.intro && <p className="sf-shop-intro">{shop.intro}</p>}
                <div className="sf-shop-meta-tags">
                  {shop.legalName && (
                    <span className="sf-shop-cat-chip">
                      企业：{shop.legalName}
                    </span>
                  )}
                  {(shop.categories ?? []).map((code) => (
                    <span key={code} className="sf-shop-cat-chip">
                      {categoryNameOf(code, categories)}
                    </span>
                  ))}
                  {shop.servicePhone && (
                    <span className="sf-shop-phone-chip">
                      <SfIcon name="phone" size={14} />
                      服务热线：{shop.servicePhone}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {pickupPoints.length > 0 ? (
              <div className="sf-shop-pickup-panel">
                <div className="sf-shop-pickup-head">
                  <SfIcon name="location" size={16} />
                  <strong>自提门店（{pickupPoints.length} 家）</strong>
                </div>
                <div className="sf-shop-pickup-grid">
                  {pickupPoints.map((pt) => (
                    <div key={pt.id} className="sf-shop-pickup-item">
                      <b>{pt.name}</b>
                      <p>{pt.address}</p>
                      <small>
                        {pt.businessHours
                          ? `营业 ${pt.businessHours}`
                          : "支持预约自提"}
                        {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                      </small>
                    </div>
                  ))}
                </div>
              </div>
            ) : shop.pickupAddress ? (
              <div className="sf-shop-pickup-panel sf-shop-pickup-single">
                <SfIcon name="location" size={15} />
                <span>自提地址：{shop.pickupAddress}</span>
              </div>
            ) : null}
          </section>

          <section className="sf-shop-toolbar sf-shop-toolbar-stack">
            <div className="sf-shop-toolbar-top">
              <div className="sf-channel-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === "ALL"}
                  className={scene === "ALL" ? "is-active" : ""}
                  onClick={() => setScene("ALL")}
                >
                  全部在售 <em>{shopSceneCounts.all}</em>
                </button>
                {capabilities.wholesaleEnabled && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scene === "WHOLESALE"}
                    className={scene === "WHOLESALE" ? "is-active" : ""}
                    onClick={() => setScene("WHOLESALE")}
                  >
                    源头批发 <em>{shopSceneCounts.wholesale}</em>
                  </button>
                )}
                {capabilities.clearanceEnabled && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scene === "CLEARANCE"}
                    className={scene === "CLEARANCE" ? "is-active" : ""}
                    onClick={() => setScene("CLEARANCE")}
                  >
                    企业清仓 <em>{shopSceneCounts.clearance}</em>
                  </button>
                )}
              </div>

              <div className="sf-sort-group">
                <div className="sf-sort-pills" role="group" aria-label="本店排序">
                  <button
                    type="button"
                    className={sortBy === "RECOMMENDED" ? "is-active" : ""}
                    onClick={() => setSortBy("RECOMMENDED")}
                  >
                    综合
                  </button>
                  <button
                    type="button"
                    className={sortBy === "PRICE_ASC" ? "is-active" : ""}
                    onClick={() => setSortBy("PRICE_ASC")}
                  >
                    低价优先
                  </button>
                  <button
                    type="button"
                    className={sortBy === "PRICE_DESC" ? "is-active" : ""}
                    onClick={() => setSortBy("PRICE_DESC")}
                  >
                    高价优先
                  </button>
                  <button
                    type="button"
                    className={sortBy === "MOQ_ASC" ? "is-active" : ""}
                    onClick={() => setSortBy("MOQ_ASC")}
                  >
                    起批量低
                  </button>
                </div>

                <div className="sf-shop-search">
                  <SfIcon name="search" size={15} />
                  <input
                    type="text"
                    value={shopQuery}
                    onChange={(e) => setShopQuery(e.target.value)}
                    placeholder="搜本店商品…"
                  />
                  {shopQuery && (
                    <button
                      type="button"
                      className="sf-search-clear"
                      onClick={() => setShopQuery("")}
                      aria-label="清空店内搜索"
                    >
                      <SfIcon name="close" size={13} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {shopCategoryCodes.length > 0 && (
              <div className="sf-filter-row">
                <span className="sf-filter-label">店内分类：</span>
                <div className="sf-filter-pills">
                  <button
                    type="button"
                    className={shopCategory === "ALL" ? "is-active" : ""}
                    onClick={() => setShopCategory("ALL")}
                  >
                    全部
                  </button>
                  {shopCategoryCodes.map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={shopCategory === code ? "is-active" : ""}
                      onClick={() => setShopCategory(code)}
                    >
                      {categoryNameOf(code, categories)}
                    </button>
                  ))}
                </div>
                <span className="sf-result-count">共 {filtered.length} 款</span>
              </div>
            )}
          </section>

          {filtered.length === 0 ? (
            <div className="sf-state-box">
              <h3>当前筛选下暂无本店在售商品</h3>
              <p>可切换“全部在售”或清空关键词查看本店其他货源</p>
              <button
                type="button"
                className="sf-btn sf-btn-outline"
                onClick={() => {
                  setScene("ALL");
                  setShopCategory("ALL");
                  setShopQuery("");
                }}
              >
                查看本店全部商品
              </button>
            </div>
          ) : (
            <ProductCardGrid
              items={filtered}
              multiSkuKeys={multiSkuKeys}
              onSelectProduct={onSelectProduct}
              onQuickAddToCart={onQuickAddToCart}
            />
          )}
        </>
      )}
    </div>
  );
}
