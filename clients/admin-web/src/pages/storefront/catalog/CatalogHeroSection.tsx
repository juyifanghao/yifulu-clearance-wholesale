import {
  ChevronRight,
  FileCheck2,
  FileText,
  Flame,
  Footprints,
  HardHat,
  Laptop,
  Layers,
  LayoutGrid,
  MapPin,
  Monitor,
  Package,
  Shirt,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
  User,
  UtensilsCrossed,
  Warehouse,
  Wrench,
} from "lucide-react";
import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import type { LiveUser } from "../../../types";
import {
  PriceDisplay,
  ProductPhoto,
  SF_CONTAINER,
} from "../StorefrontPrimitives";
import { catalogImageIds, lowestUnitPriceCents } from "../storefrontFormat";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrderBucket,
  CatalogItem,
  StorefrontCapabilities,
  StorefrontScene,
} from "../storefrontTypes";
import {
  HERO_CATEGORY_SHORTCUTS,
  resolveClearanceTrustTag,
  resolveConsumableTag,
  resolveHotWholesaleTag,
  type HeroCategoryShortcut,
  type HeroSceneCardData,
} from "./catalogGridModel";

function renderHeroCategoryIcon(iconKey: HeroCategoryShortcut["iconKey"]) {
  const props = {
    size: 15,
    className:
      "shrink-0 text-ink-body group-hover:text-brand-storefront transition-colors",
  };
  switch (iconKey) {
    case "GENERAL":
      return <ShoppingBag {...props} />;
    case "HARDWARE":
      return <Wrench {...props} />;
    case "APPAREL":
      return <Shirt {...props} />;
    case "OFFICE":
      return <FileText {...props} />;
    case "PACKAGING":
      return <Package {...props} />;
    case "EQUIPMENT":
      return <Monitor {...props} />;
    case "KITCHEN":
      return <UtensilsCrossed {...props} />;
    case "DISPLAY":
      return <Layers {...props} />;
    case "SAFETY":
      return <HardHat {...props} />;
    case "RACK":
      return <Warehouse {...props} />;
    case "STORE_SUPPLY":
      return <Store {...props} />;
    case "DIGITAL_OFFICE":
      return <Laptop {...props} />;
  }
}

export function CatalogHeroSection({
  user,
  capabilities,
  selectedCategory,
  heroSceneCards,
  hotWholesaleItems,
  clearanceBentoItems,
  fastConsumableItems,
  buyerStats,
  favoriteCount,
  footprintCount,
  onSelectCategory,
  onSceneChange,
  onTogglePickupOnly,
  onScrollToCatalog,
  onSelectProduct,
  onOpenAuth,
  onOpenBuyerCenter,
  onOpenShopApply,
  onSwitchMerchant,
  onOpenFavorites,
  onOpenFootprints,
}: {
  user: LiveUser | null;
  capabilities: StorefrontCapabilities;
  selectedCategory: string;
  heroSceneCards: HeroSceneCardData[];
  hotWholesaleItems: CatalogItem[];
  clearanceBentoItems: CatalogItem[];
  fastConsumableItems: CatalogItem[];
  buyerStats: BuyerLiveStats;
  favoriteCount: number;
  footprintCount: number;
  onSelectCategory: (code: string) => void;
  onSceneChange: (scene: StorefrontScene) => void;
  onTogglePickupOnly: (val: boolean) => void;
  onScrollToCatalog: () => void;
  onSelectProduct: (item: CatalogItem) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
    inquirySub?: BuyerInquirySubTab,
  ) => void;
  onOpenShopApply: () => void;
  onSwitchMerchant: () => void;
  onOpenFavorites: () => void;
  onOpenFootprints: () => void;
}) {
  const { hasMerchantCenter, ownerRejectedMerchant } = resolveMerchantEntry(user);

  const bannerTitle =
    capabilities.wholesaleEnabled && capabilities.clearanceEnabled
      ? "源头厂货 & 企业撤场清仓"
      : capabilities.wholesaleEnabled
        ? "源头厂货 & 自营直采"
        : "企业撤场清仓 & 尾货特卖";

  const handleSceneCardClick = (card: HeroSceneCardData) => {
    if (card.id === "factory") {
      if (capabilities.wholesaleEnabled) onSceneChange("WHOLESALE");
      else onScrollToCatalog();
      return;
    }
    if (card.id === "equipment") {
      onSelectCategory("EQUIPMENT");
      onScrollToCatalog();
      return;
    }
    if (card.id === "clearance") {
      if (capabilities.clearanceEnabled) onSceneChange("CLEARANCE");
      else onScrollToCatalog();
      return;
    }
    onTogglePickupOnly(true);
    onScrollToCatalog();
  };

  return (
    <section
      aria-label="商城首屏精选导购"
      className={`${SF_CONTAINER} grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-[224px_minmax(0,1fr)_260px]`}
    >
      {/* ② 左侧双列紧凑分类导航（隐藏低 SKU 计数与重复「全部货源」） */}
      <aside
        aria-label="全部分类导航"
        className="flex h-full flex-col rounded-2xl border border-[#ffe4d4] bg-white p-3.5 shadow-[0_8px_24px_rgba(255,80,0,0.06)]"
      >
        <button
          type="button"
          className="mb-2.5 flex items-center gap-2 px-1 text-left text-sm font-bold text-ink-storefront transition-colors hover:text-brand-storefront"
          onClick={() => {
            onSelectCategory("ALL");
            onScrollToCatalog();
          }}
        >
          <LayoutGrid size={16} className="text-brand-storefront" />
          <span>全部分类</span>
        </button>

        <div className="grid flex-1 grid-cols-2 content-between gap-x-1 gap-y-1.5">
          {HERO_CATEGORY_SHORTCUTS.map((entry) => {
            const active =
              selectedCategory === entry.categoryCode &&
              entry.id === entry.categoryCode.toLowerCase();
            return (
              <button
                key={entry.id}
                type="button"
                className={`group flex items-center gap-1.5 rounded-lg px-2 py-2 text-left text-console transition-colors ${
                  active
                    ? "bg-brand-storefront-soft font-semibold text-brand-storefront"
                    : "font-medium text-ink-storefront hover:bg-[#fff5ee] hover:text-brand-storefront"
                }`}
                onClick={() => {
                  onSelectCategory(entry.categoryCode);
                  onScrollToCatalog();
                }}
              >
                {renderHeroCategoryIcon(entry.iconKey)}
                <span className="truncate">{entry.label}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* ③ 中部黄金首屏双层 Bento 网格 */}
      <div className="flex min-w-0 flex-col gap-3">
        {/* 上层：全宽暖橙活动主 KV + 4 张白底场景方卡 */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#ff4a00] via-[#ff6214] to-[#ff8736] p-4 shadow-[0_10px_28px_rgba(255,80,0,0.18)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-12 -right-8 h-40 w-40 rounded-full bg-white/12 blur-2xl"
          />
          <div className="relative flex flex-col gap-3.5 xl:flex-row xl:items-center xl:justify-between">
            <div className="shrink-0 space-y-1.5 text-white xl:max-w-[270px]">
              <h1 className="text-[22px] leading-snug font-extrabold tracking-tight text-white">
                {bannerTitle}
              </h1>
              <p className="text-console font-medium text-white/90">
                阶梯批价 · 到店自提免运费
              </p>
              <div className="pt-1.5">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-white/40 bg-white/20 px-4 py-1.5 text-dense font-bold text-white backdrop-blur-xs transition-colors hover:bg-white/30"
                  onClick={onScrollToCatalog}
                >
                  立即选品
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>

            {/* 4 张垂类白底商品方卡 */}
            <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4 xl:max-w-[468px]">
              {heroSceneCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className="group flex flex-col items-center rounded-xl bg-white p-1.5 text-center shadow-[0_4px_12px_rgba(140,36,0,0.14)] transition-transform duration-150 hover:-translate-y-0.5"
                  onClick={() => handleSceneCardClick(card)}
                >
                  <div className="aspect-square w-full overflow-hidden rounded-lg bg-[#f8f9fb]">
                    {card.item ? (
                      <ProductPhoto
                        listingId={card.item.id}
                        imageId={catalogImageIds(card.item)[0]}
                        publicUrl={card.item.publicUrl}
                        category={card.item.category}
                        title={card.item.title}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-brand-storefront/40">
                        <Package size={24} />
                      </div>
                    )}
                  </div>
                  <span className="mt-1.5 w-full truncate text-dense font-bold text-ink-storefront group-hover:text-brand-storefront">
                    {card.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 下层：3 列高密度榜单货盘（源头直采热榜 / 企业撤场清仓 / 爆款快消耗材） */}
        <div className="grid flex-1 grid-cols-1 gap-3 md:grid-cols-3">
          {/* 第 1 列：源头直采热榜（3 行横向商品卡） */}
          <div className="flex flex-col rounded-2xl border border-[#ffe4d4] bg-gradient-to-b from-[#fff5ef] via-white to-white p-3 shadow-[0_6px_20px_rgba(255,80,0,0.05)]">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#ff5000] text-white">
                  <Flame size={12} />
                </span>
                <h2 className="text-sm font-extrabold text-ink-storefront">
                  源头直采热榜
                </h2>
              </div>
              {capabilities.wholesaleEnabled && (
                <button
                  type="button"
                  className="inline-flex items-center text-caption font-medium text-ink-muted transition-colors hover:text-brand-storefront"
                  onClick={() => onSceneChange("WHOLESALE")}
                >
                  更多
                  <ChevronRight size={12} />
                </button>
              )}
            </div>

            <div className="flex flex-1 flex-col justify-between gap-2">
              {hotWholesaleItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="group flex items-center gap-2.5 rounded-xl border border-transparent bg-[#fafbfc] p-1.5 text-left transition-all hover:border-[#ffd2b8] hover:bg-[#fff8f4]"
                  onClick={() => onSelectProduct(item)}
                >
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                    <ProductPhoto
                      listingId={item.id}
                      imageId={catalogImageIds(item)[0]}
                      publicUrl={item.publicUrl}
                      category={item.category}
                      title={item.title}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="truncate text-dense font-semibold text-ink-storefront group-hover:text-brand-storefront">
                      {item.title}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <PriceDisplay
                        cents={lowestUnitPriceCents(item)}
                        size="sm"
                        suffix={item.scene === "WHOLESALE" ? "起" : undefined}
                      />
                      <span className="rounded bg-[#fff1e8] px-1.5 py-0.5 text-[10px] leading-none font-semibold text-[#e64a00]">
                        {resolveHotWholesaleTag(item)}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
              {hotWholesaleItems.length === 0 && (
                <div className="flex flex-1 items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                  源头热榜商品上新中
                </div>
              )}
            </div>
          </div>

          {/* 第 2 列：企业撤场清仓（2×2 高密度方卡 + 信任背书小角标） */}
          <div className="flex flex-col rounded-2xl border border-[#ffe4d4] bg-gradient-to-b from-[#fff5ef] via-white to-white p-3 shadow-[0_6px_20px_rgba(255,80,0,0.05)]">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#ff6a1a] text-white">
                  <Tag size={12} />
                </span>
                <h2 className="text-sm font-extrabold text-ink-storefront">
                  {capabilities.clearanceEnabled ? "企业撤场清仓" : "阶梯批价优选"}
                </h2>
              </div>
              {capabilities.clearanceEnabled && (
                <button
                  type="button"
                  className="inline-flex items-center text-caption font-medium text-ink-muted transition-colors hover:text-brand-storefront"
                  onClick={() => onSceneChange("CLEARANCE")}
                >
                  更多
                  <ChevronRight size={12} />
                </button>
              )}
            </div>

            <div className="grid flex-1 grid-cols-2 gap-2">
              {clearanceBentoItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="group flex flex-col overflow-hidden rounded-xl border border-transparent bg-[#fafbfc] p-1.5 text-left transition-all hover:border-[#ffd2b8] hover:bg-[#fff8f4]"
                  onClick={() => onSelectProduct(item)}
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                    <ProductPhoto
                      listingId={item.id}
                      imageId={catalogImageIds(item)[0]}
                      publicUrl={item.publicUrl}
                      category={item.category}
                      title={item.title}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="absolute top-0 left-0 max-w-full truncate rounded-br-lg bg-[#ff6b22]/90 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white">
                      {resolveClearanceTrustTag(item)}
                    </span>
                  </div>
                  <div className="mt-1.5 truncate text-caption font-semibold text-ink-storefront group-hover:text-brand-storefront">
                    {item.title}
                  </div>
                  <div className="mt-0.5">
                    <PriceDisplay
                      cents={lowestUnitPriceCents(item)}
                      size="sm"
                    />
                  </div>
                </button>
              ))}
              {clearanceBentoItems.length === 0 && (
                <div className="col-span-2 flex items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                  清仓专场货源上新中
                </div>
              )}
            </div>
          </div>

          {/* 第 3 列：爆款快消耗材（2×2 高密度方卡 + 起批量小角标） */}
          <div className="flex flex-col rounded-2xl border border-[#ffe4d4] bg-gradient-to-b from-[#fff5ef] via-white to-white p-3 shadow-[0_6px_20px_rgba(255,80,0,0.05)]">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#ff7a1f] text-white">
                  <Sparkles size={12} />
                </span>
                <h2 className="text-sm font-extrabold text-ink-storefront">
                  爆款快消耗材
                </h2>
              </div>
              <button
                type="button"
                className="inline-flex items-center text-caption font-medium text-ink-muted transition-colors hover:text-brand-storefront"
                onClick={() => {
                  onSelectCategory("PACKAGING");
                  onScrollToCatalog();
                }}
              >
                更多
                <ChevronRight size={12} />
              </button>
            </div>

            <div className="grid flex-1 grid-cols-2 gap-2">
              {fastConsumableItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="group flex flex-col overflow-hidden rounded-xl border border-transparent bg-[#fafbfc] p-1.5 text-left transition-all hover:border-[#ffd2b8] hover:bg-[#fff8f4]"
                  onClick={() => onSelectProduct(item)}
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                    <ProductPhoto
                      listingId={item.id}
                      imageId={catalogImageIds(item)[0]}
                      publicUrl={item.publicUrl}
                      category={item.category}
                      title={item.title}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="absolute top-0 left-0 max-w-full truncate rounded-br-lg bg-[#ff7d2e]/90 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white">
                      {resolveConsumableTag(item)}
                    </span>
                  </div>
                  <div className="mt-1.5 truncate text-caption font-semibold text-ink-storefront group-hover:text-brand-storefront">
                    {item.title}
                  </div>
                  <div className="mt-0.5">
                    <PriceDisplay
                      cents={lowestUnitPriceCents(item)}
                      size="sm"
                      suffix={item.scene === "WHOLESALE" ? "起" : undefined}
                    />
                  </div>
                </button>
              ))}
              {fastConsumableItems.length === 0 && (
                <div className="col-span-2 flex items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                  爆款耗材货源上新中
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ④ 右侧统一暖色买家工作台（严格等高 + 浅暖橙自提条 + 高对比主按钮 + 底部 4 宫格高频入口） */}
      <aside
        aria-label="买家快捷工作台"
        className="flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-[#ffe4d4] bg-white shadow-[0_8px_24px_rgba(255,80,0,0.06)]"
      >
        {/* 顶部暖杏渐变身份区 */}
        <div className="bg-gradient-to-b from-[#ffefe3] via-[#fff7f1] to-white px-4 pt-4 pb-3">
          {user ? (
            <div className="flex items-center gap-3">
              <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ff7a29] to-[#ff4d00] text-base font-extrabold text-white shadow-xs">
                {(user.login[0] || "U").toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-sm font-bold text-ink-storefront">
                  Hi, {user.login}
                </strong>
                <button
                  type="button"
                  className="mt-0.5 text-caption font-medium text-[#b45309] transition-colors hover:text-brand-storefront"
                  onClick={() => onOpenBuyerCenter("orders")}
                >
                  买家中心 · 尊享特惠
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#ffe6d5] text-brand-storefront">
                  <User size={20} />
                </div>
                <div className="min-w-0">
                  <strong className="block text-sm font-bold text-ink-storefront">
                    Hi，欢迎来到易富路
                  </strong>
                  <span className="text-caption text-ink-muted">
                    源头批发 · 企业清仓 · 免费入驻
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="inline-flex h-8.5 items-center justify-center rounded-full bg-gradient-to-r from-[#ff6a00] to-[#ff4d00] text-dense font-bold text-white shadow-xs transition-opacity hover:opacity-95"
                  onClick={() => onOpenAuth("login")}
                >
                  会员登录
                </button>
                <button
                  type="button"
                  className="inline-flex h-8.5 items-center justify-center rounded-full border border-[#ffc7ad] bg-white text-dense font-semibold text-brand-storefront transition-colors hover:bg-[#fff4ee]"
                  onClick={() => onOpenAuth("register")}
                >
                  免费注册
                </button>
              </div>
            </div>
          )}

          {/* 核心 4 项采购状态指标 */}
          <div className="mt-4 grid grid-cols-4 gap-1 rounded-xl bg-white/85 px-1 py-2 ring-1 ring-[#ffe6d6]">
            <button
              type="button"
              className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-[#fff4ee]"
              onClick={() => onOpenBuyerCenter("orders", "PENDING_PAY")}
            >
              <span className="text-[11px] text-ink-muted">待付款</span>
              <strong className="mt-0.5 text-[15px] font-extrabold text-brand-storefront tabular-nums">
                {user ? buyerStats.pendingPay : 0}
              </strong>
            </button>
            <button
              type="button"
              className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-[#fff4ee]"
              onClick={() => onOpenBuyerCenter("orders", "PENDING_PICKUP")}
            >
              <span className="text-[11px] text-ink-muted">待自提</span>
              <strong className="mt-0.5 text-[15px] font-extrabold text-brand-storefront tabular-nums">
                {user ? buyerStats.pendingPickup : 0}
              </strong>
            </button>
            <button
              type="button"
              className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-[#fff4ee]"
              onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
            >
              <span className="text-[11px] text-ink-muted">待收货</span>
              <strong className="mt-0.5 text-[15px] font-extrabold text-brand-storefront tabular-nums">
                {user ? buyerStats.pendingReceive : 0}
              </strong>
            </button>
            {capabilities.clearanceEnabled ? (
              <button
                type="button"
                className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-[#fff4ee]"
                onClick={() => onOpenBuyerCenter("quotes", "ALL", "quotes")}
              >
                <span className="text-[11px] text-ink-muted">议价看货</span>
                <strong className="mt-0.5 text-[15px] font-extrabold text-brand-storefront tabular-nums">
                  {user ? buyerStats.activeInquiries : 0}
                </strong>
              </button>
            ) : (
              <button
                type="button"
                className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-[#fff4ee]"
                onClick={() => onOpenBuyerCenter("invoices")}
              >
                <span className="text-[11px] text-ink-muted">开票记录</span>
                <strong className="mt-0.5 text-[15px] font-extrabold text-brand-storefront tabular-nums">
                  {user ? buyerStats.pendingPay + buyerStats.pendingReceive : 0}
                </strong>
              </button>
            )}
          </div>
        </div>

        {/* 中部统一浅暖橙自提服务条 + 高对比度橙色入驻主按钮 */}
        <div className="space-y-3 px-4 py-2">
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-xl border border-[#ffd8c2] bg-[#fff5ee] px-3 py-2 text-left text-caption font-semibold text-[#c2410c] transition-colors hover:border-[#ffb38a] hover:bg-[#ffebde]"
            onClick={() => {
              onTogglePickupOnly(true);
              onScrollToCatalog();
            }}
          >
            <Truck size={14} className="shrink-0 text-brand-storefront" />
            <span className="truncate">支持到店自提免运费 · 凭提货码取货</span>
          </button>

          {hasMerchantCenter && !ownerRejectedMerchant ? (
            <button
              type="button"
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff6a00] to-[#ff4b00] px-4 text-console font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.26)] transition-opacity hover:opacity-95"
              onClick={onSwitchMerchant}
            >
              <Store size={15} />
              进入商家工作台
            </button>
          ) : (
            <button
              type="button"
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff6a00] to-[#ff4b00] px-4 text-console font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.26)] transition-opacity hover:opacity-95"
              onClick={onOpenShopApply}
            >
              {ownerRejectedMerchant
                ? "重新提交开店申请"
                : "工厂/批发商免费入驻"}
            </button>
          )}
        </div>

        {/* 底部 4 宫格高频快捷入口（收藏 / 足迹 / 自提点 / 专票） */}
        <div className="mt-2 grid grid-cols-4 gap-1 border-t border-[#f3ece7] bg-[#fffcfb] px-2.5 py-3">
          <button
            type="button"
            className="relative flex flex-col items-center gap-1 rounded-lg py-1.5 text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={onOpenFavorites}
          >
            <Star size={18} strokeWidth={1.8} />
            <span className="text-[11px] font-medium">收藏</span>
            {favoriteCount > 0 && (
              <span className="absolute top-0.5 right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-storefront px-1 text-[9px] font-bold text-white">
                {favoriteCount > 99 ? "99+" : favoriteCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="relative flex flex-col items-center gap-1 rounded-lg py-1.5 text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={onOpenFootprints}
          >
            <Footprints size={18} strokeWidth={1.8} />
            <span className="text-[11px] font-medium">足迹</span>
            {footprintCount > 0 && (
              <span className="absolute top-0.5 right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ff8a4c] px-1 text-[9px] font-bold text-white">
                {footprintCount > 99 ? "99+" : footprintCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="flex flex-col items-center gap-1 rounded-lg py-1.5 text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={() => {
              onTogglePickupOnly(true);
              onScrollToCatalog();
            }}
          >
            <MapPin size={18} strokeWidth={1.8} />
            <span className="text-[11px] font-medium">自提点</span>
          </button>

          <button
            type="button"
            className="flex flex-col items-center gap-1 rounded-lg py-1.5 text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={() => onOpenBuyerCenter("invoices")}
          >
            <FileCheck2 size={18} strokeWidth={1.8} />
            <span className="text-[11px] font-medium">专票</span>
          </button>
        </div>
      </aside>
    </section>
  );
}
