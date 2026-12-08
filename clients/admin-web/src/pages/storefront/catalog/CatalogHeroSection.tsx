import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import type { CategoryOption, LiveUser } from "../../../types";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrderBucket,
  CatalogItem,
  StorefrontScene,
} from "../storefrontTypes";
import {
  catalogImageIds,
  categoryNameOf,
  formatYuan,
  lowestUnitPriceCents,
} from "../storefrontFormat";
import {
  ProductPhoto,
  SfIcon,
  categoryIconName,
} from "../StorefrontIcons";
import { shouldShowOpenShopBanner } from "./catalogGridModel";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";

/** 商城首屏核心货源导览区：包含左侧全部分类导航、中部批发/清仓主视觉频道与右侧买家服务卡片。 */
export function CatalogHeroSection({
  user,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  buyerStats,
  enabledCategories,
  countByCategory,
  totalItemCount,
  selectedCategory,
  pickupOnly,
  wholesaleCount,
  clearanceCount,
  wholesaleHighlights,
  clearanceHighlights,
  onSceneChange,
  onCategoryChange,
  onPickupOnlyChange,
  onSelectProduct,
  onOpenAuth,
  onOpenShopApply,
  onOpenBuyerCenter,
}: {
  user: LiveUser | null;
  capabilities?: StorefrontCapabilities;
  buyerStats: BuyerLiveStats;
  enabledCategories: CategoryOption[];
  countByCategory: Map<string, number>;
  totalItemCount: number;
  selectedCategory: string;
  pickupOnly: boolean;
  wholesaleCount: number;
  clearanceCount: number;
  wholesaleHighlights: CatalogItem[];
  clearanceHighlights: CatalogItem[];
  onSceneChange: (next: StorefrontScene) => void;
  onCategoryChange: (code: string) => void;
  onPickupOnlyChange: (next: boolean) => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenShopApply: () => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
    inquirySub?: BuyerInquirySubTab,
  ) => void;
}) {
  const { ownerRejectedMerchant } = resolveMerchantEntry(user);
  const singleHeroChannel =
    Number(capabilities.wholesaleEnabled) + Number(capabilities.clearanceEnabled) === 1;
  return (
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
              <small>{totalItemCount}款</small>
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

      <div className={`sf-hero-showcase${singleHeroChannel ? " is-single" : ""}`}>
        {capabilities.wholesaleEnabled && (
          <div className="sf-channel-banner sf-channel-wholesale">
            <div className="sf-channel-copy">
              <span className="sf-channel-kicker">源头厂货 · 阶梯批价</span>
              <h2>
                {capabilities.externalMerchantEntryEnabled
                  ? "工厂与自营仓直采"
                  : "平台自营仓直采"}
              </h2>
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
        )}

        {capabilities.clearanceEnabled && (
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
        )}
      </div>

      <aside className="sf-service-card">
        <div className="sf-buyer-greet">
          <div className="sf-buyer-avatar">
            {user ? user.login.slice(0, 1).toUpperCase() : "采"}
          </div>
          <div>
            <strong>{user ? `Hi，${user.login}` : "采购中心"}</strong>
            <small>
              {capabilities.wholesaleEnabled && capabilities.clearanceEnabled
                ? "批发 · 清仓 · 自提"
                : capabilities.clearanceEnabled
                  ? "企业清仓 · 自提"
                  : "源头批发 · 自提"}
            </small>
          </div>
        </div>

        {user ? (
          <div
            className={`sf-user-kpi-grid${capabilities.clearanceEnabled ? "" : " is-three-col"}`}
          >
            <button
              type="button"
              onClick={() => onOpenBuyerCenter("orders", "PENDING_PAY")}
            >
              <b>{buyerStats.pendingPay}</b>
              <span>待付款</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
            >
              <b>{buyerStats.pendingReceive}</b>
              <span>待收货</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenBuyerCenter("orders", "PENDING_PICKUP")}
            >
              <b>{buyerStats.pendingPickup}</b>
              <span>待自提</span>
            </button>
            {capabilities.clearanceEnabled && (
              <button
                type="button"
                onClick={() =>
                  onOpenBuyerCenter(
                    "quotes",
                    "ALL",
                    (buyerStats.pendingQuoteCount ?? 0) === 0 &&
                      (buyerStats.pendingAppointmentCount ?? 0) > 0
                      ? "appointments"
                      : "quotes",
                  )
                }
              >
                <b>{buyerStats.activeInquiries}</b>
                <span>议价看货</span>
              </button>
            )}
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
            <span>
              {capabilities.externalMerchantEntryEnabled
                ? "实名核验源头工厂与商行"
                : "平台直营主体 · 实名核验直供"}
            </span>
          </li>
          <li>
            <SfIcon name="invoice" size={14} />
            <span>自营订单支持电子普票与专票</span>
          </li>
        </ul>

        {capabilities.externalMerchantEntryEnabled && shouldShowOpenShopBanner(user) && (
          <button
            type="button"
            className="sf-open-shop-banner"
            onClick={onOpenShopApply}
          >
            <SfIcon name="shop" size={15} />
            <span>
              {ownerRejectedMerchant
                ? "入驻申请已驳回 · 点击整改重提 >"
                : "工厂/批发商免费入驻 >"}
            </span>
          </button>
        )}
      </aside>
    </section>
  );
}
