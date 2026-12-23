import {
  Box,
  Camera,
  ChevronRight,
  FileCheck2,
  FileText,
  Flame,
  Footprints,
  Handshake,
  HardHat,
  Laptop,
  Layers,
  LayoutGrid,
  MapPin,
  Monitor,
  Package,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Smile,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
  UtensilsCrossed,
  Warehouse,
  Wrench,
} from "lucide-react";
import { BRAND } from "../../../generated/brand";
import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import type { CategoryOption, LiveUser } from "../../../types";
import {
  PriceDisplay,
  ProductPhoto,
  SF_CONTAINER,
} from "../StorefrontPrimitives";
import { catalogImageIds, itemUnitLabel, moqUnitPriceCentsOf } from "../storefrontFormat";
import {
  isFactorySellerEnabled,
  isSelfOperatedOnly,
  type BuyerCenterTab,
  type BuyerInquirySubTab,
  type BuyerLiveStats,
  type BuyerOrderBucket,
  type CatalogItem,
  type StorefrontCapabilities,
  type StorefrontScene,
} from "../storefrontTypes";
import {
  resolveClearanceTrustTag,
  resolveConsumableTag,
  resolveHeroCategoryShortcuts,
  resolveHotWholesaleTag,
  type HeroCategoryShortcut,
  type HeroSceneCardData,
} from "./catalogGridModel";

function renderHeroCategoryIcon(iconKey: HeroCategoryShortcut["iconKey"]) {
  const props = {
    size: 15,
    strokeWidth: 1.75,
    className:
      "shrink-0 text-[#4B5563] transition-colors group-hover:text-[#FF5500]",
    "aria-hidden": true as const,
  };
  switch (iconKey) {
    case "GENERAL":
      return <ShoppingBag {...props} />;
    case "CLEANING":
      return <Sparkles {...props} />;
    case "HARDWARE":
      return <Wrench {...props} />;
    case "SAFETY":
      return <HardHat {...props} />;
    case "APPAREL":
      return <Shirt {...props} />;
    case "WORKWEAR":
      return <ShieldCheck {...props} />;
    case "OFFICE":
      return <FileText {...props} />;
    case "STORE_SUPPLY":
      return <Store {...props} />;
    case "PACKAGING":
      return <Package {...props} />;
    case "CRATE":
      return <Box {...props} />;
    case "EQUIPMENT":
      return <Monitor {...props} />;
    case "KITCHEN":
      return <UtensilsCrossed {...props} />;
    case "DISPLAY":
      return <Layers {...props} />;
    case "RACK":
      return <Warehouse {...props} />;
    case "SECURITY":
      return <Camera {...props} />;
    case "CUSTOM":
      return <LayoutGrid {...props} />;
    case "DIGITAL_OFFICE":
      return <Laptop {...props} />;
  }
}

export function CatalogHeroSection({
  user,
  capabilities,
  visibleCategories = [],
  categoriesLoaded = false,
  selectedCategory,
  heroSceneCards,
  hotWholesaleItems,
  clearanceBentoItems,
  fastConsumableItems,
  buyerStats,
  buyerStatsError = "",
  onRetryBuyerStats,
  favoriteCount,
  footprintCount,
  onSelectCategory,
  onSceneChange,
  onTogglePickupOnly,
  onScrollToCatalog,
  onSelectProduct,
  onOpenAuth,
  onOpenBuyerCenter,
  onSwitchMerchant,
  onOpenFavorites,
  onOpenFootprints,
}: {
  user: LiveUser | null;
  capabilities: StorefrontCapabilities;
  visibleCategories?: CategoryOption[];
  categoriesLoaded?: boolean;
  selectedCategory: string;
  heroSceneCards: HeroSceneCardData[];
  hotWholesaleItems: CatalogItem[];
  clearanceBentoItems: CatalogItem[];
  fastConsumableItems: CatalogItem[];
  buyerStats: BuyerLiveStats;
  buyerStatsError?: string;
  onRetryBuyerStats?: () => void;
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
  onOpenShopApply?: () => void;
  onSwitchMerchant: () => void;
  onOpenFavorites: () => void;
  onOpenFootprints: () => void;
}) {
  const { hasMerchantCenter, ownerRejectedMerchant } = resolveMerchantEntry(user);
  const factoryEnabled = isFactorySellerEnabled(capabilities);
  const selfOpOnly = isSelfOperatedOnly(capabilities);
  const enabledCategoryCodes = new Set(
    visibleCategories
      .filter((cat) => cat.enabled !== false)
      .map((cat) => cat.code),
  );
  const packagingEnabled =
    !categoriesLoaded || enabledCategoryCodes.has("PACKAGING");
  const equipmentEnabled =
    !categoriesLoaded || enabledCategoryCodes.has("EQUIPMENT");
  const heroCategoryShortcuts = resolveHeroCategoryShortcuts(
    visibleCategories,
    categoriesLoaded,
  );
  const hasPartialStatsError = Boolean(
    buyerStats.ordersError ||
      buyerStats.inquiriesError ||
      buyerStats.invoicesError,
  );
  const displayStatsError =
    buyerStatsError || (hasPartialStatsError ? "部分采购统计读取失败" : "");

  const bannerTitle =
    capabilities.wholesaleEnabled && capabilities.clearanceEnabled
      ? factoryEnabled
        ? "源头厂货 & 企业撤场清仓"
        : "自营直采 & 企业撤场清仓"
      : capabilities.wholesaleEnabled
        ? factoryEnabled
          ? "源头厂货 & 自营直采"
          : selfOpOnly
            ? "自营严选 & 阶梯直采"
            : "优选批发 & 阶梯直采"
        : "企业撤场清仓 & 尾货特卖";

  const handleSceneCardClick = (card: HeroSceneCardData) => {
    if (card.id === "factory") {
      if (capabilities.wholesaleEnabled) onSceneChange("WHOLESALE");
      else onScrollToCatalog();
      return;
    }
    if (card.id === "equipment") {
      if (equipmentEnabled) onSelectCategory("EQUIPMENT");
      else if (capabilities.clearanceEnabled) onSceneChange("CLEARANCE");
      onScrollToCatalog();
      return;
    }
    if (card.id === "clearance") {
      if (capabilities.clearanceEnabled) onSceneChange("CLEARANCE");
      else onScrollToCatalog();
      return;
    }
    if (card.id === "consumable") {
      if (packagingEnabled) onSelectCategory("PACKAGING");
      else if (capabilities.wholesaleEnabled) onSceneChange("WHOLESALE");
      onScrollToCatalog();
      return;
    }
    onTogglePickupOnly(true);
    onScrollToCatalog();
  };

  return (
    <section
      aria-label="商城首屏精选导购"
      className={`${SF_CONTAINER} flex flex-col gap-3`}
    >
      {/* 上层：100% 全宽置顶暖橙活动主横幅 + 5 张白底垂类场景方卡 */}
      <div
        data-testid="hero-fullwidth-banner"
        className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#FF5405] via-[#FF6E1A] to-[#FF923E] px-6 py-4 shadow-[0_10px_28px_rgba(255,80,0,0.16)]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-14 -right-8 h-48 w-48 rounded-full bg-white/14 blur-2xl"
        />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="shrink-0 space-y-2 text-white lg:max-w-[380px]">
            <h1 className="text-[26px] leading-tight font-extrabold tracking-tight text-white xl:text-[29px]">
              {bannerTitle}
            </h1>
            <p className="text-[14px] font-medium text-white/90">
              · 阶梯批价 · 到店自提免运费
            </p>
            <div className="pt-1.5">
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1 rounded-full bg-white px-5 text-[14px] font-bold text-[#FF5500] shadow-[0_4px_14px_rgba(180,45,0,0.18)] transition-all hover:bg-[#FFF8F4] hover:shadow-[0_6px_18px_rgba(180,45,0,0.24)]"
                onClick={onScrollToCatalog}
              >
                立即选品
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 5 张白底垂类场景方卡 */}
          <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5 lg:max-w-[740px]">
            {heroSceneCards.map((card) => (
              <button
                key={card.id}
                type="button"
                className="group flex flex-col items-center rounded-xl bg-white p-1.5 text-center shadow-[0_6px_16px_rgba(155,40,0,0.14)] transition-transform duration-150 hover:-translate-y-0.5"
                onClick={() => handleSceneCardClick(card)}
              >
                <div className="aspect-[1/0.88] w-full overflow-hidden rounded-lg bg-[#F8F9FB]">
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
                <span className="mt-1.5 w-full truncate text-[13px] font-bold text-[#1F2937] transition-colors group-hover:text-[#FF5500]">
                  {card.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 下层：xl(1280px+) 5 列严格等高黄金首屏行；lg(1024-1279px) 宽裕 3 列自适应防挤压重叠 */}
      <div
        data-testid="hero-bento-row"
        className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[224px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_268px]"
      >
        {/* ③ 左侧紧凑 8 行双列分类卡片（动态过滤已停用类目并自动补入新增第 8+ 类目） */}
        <aside
          aria-label="全部分类导航"
          className="flex flex-col justify-center overflow-y-auto rounded-2xl border border-[#FFE8DB] bg-white px-2.5 py-2.5 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]"
        >
          <div className="grid grid-cols-2 auto-rows-[36px] gap-x-1 gap-y-[3px]">
            {heroCategoryShortcuts.map((entry) => {
              const active =
                selectedCategory === entry.categoryCode &&
                entry.id === entry.categoryCode.toLowerCase();
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`group flex h-[36px] items-center gap-1.5 rounded-lg px-2 text-left text-[14px] leading-none font-medium transition-colors ${
                    active
                      ? "bg-[#FFF5EE] font-semibold text-[#FF5500]"
                      : "text-[#1F2937] hover:bg-[#FFF5EE] hover:text-[#FF5500]"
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

        {/* 中部第 1 列：源头直采热榜（3 行横向商品卡） */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-[#FFE8DB] bg-gradient-to-b from-[#FFF7F2] via-white to-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#FF5500] text-white">
                <Flame size={12} aria-hidden="true" />
              </span>
              <h2 className="min-w-0 truncate text-[14px] font-extrabold text-[#1F2937]">
                {factoryEnabled
                  ? "源头直采热榜"
                  : selfOpOnly
                    ? "自营热销榜单"
                    : "优选直采热榜"}
              </h2>
            </div>
            {capabilities.wholesaleEnabled && (
              <button
                type="button"
                className="inline-flex shrink-0 items-center whitespace-nowrap text-[12px] font-medium text-[#64748B] transition-colors hover:text-[#FF5500]"
                onClick={() => onSceneChange("WHOLESALE")}
              >
                更多
                <ChevronRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col justify-between gap-2">
            {hotWholesaleItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="group flex min-h-0 flex-1 items-center gap-2.5 rounded-xl border border-transparent bg-[#FAFBFC] px-2 py-1.5 text-left transition-all hover:border-[#FFD2B8] hover:bg-[#FFF8F4]"
                onClick={() => onSelectProduct(item)}
              >
                <div className="h-[64px] w-[64px] shrink-0 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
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
                  <div className="truncate text-[13px] font-semibold text-[#1F2937] group-hover:text-[#FF5500]">
                    {item.title}
                  </div>
                  <div className="flex flex-wrap items-baseline gap-1.5">
                    <PriceDisplay
                      cents={moqUnitPriceCentsOf(item)}
                      size="sm"
                      suffix={`/${itemUnitLabel(item)}`}
                    />
                    <span className="rounded bg-[#FFF1E8] px-1.5 py-0.5 text-[10px] leading-none font-semibold text-[#E64A00]">
                      {resolveHotWholesaleTag(item)}
                    </span>
                  </div>
                </div>
              </button>
            ))}
            {hotWholesaleItems.length === 0 && (
              <div className="flex flex-1 items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                {factoryEnabled ? "源头热榜商品上新中" : "热销精选货源上新中"}
              </div>
            )}
          </div>
        </div>

        {/* 中部第 2 列：企业撤场清仓 / 阶梯批价优选（2×2 高密度方卡） */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-[#FFE8DB] bg-gradient-to-b from-[#FFF7F2] via-white to-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#FF6A1A] text-white">
                <Tag size={12} aria-hidden="true" />
              </span>
              <h2 className="min-w-0 truncate text-[14px] font-extrabold text-[#1F2937]">
                {capabilities.clearanceEnabled ? "企业撤场清仓" : "阶梯批价优选"}
              </h2>
            </div>
            {capabilities.clearanceEnabled && (
              <button
                type="button"
                className="inline-flex shrink-0 items-center whitespace-nowrap text-[12px] font-medium text-[#64748B] transition-colors hover:text-[#FF5500]"
                onClick={() => onSceneChange("CLEARANCE")}
              >
                更多
                <ChevronRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2">
            {clearanceBentoItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="group flex min-h-0 flex-col overflow-hidden rounded-xl border border-transparent bg-[#FAFBFC] p-1.5 text-left transition-all hover:border-[#FFD2B8] hover:bg-[#FFF8F4]"
                onClick={() => onSelectProduct(item)}
              >
                <div className="relative min-h-[70px] w-full flex-1 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                  <ProductPhoto
                    listingId={item.id}
                    imageId={catalogImageIds(item)[0]}
                    publicUrl={item.publicUrl}
                    category={item.category}
                    title={item.title}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  <span className="absolute top-0 left-0 max-w-full truncate rounded-br-lg bg-[#FF6B22]/90 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white">
                    {resolveClearanceTrustTag(item)}
                  </span>
                </div>
                <div className="mt-1 shrink-0 truncate text-[12px] font-semibold text-[#1F2937] group-hover:text-[#FF5500]">
                  {item.title}
                </div>
                <div className="shrink-0">
                  <PriceDisplay
                    cents={moqUnitPriceCentsOf(item)}
                    size="sm"
                    suffix={`/${itemUnitLabel(item)}`}
                  />
                </div>
              </button>
            ))}
            {clearanceBentoItems.length === 0 && (
              <div className="col-span-2 row-span-2 flex items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                {capabilities.clearanceEnabled
                  ? "清仓专场货源上新中"
                  : "优选批发货源上新中"}
              </div>
            )}
          </div>
        </div>

        {/* 中部第 3 列：爆款快消耗材（2×2 高密度方卡） */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-[#FFE8DB] bg-gradient-to-b from-[#FFF7F2] via-white to-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#FF7A1F] text-white">
                <Sparkles size={12} aria-hidden="true" />
              </span>
              <h2 className="min-w-0 truncate text-[14px] font-extrabold text-[#1F2937]">
                爆款快消耗材
              </h2>
            </div>
            <button
              type="button"
              className="inline-flex shrink-0 items-center whitespace-nowrap text-[12px] font-medium text-[#64748B] transition-colors hover:text-[#FF5500]"
              onClick={() => {
                if (packagingEnabled) onSelectCategory("PACKAGING");
                else if (capabilities.wholesaleEnabled) onSceneChange("WHOLESALE");
                onScrollToCatalog();
              }}
            >
              更多
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2">
            {fastConsumableItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="group flex min-h-0 flex-col overflow-hidden rounded-xl border border-transparent bg-[#FAFBFC] p-1.5 text-left transition-all hover:border-[#FFD2B8] hover:bg-[#FFF8F4]"
                onClick={() => onSelectProduct(item)}
              >
                <div className="relative min-h-[70px] w-full flex-1 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                  <ProductPhoto
                    listingId={item.id}
                    imageId={catalogImageIds(item)[0]}
                    publicUrl={item.publicUrl}
                    category={item.category}
                    title={item.title}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  <span className="absolute top-0 left-0 max-w-full truncate rounded-br-lg bg-[#FF7D2E]/90 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white">
                    {resolveConsumableTag(item)}
                  </span>
                </div>
                <div className="mt-1 shrink-0 truncate text-[12px] font-semibold text-[#1F2937] group-hover:text-[#FF5500]">
                  {item.title}
                </div>
                <div className="shrink-0">
                  <PriceDisplay
                    cents={moqUnitPriceCentsOf(item)}
                    size="sm"
                    suffix={`/${itemUnitLabel(item)}`}
                  />
                </div>
              </button>
            ))}
            {fastConsumableItems.length === 0 && (
              <div className="col-span-2 row-span-2 flex items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                爆款耗材货源上新中
              </div>
            )}
          </div>
        </div>

        {/* ④ 右侧采购工作台 */}
        <aside
          aria-label="买家快捷工作台"
          className="flex flex-col justify-between overflow-hidden rounded-2xl border border-[#FFE8DB] bg-white px-4 py-4 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]"
        >
          {user ? (
            <>
              {/* 已登录顶部身份区 */}
              <div className="flex items-center gap-2.5">
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#FF7A29] to-[#FF4D00] text-[15px] font-extrabold text-white shadow-xs">
                  {(user.login[0] || "U").toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <strong className="block truncate text-[15px] leading-snug font-bold text-[#1F2937]">
                    Hi, {user.login}
                  </strong>
                  <button
                    type="button"
                    className="mt-0.5 text-[12px] font-medium text-[#64748B] transition-colors hover:text-[#FF5500]"
                    onClick={() => onOpenBuyerCenter("orders")}
                  >
                    买家中心 · 查看采购进度
                  </button>
                </div>
              </div>

              {/* 已登录中部 #FFF7F2 真实 4 项采购状态 */}
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#FFF7F2] px-1.5 py-3">
                <button
                  type="button"
                  className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_PAY")}
                >
                  <strong className="text-[16px] leading-tight font-extrabold text-[#FF5500] tabular-nums">
                    {buyerStatsError || buyerStats.pendingPay == null
                      ? "--"
                      : buyerStats.pendingPay}
                  </strong>
                  <span className="mt-1 text-[11px] font-medium text-[#64748B]">
                    待付款
                  </span>
                </button>
                <button
                  type="button"
                  className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_PICKUP")}
                >
                  <strong className="text-[16px] leading-tight font-extrabold text-[#FF5500] tabular-nums">
                    {buyerStatsError || buyerStats.pendingPickup == null
                      ? "--"
                      : buyerStats.pendingPickup}
                  </strong>
                  <span className="mt-1 text-[11px] font-medium text-[#64748B]">
                    待自提
                  </span>
                </button>
                <button
                  type="button"
                  className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
                >
                  <strong className="text-[16px] leading-tight font-extrabold text-[#FF5500] tabular-nums">
                    {buyerStatsError || buyerStats.pendingReceive == null
                      ? "--"
                      : buyerStats.pendingReceive}
                  </strong>
                  <span className="mt-1 text-[11px] font-medium text-[#64748B]">
                    待收货
                  </span>
                </button>
                {capabilities.clearanceEnabled ? (
                  <button
                    type="button"
                    className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                    onClick={() => onOpenBuyerCenter("quotes", "ALL", "quotes")}
                  >
                    <strong className="text-[16px] leading-tight font-extrabold text-[#FF5500] tabular-nums">
                      {buyerStatsError || buyerStats.activeInquiries == null
                        ? "--"
                        : buyerStats.activeInquiries}
                    </strong>
                    <span className="mt-1 text-[11px] font-medium text-[#64748B]">
                      议价看货
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                    onClick={() => onOpenBuyerCenter("invoices")}
                  >
                    <strong className="text-[16px] leading-tight font-extrabold text-[#FF5500] tabular-nums">
                      {buyerStatsError || buyerStats.invoiceCount == null
                        ? "--"
                        : buyerStats.invoiceCount}
                    </strong>
                    <span className="mt-1 text-[11px] font-medium text-[#64748B]">
                      开票记录
                    </span>
                  </button>
                )}
              </div>
              {displayStatsError && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700"
                >
                  <span className="truncate">{displayStatsError}</span>
                  {onRetryBuyerStats && (
                    <button
                      type="button"
                      className="shrink-0 font-semibold text-[#FF5500] hover:underline"
                      onClick={onRetryBuyerStats}
                    >
                      重试
                    </button>
                  )}
                </div>
              )}

              {/* 全卡唯一实心橙主按钮（商家入驻已移至顶栏） */}
              {hasMerchantCenter && !ownerRejectedMerchant ? (
                <button
                  type="button"
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF6A00] to-[#FF4B00] px-4 text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.24)] transition-opacity hover:opacity-95"
                  onClick={onSwitchMerchant}
                >
                  <Store size={15} aria-hidden="true" />
                  进入商家工作台
                </button>
              ) : (
                <button
                  type="button"
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF6A00] to-[#FF4B00] px-4 text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.24)] transition-opacity hover:opacity-95"
                  onClick={() => onOpenBuyerCenter("orders")}
                >
                  进入买家中心
                </button>
              )}
            </>
          ) : (
            <>
              {/* 未登录顶部：品牌小头像 + 15px 加粗欢迎语 */}
              <div className="flex items-center gap-2.5">
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#FF8A3D] to-[#FF5500] text-white shadow-[0_4px_12px_rgba(255,85,0,0.22)]">
                  <Smile size={21} strokeWidth={2} aria-hidden="true" />
                </div>
                <strong className="min-w-0 truncate text-[15px] leading-snug font-bold text-[#1F2937]">
                  欢迎来到{BRAND.brandName}采购工作台
                </strong>
              </div>

              {/* 未登录中部：#FFF7F2 浅暖杏色内嵌框排 3 列核心价值点 */}
              <div
                data-testid="workbench-value-props"
                className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#FFF7F2] px-2 py-4 text-center"
              >
                <div className="flex flex-col items-center">
                  <FileText
                    size={19}
                    strokeWidth={1.75}
                    className="mb-1.5 text-[#FF5500]"
                    aria-hidden="true"
                  />
                  <strong className="text-[14px] leading-tight font-bold text-[#1F2937]">
                    阶梯批价
                  </strong>
                  <span className="mt-1 text-[12px] leading-tight text-[#64748B]">
                    {factoryEnabled
                      ? "源头厂货直采"
                      : selfOpOnly
                        ? "平台自营直采"
                        : "优选货源直采"}
                  </span>
                </div>

                {capabilities.clearanceEnabled ? (
                  <div className="flex flex-col items-center">
                    <Handshake
                      size={19}
                      strokeWidth={1.75}
                      className="mb-1.5 text-[#FF5500]"
                      aria-hidden="true"
                    />
                    <strong className="text-[14px] leading-tight font-bold text-[#1F2937]">
                      议价看货
                    </strong>
                    <span className="mt-1 text-[12px] leading-tight text-[#64748B]">
                      现场实拍验货
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <FileCheck2
                      size={19}
                      strokeWidth={1.75}
                      className="mb-1.5 text-[#FF5500]"
                      aria-hidden="true"
                    />
                    <strong className="text-[14px] leading-tight font-bold text-[#1F2937]">
                      企业专票
                    </strong>
                    <span className="mt-1 text-[12px] leading-tight text-[#64748B]">
                      合规直开到账
                    </span>
                  </div>
                )}

                <div className="flex flex-col items-center">
                  <Truck
                    size={19}
                    strokeWidth={1.75}
                    className="mb-1.5 text-[#FF5500]"
                    aria-hidden="true"
                  />
                  <strong className="text-[14px] leading-tight font-bold text-[#1F2937]">
                    免邮自提
                  </strong>
                  <span className="mt-1 text-[12px] leading-tight text-[#64748B]">
                    8位码到店取
                  </span>
                </div>
              </div>

              {/* 全卡唯一实心橙主按钮「立即登录」（商家入驻已移至顶栏） */}
              <button
                type="button"
                className="inline-flex h-10 w-full items-center justify-center rounded-full bg-gradient-to-r from-[#FF6A00] to-[#FF4B00] px-4 text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.24)] transition-opacity hover:opacity-95"
                onClick={() => onOpenAuth("login")}
              >
                立即登录
              </button>
            </>
          )}

          {/* 底部 4 个 #F8FAFC 浅灰圆角小胶囊（收藏 / 足迹 / 自提 / 专票，严格 2 字对称防截断） */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              className="relative inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-[#F8FAFC] px-0.5 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#FFF4EE] hover:text-[#FF5500]"
              onClick={onOpenFavorites}
            >
              <Star size={12} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">收藏</span>
              {favoriteCount > 0 && (
                <span className="absolute -top-1 -right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#FF5500] px-1 text-[9px] leading-none font-bold text-white">
                  {favoriteCount > 99 ? "99+" : favoriteCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="relative inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-[#F8FAFC] px-0.5 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#FFF4EE] hover:text-[#FF5500]"
              onClick={onOpenFootprints}
            >
              <Footprints size={12} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">足迹</span>
              {footprintCount > 0 && (
                <span className="absolute -top-1 -right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#FF8A4C] px-1 text-[9px] leading-none font-bold text-white">
                  {footprintCount > 99 ? "99+" : footprintCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-[#F8FAFC] px-0.5 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#FFF4EE] hover:text-[#FF5500]"
              onClick={() => {
                onTogglePickupOnly(true);
                onScrollToCatalog();
              }}
            >
              <MapPin size={12} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">自提</span>
            </button>

            <button
              type="button"
              className="inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-[#F8FAFC] px-0.5 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#FFF4EE] hover:text-[#FF5500]"
              onClick={() => onOpenBuyerCenter("invoices")}
            >
              <FileCheck2 size={12} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">专票</span>
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}
