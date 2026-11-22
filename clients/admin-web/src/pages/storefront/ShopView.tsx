import { useEffect, useMemo, useState } from "react";
import type { CategoryOption } from "../../types";
import type { CatalogItem, ShopDetail, StorefrontScene } from "./storefrontTypes";
import { categoryNameOf, sortPickupPoints } from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SellerBadge, SfIcon } from "./StorefrontIcons";
import { ProductCardGrid } from "./CatalogGrid";

export function ShopView({
  merchantId,
  categories,
  onBackToMarket,
  onSelectProduct,
}: {
  merchantId: string;
  categories: CategoryOption[];
  onBackToMarket: () => void;
  onSelectProduct: (item: CatalogItem) => void;
}) {
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scene, setScene] = useState<StorefrontScene>("ALL");
  const [shopQuery, setShopQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all([
      storefrontApi.loadShop(merchantId),
      storefrontApi.loadCatalog({ merchantId }),
    ])
      .then(([loadedShop, loadedItems]) => {
        if (cancelled) return;
        setShop(loadedShop);
        setItems(loadedItems);
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(translateStorefrontError(cause, "店铺信息暂时未能读取"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [merchantId]);

  const filtered = useMemo(() => {
    const q = shopQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (scene !== "ALL" && item.scene !== scene) return false;
      if (q && !item.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, scene, shopQuery]);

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
          返回源头大市场
        </button>
      </div>

      {loading ? (
        <div className="sf-state-box">
          <div className="sf-spinner" />
          <p>正在打开店铺主页与在售货源…</p>
        </div>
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
                  {(shop.categories ?? []).map((code) => (
                    <span key={code} className="sf-shop-cat-chip">
                      主营：{categoryNameOf(code, categories)}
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
                  <strong>可自提门店（{pickupPoints.length}家直营网点 · 免运费当面点货）</strong>
                </div>
                <div className="sf-shop-pickup-grid">
                  {pickupPoints.map((pt) => (
                    <div key={pt.id} className="sf-shop-pickup-item">
                      <b>{pt.name}</b>
                      <p>{pt.address}</p>
                      <small>
                        {pt.businessHours ? `营业时间 ${pt.businessHours}` : "支持预约自提"}
                        {pt.contactPhone ? ` · 门店电话 ${pt.contactPhone}` : ""}
                      </small>
                    </div>
                  ))}
                </div>
              </div>
            ) : shop.pickupAddress ? (
              <div className="sf-shop-pickup-panel sf-shop-pickup-single">
                <SfIcon name="location" size={15} />
                <span>发货与提货地址：{shop.pickupAddress}</span>
              </div>
            ) : null}
          </section>

          <section className="sf-shop-toolbar">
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

            <div className="sf-shop-search">
              <SfIcon name="search" size={15} />
              <input
                type="search"
                value={shopQuery}
                onChange={(e) => setShopQuery(e.target.value)}
                placeholder="搜本店商品名称…"
              />
            </div>
          </section>

          {filtered.length === 0 ? (
            <div className="sf-state-box">
              <h3>本店当前分类下暂无在售商品</h3>
              <p>可切换“全部在售”查看店铺其他货源</p>
            </div>
          ) : (
            <ProductCardGrid
              items={filtered}
              onSelectProduct={onSelectProduct}
              onOpenShop={() => undefined}
            />
          )}
        </>
      )}
    </div>
  );
}
