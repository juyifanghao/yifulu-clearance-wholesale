import { useEffect, useMemo, useState } from "react";
import type { CategoryOption } from "../../types";
import type {
  CatalogItem,
  ShopDetail,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";
import {
  categoryNameOf,
  lowestUnitPriceCents,
  sortPickupPoints,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SellerBadge, SfIcon } from "./StorefrontIcons";
import { ProductCardGrid, buildMultiSkuSpuSet } from "./CatalogGrid";
import { ProductGridSkeleton } from "./StorefrontWidgets";
import { useRequestEpoch } from "../../utils/useRequestEpoch";
import { isAbortError } from "../merchant/merchantApi";

export function ShopView({
  merchantId,
  categories,
  onBackToMarket,
  onSelectProduct,
  onQuickAddToCart,
}: {
  merchantId: string;
  categories: CategoryOption[];
  onBackToMarket: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart?: (item: CatalogItem) => Promise<void>;
}) {
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scene, setScene] = useState<StorefrontScene>("ALL");
  const [shopCategory, setShopCategory] = useState("ALL");
  const [sortBy, setSortBy] = useState<StorefrontSort>("RECOMMENDED");
  const [shopQuery, setShopQuery] = useState("");
  const { nextEpoch, branchRequest, isCurrent } = useRequestEpoch(
    `${merchantId}|${scene}|${shopCategory}|${shopQuery.trim()}`,
  );

  useEffect(() => {
    setScene("ALL");
    setShopCategory("ALL");
    setSortBy("RECOMMENDED");
    setShopQuery("");
    setShop(null);
  }, [merchantId]);

  useEffect(() => {
    const { epoch, signal } = nextEpoch();
    setLoading(true);
    setLoadingMore(false);
    setError("");
    Promise.all([
      storefrontApi.loadShop(merchantId),
      storefrontApi.loadCatalogPage({
        merchantId,
        scene,
        category: shopCategory,
        q: shopQuery.trim(),
        signal,
      }),
    ])
      .then(([loadedShop, catalogPage]) => {
        if (!isCurrent(epoch)) return;
        setShop(loadedShop);
        setItems(catalogPage.items);
        setNextCursor(catalogPage.nextCursor);
      })
      .catch((cause) => {
        if (isAbortError(cause) || !isCurrent(epoch)) return;
        setError(translateStorefrontError(cause, "店铺信息暂时未能读取"));
      })
      .finally(() => {
        if (isCurrent(epoch)) setLoading(false);
      });
  }, [merchantId, scene, shopCategory, shopQuery, nextEpoch, isCurrent]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const { epoch, signal, finish } = branchRequest();
    setLoadingMore(true);
    try {
      const page = await storefrontApi.loadCatalogPage({
        merchantId,
        scene,
        category: shopCategory,
        q: shopQuery.trim(),
        cursor: nextCursor,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setError(translateStorefrontError(cause, "加载更多店内商品失败"));
    } finally {
      finish();
      if (isCurrent(epoch)) setLoadingMore(false);
    }
  };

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

  const filtered = useMemo(() => {
    const q = shopQuery.trim().toLowerCase();
    const matched = items.filter((item) => {
      if (scene !== "ALL" && item.scene !== scene) return false;
      if (shopCategory !== "ALL" && item.category !== shopCategory) return false;
      if (q && !item.title.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sortBy === "PRICE_ASC") {
      return [...matched].sort(
        (a, b) => lowestUnitPriceCents(a) - lowestUnitPriceCents(b),
      );
    }
    if (sortBy === "PRICE_DESC") {
      return [...matched].sort(
        (a, b) => lowestUnitPriceCents(b) - lowestUnitPriceCents(a),
      );
    }
    if (sortBy === "MOQ_ASC") {
      return [...matched].sort(
        (a, b) => (a.minOrderQty ?? 1) - (b.minOrderQty ?? 1),
      );
    }
    return matched;
  }, [items, scene, shopCategory, shopQuery, sortBy]);

  const wholesaleCount = items.filter((i) => i.scene === "WHOLESALE").length;
  const clearanceCount = items.filter((i) => i.scene === "CLEARANCE").length;
  const pickupPoints = useMemo(
    () => sortPickupPoints(shop?.pickupPoints),
    [shop?.pickupPoints],
  );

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
                {(shop.shopName || "店").slice(0, 1)}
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
                  全部在售 <em>{items.length}</em>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === "WHOLESALE"}
                  className={scene === "WHOLESALE" ? "is-active" : ""}
                  onClick={() => setScene("WHOLESALE")}
                >
                  源头批发 <em>{wholesaleCount}</em>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === "CLEARANCE"}
                  className={scene === "CLEARANCE" ? "is-active" : ""}
                  onClick={() => setScene("CLEARANCE")}
                >
                  企业清仓 <em>{clearanceCount}</em>
                </button>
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
                <span className="sf-result-count">
                  {nextCursor ? `已加载 ${filtered.length}+ 款` : `共 ${filtered.length} 款`}
                </span>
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
            <>
              <ProductCardGrid
                items={filtered}
                multiSkuKeys={multiSkuKeys}
                onSelectProduct={onSelectProduct}
                onQuickAddToCart={onQuickAddToCart}
              />
              {nextCursor && (
                <div className="sf-load-more-bar">
                  <button
                    type="button"
                    className="sf-btn sf-btn-outline"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                  >
                    {loadingMore ? "加载中…" : "加载更多店内商品"}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
