import {
  ArrowRight,
  LayoutGrid,
  MapPin,
  Receipt,
  ShieldCheck,
  Store,
} from "lucide-react";
import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import type { CategoryOption, LiveUser } from "../../../types";
import {
  CategoryLucideIcon,
  ProductPhoto,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SF_CONTAINER,
} from "../StorefrontPrimitives";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";
import {
  catalogImageIds,
  categoryNameOf,
  formatYuan,
  lowestUnitPriceCents,
} from "../storefrontFormat";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrderBucket,
  CatalogItem,
  StorefrontScene,
} from "../storefrontTypes";
import { shouldShowOpenShopBanner } from "./catalogGridModel";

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
    Number(capabilities.wholesaleEnabled) +
      Number(capabilities.clearanceEnabled) ===
    1;

  return (
    <section
      className={`${SF_CONTAINER} grid grid-cols-1 gap-4 lg:grid-cols-[216px_minmax(0,1fr)_256px]`}
      aria-label="核心货源导览"
    >
      <aside className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        <div className="flex items-center gap-2 border-b border-line bg-canvas-subtle px-3.5 py-2.5 text-console font-bold text-ink-storefront">
          <LayoutGrid size={15} className="text-brand-storefront" />
          <span>全部分类</span>
        </div>
        <ul className="flex-1 divide-y divide-line/60 p-1.5">
          <li>
            <button
              type="button"
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-dense transition-colors ${
                selectedCategory === "ALL"
                  ? "bg-brand-storefront-soft font-bold text-brand-storefront"
                  : "text-ink-secondary hover:bg-canvas-subtle hover:text-brand-storefront"
              }`}
              onClick={() => onCategoryChange("ALL")}
            >
              <span className="flex items-center gap-2">
                <LayoutGrid size={14} />
                <span>全部货源</span>
              </span>
              <small className="text-2xs text-ink-muted">
                {totalItemCount}款
              </small>
            </button>
          </li>
          {enabledCategories.map((cat) => {
            const label = categoryNameOf(cat.code, enabledCategories);
            const itemCount = countByCategory.get(cat.code) ?? 0;
            const active = selectedCategory === cat.code;
            return (
              <li key={cat.code}>
                <button
                  type="button"
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-dense transition-colors ${
                    active
                      ? "bg-brand-storefront-soft font-bold text-brand-storefront"
                      : "text-ink-secondary hover:bg-canvas-subtle hover:text-brand-storefront"
                  }`}
                  onClick={() => onCategoryChange(cat.code)}
                >
                  <span className="flex items-center gap-2">
                    <CategoryLucideIcon code={cat.code} size={14} />
                    <span>{label}</span>
                  </span>
                  <small className="text-2xs text-ink-muted">
                    {itemCount}款
                  </small>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <div
        className={`grid gap-3.5 ${
          singleHeroChannel ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
        }`}
      >
        {capabilities.wholesaleEnabled && (
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-brand-storefront-border bg-gradient-to-br from-[#fff5ef] via-white to-[#ffe8dc] p-5 shadow-card">
            <div className="space-y-1.5">
              <span className="inline-block rounded-full bg-brand-storefront px-2.5 py-0.5 text-2xs font-bold text-white">
                源头厂货 · 阶梯批价
              </span>
              <h2 className="text-xl font-extrabold text-ink-storefront">
                {capabilities.externalMerchantEntryEnabled
                  ? "工厂与自营仓直采"
                  : "平台自营仓直采"}
              </h2>
              <p className="text-dense text-ink-secondary">
                多规格批量采购 · 阶梯批价 · 同店混批
              </p>
              <button
                type="button"
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-brand-storefront px-3.5 py-1.5 text-dense font-bold text-white shadow-xs transition-colors hover:bg-brand-storefront-hover"
                onClick={() => onSceneChange("WHOLESALE")}
              >
                进入源头批发 ({wholesaleCount})
                <ArrowRight size={14} />
              </button>
            </div>
            {wholesaleHighlights.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {wholesaleHighlights.map((item) => {
                  const imgs = catalogImageIds(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="group flex flex-col items-center gap-1 rounded-lg border border-white/80 bg-white/90 p-1.5 text-center shadow-2xs transition-transform hover:-translate-y-0.5"
                      onClick={() => onSelectProduct(item)}
                    >
                      <ProductPhoto
                        listingId={item.id}
                        imageId={imgs[0]}
                        publicUrl={item.publicUrl}
                        fallbackImageId={item.images?.[0]}
                        category={item.category}
                        title={item.title}
                        className="aspect-square w-full rounded-md"
                      />
                      <span className="text-caption font-bold text-brand-storefront">
                        ¥{formatYuan(lowestUnitPriceCents(item))}起
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {capabilities.clearanceEnabled && (
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-rose-200 bg-gradient-to-br from-status-crimson-soft via-white to-rose-100/70 p-5 shadow-card">
            <div className="space-y-1.5">
              <span className="inline-block rounded-full bg-status-crimson px-2.5 py-0.5 text-2xs font-bold text-white">
                撤场设备 · 尾货特卖
              </span>
              <h2 className="text-xl font-extrabold text-ink-storefront">
                企业闲置与尾货清仓
              </h2>
              <p className="text-dense text-ink-secondary">
                实拍成色 · 支持议价与现场看货
              </p>
              <button
                type="button"
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-status-crimson px-3.5 py-1.5 text-dense font-bold text-white shadow-xs transition-colors hover:bg-rose-700"
                onClick={() => onSceneChange("CLEARANCE")}
              >
                进入清仓频道 ({clearanceCount})
                <ArrowRight size={14} />
              </button>
            </div>
            {clearanceHighlights.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {clearanceHighlights.map((item) => {
                  const imgs = catalogImageIds(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="group flex flex-col items-center gap-1 rounded-lg border border-white/80 bg-white/90 p-1.5 text-center shadow-2xs transition-transform hover:-translate-y-0.5"
                      onClick={() => onSelectProduct(item)}
                    >
                      <ProductPhoto
                        listingId={item.id}
                        imageId={imgs[0]}
                        publicUrl={item.publicUrl}
                        fallbackImageId={item.disclosure?.images?.[0]}
                        category={item.category}
                        title={item.title}
                        className="aspect-square w-full rounded-md"
                      />
                      <span className="text-caption font-bold text-status-crimson">
                        ¥{formatYuan(item.priceCents)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-storefront text-sm font-extrabold text-white">
              {user ? user.login.slice(0, 1).toUpperCase() : "采"}
            </div>
            <div className="min-w-0">
              <strong className="block truncate text-console font-bold text-ink-storefront">
                {user ? `Hi，${user.login}` : "采购中心"}
              </strong>
              <small className="text-caption text-ink-muted">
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
              className={`grid gap-1.5 rounded-lg bg-canvas-subtle p-2 text-center ${
                capabilities.clearanceEnabled ? "grid-cols-4" : "grid-cols-3"
              }`}
            >
              <button
                type="button"
                className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-surface"
                onClick={() => onOpenBuyerCenter("orders", "PENDING_PAY")}
              >
                <b className="text-sm font-extrabold text-brand-storefront">
                  {buyerStats.pendingPay}
                </b>
                <span className="text-2xs text-ink-muted">待付款</span>
              </button>
              <button
                type="button"
                className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-surface"
                onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
              >
                <b className="text-sm font-extrabold text-ink-storefront">
                  {buyerStats.pendingReceive}
                </b>
                <span className="text-2xs text-ink-muted">待收货</span>
              </button>
              <button
                type="button"
                className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-surface"
                onClick={() => onOpenBuyerCenter("orders", "PENDING_PICKUP")}
              >
                <b className="text-sm font-extrabold text-ink-storefront">
                  {buyerStats.pendingPickup}
                </b>
                <span className="text-2xs text-ink-muted">待自提</span>
              </button>
              {capabilities.clearanceEnabled && (
                <button
                  type="button"
                  className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-surface"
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
                  <b className="text-sm font-extrabold text-ink-storefront">
                    {buyerStats.activeInquiries}
                  </b>
                  <span className="text-2xs text-ink-muted">议价看货</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={SF_BTN_PRIMARY_SM}
                onClick={() => onOpenAuth("login")}
              >
                会员登录
              </button>
              <button
                type="button"
                className={SF_BTN_OUTLINE_SM}
                onClick={() => onOpenAuth("register")}
              >
                免费注册
              </button>
            </div>
          )}

          <div className="rounded-lg border border-emerald-200 bg-status-success-soft/70 p-2.5">
            <div className="flex items-center gap-1.5 text-dense font-bold text-status-success-ink">
              <MapPin size={14} />
              <b>支持到店自提免运费</b>
            </div>
            <p className="mt-0.5 text-caption text-status-success-ink/85">
              下单后凭 8 位提货码到店取货
            </p>
            <button
              type="button"
              className="mt-1 text-caption font-semibold text-status-success-emerald hover:underline"
              onClick={() => onPickupOnlyChange(!pickupOnly)}
            >
              {pickupOnly ? "查看全部商品" : "只看到店自提 >"}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <ul className="space-y-1.5 border-t border-line pt-2.5 text-caption text-ink-muted">
            <li className="flex items-center gap-1.5">
              <ShieldCheck size={13} className="shrink-0 text-brand-storefront" />
              <span>
                {capabilities.externalMerchantEntryEnabled
                  ? "实名核验源头工厂与商行"
                  : "平台直营主体 · 实名核验直供"}
              </span>
            </li>
            <li className="flex items-center gap-1.5">
              <Receipt size={13} className="shrink-0 text-brand-storefront" />
              <span>自营订单支持电子普票与专票</span>
            </li>
          </ul>

          {capabilities.externalMerchantEntryEnabled &&
            shouldShowOpenShopBanner(user) && (
              <button
                type="button"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-brand-storefront-border bg-brand-storefront-soft px-3 py-1.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                onClick={onOpenShopApply}
              >
                <Store size={14} />
                <span>
                  {ownerRejectedMerchant
                    ? "入驻申请已驳回 · 点击整改重提 >"
                    : "工厂/批发商免费入驻 >"}
                </span>
              </button>
            )}
        </div>
      </aside>
    </section>
  );
}
