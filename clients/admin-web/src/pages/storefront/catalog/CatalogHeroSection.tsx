import { memo, useEffect, useMemo, useState } from "react";
import {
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
  Shirt,
  ShoppingBag,
  Smile,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
  Warehouse,
  Wrench,
} from "lucide-react";
import { BRAND } from "../../../generated/brand";
import type { PortalHomeResponseDTO } from "../../../generated/contracts";
import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import type { CategoryOption, LiveUser } from "../../../types";
import {
  PriceDisplay,
  ProductPhoto,
  SF_CONTAINER,
} from "../StorefrontPrimitives";
import {
  catalogImageIds,
  formatStorefrontDisplayTitle,
  formatYuan,
  itemUnitLabel,
  moqUnitPriceCentsOf,
} from "../storefrontFormat";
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

export function HeroFlashCountdown({
  flashEndsAtEpochMs,
  serverNowEpochMs,
}: {
  flashEndsAtEpochMs?: number | null;
  serverNowEpochMs?: number | null;
}) {
  const validEndMs =
    typeof flashEndsAtEpochMs === "number" &&
    Number.isFinite(flashEndsAtEpochMs) &&
    flashEndsAtEpochMs > 0
      ? flashEndsAtEpochMs
      : null;

  const clockOffsetMs = useMemo(() => {
    if (
      typeof serverNowEpochMs === "number" &&
      Number.isFinite(serverNowEpochMs) &&
      serverNowEpochMs > 0
    ) {
      return serverNowEpochMs - Date.now();
    }
    return 0;
  }, [serverNowEpochMs]);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!validEndMs) return undefined;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [validEndMs]);

  if (!validEndMs) return null;

  const remainSec = Math.floor((validEndMs - (nowMs + clockOffsetMs)) / 1000);
  if (remainSec <= 0) return null;

  const hours = Math.floor(remainSec / 3600);
  const mins = Math.floor((remainSec % 3600) / 60);
  const secs = remainSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  return (
    <span
      data-testid="hero-flash-countdown"
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-brand-storefront-soft px-1.5 py-0.5 text-[10px] leading-none font-bold text-brand-storefront tabular-nums"
    >
      本场剩余 {pad(hours)}:{pad(mins)}:{pad(secs)}
    </span>
  );
}

function renderHeroCategoryIcon(iconKey: HeroCategoryShortcut["iconKey"]) {
  const props = {
    size: 14,
    strokeWidth: 1.75,
    className:
      "shrink-0 text-ink-neutral transition-colors group-hover:text-brand-storefront",
    "aria-hidden": true as const,
  };
  switch (iconKey) {
    case "OFFICE":
      return <FileText {...props} />;
    case "CLEAN":
      return <Sparkles {...props} />;
    case "GENERAL":
      return <ShoppingBag {...props} />;
    case "APPLIANCE":
      return <Laptop {...props} />;
    case "APPAREL":
      return <Shirt {...props} />;
    case "PACKAGING":
      return <Package {...props} />;
    case "LOGISTICS":
      return <Truck {...props} />;
    case "FURNITURE":
      return <Warehouse {...props} />;
    case "HARDWARE":
      return <Wrench {...props} />;
    case "SAFETY":
      return <HardHat {...props} />;
    case "DISPLAY":
      return <Layers {...props} />;
    case "EQUIPMENT":
      return <Monitor {...props} />;
    case "ALL":
      return <LayoutGrid {...props} />;
    case "CUSTOM":
      return <Tag {...props} />;
  }
}

export const CatalogHeroSection = memo(function CatalogHeroSection({
  user,
  capabilities,
  portalHome = null,
  heroLoading = false,
  wholesaleCount = 0,
  clearanceCount = 0,
  lowestWholesalePriceCents = 0,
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
  portalHome?: PortalHomeResponseDTO | null;
  heroLoading?: boolean;
  wholesaleCount?: number;
  clearanceCount?: number;
  lowestWholesalePriceCents?: number;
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
  const { hasMerchantCenter, ownerRejectedMerchant } =
    resolveMerchantEntry(user);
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
    portalHome?.kingkongCategories,
  );
  const hasPartialStatsError = Boolean(
    buyerStats.ordersError ||
      buyerStats.inquiriesError ||
      buyerStats.invoicesError,
  );
  const displayStatsError =
    buyerStatsError || (hasPartialStatsError ? "部分采购统计读取失败" : "");

  const validDualChannels =
    portalHome?.dualChannels &&
    typeof portalHome.dualChannels.wholesaleCount === "number"
      ? portalHome.dualChannels
      : null;

  const liveWholesaleCount = validDualChannels
    ? validDualChannels.wholesaleCount
    : wholesaleCount;
  const liveClearanceCount = validDualChannels
    ? validDualChannels.clearanceCount
    : clearanceCount;
  const liveNegotiableCount =
    validDualChannels &&
    typeof validDualChannels.clearanceNegotiableCount === "number"
      ? validDualChannels.clearanceNegotiableCount
      : 0;
  const liveLowestWholesaleCents =
    validDualChannels &&
    typeof validDualChannels.lowestWholesalePriceCents === "number" &&
    validDualChannels.lowestWholesalePriceCents > 0
      ? validDualChannels.lowestWholesalePriceCents
      : lowestWholesalePriceCents;

  const bannerMetrics: string[] = [];
  if (capabilities.wholesaleEnabled && liveWholesaleCount > 0) {
    bannerMetrics.push(`在售批发 ${liveWholesaleCount} 款`);
  }
  if (capabilities.clearanceEnabled && liveClearanceCount > 0) {
    bannerMetrics.push(
      liveNegotiableCount > 0
        ? `企业清仓 ${liveClearanceCount} 批（${liveNegotiableCount} 批可议价）`
        : `企业清仓 ${liveClearanceCount} 批`,
    );
  }
  if (capabilities.wholesaleEnabled && liveLowestWholesaleCents > 0) {
    bannerMetrics.push(`低至 ¥${formatYuan(liveLowestWholesaleCents)} 起批`);
  }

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
        className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-brand-storefront via-brand-storefront-accent to-brand-storefront-accent/85 px-6 py-4 shadow-[0_10px_28px_rgba(255,80,0,0.16)]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-14 -right-8 h-48 w-48 rounded-full bg-white/14 blur-2xl"
        />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="shrink-0 space-y-2 text-white lg:max-w-[390px]">
            <h1 className="text-[26px] leading-tight font-extrabold tracking-tight text-white xl:text-[29px]">
              {bannerTitle}
            </h1>
            {bannerMetrics.length > 0 && (
              <div
                data-testid="hero-dual-channel-metrics"
                className="flex flex-wrap items-center gap-1.5 pt-0.5"
              >
                {bannerMetrics.map((metric) => (
                  <span
                    key={metric}
                    className="inline-flex items-center whitespace-nowrap rounded-full bg-white/16 px-2.5 py-0.5 text-[11px] leading-tight font-semibold text-white backdrop-blur-[2px]"
                  >
                    {metric}
                  </span>
                ))}
              </div>
            )}
            <div className="pt-1">
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-full bg-white px-5 text-[14px] font-bold text-brand-storefront shadow-[0_4px_14px_rgba(180,45,0,0.18)] transition-all hover:bg-brand-storefront-soft hover:shadow-[0_6px_18px_rgba(180,45,0,0.24)]"
                onClick={onScrollToCatalog}
              >
                立即选品
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 5 张白底垂类场景方卡 */}
          <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5 lg:max-w-[740px]">
            {heroSceneCards.map((card, index) => (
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
                      eager
                      fetchPriority={index === 0 ? "high" : undefined}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-brand-storefront/40">
                      <Package size={24} />
                    </div>
                  )}
                </div>
                <span className="mt-1.5 w-full truncate whitespace-nowrap text-[13px] font-bold text-[#1F2937] transition-colors group-hover:text-brand-storefront">
                  {card.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 下层：xl(1280px+) 5 列严格等高黄金首屏行（左栏 246px 零截断无滚动条）；lg(1024-1279px) 宽裕 3 列自适应防挤压重叠 */}
      <div
        data-testid="hero-bento-row"
        className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[246px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_268px]"
      >
        {/* ③ 左侧紧凑双列分类卡片（按 enabled 去重直出 12 类目 + 全部货源，上限 16 格零滚动条） */}
        <aside
          aria-label="全部分类导航"
          className="flex flex-col justify-center overflow-hidden rounded-2xl border border-brand-storefront-border/60 bg-white px-2.5 py-2.5 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]"
        >
          <div className="grid grid-cols-2 auto-rows-[36px] gap-x-1 gap-y-[3px]">
            {heroCategoryShortcuts.map((entry) => {
              const active =
                entry.categoryCode !== "ALL" &&
                selectedCategory === entry.categoryCode;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`group flex h-[36px] items-center gap-1.5 rounded-lg px-1.5 text-left text-[13px] leading-none font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-brand-storefront-soft font-semibold text-brand-storefront"
                      : "text-[#1F2937] hover:bg-brand-storefront-soft hover:text-brand-storefront"
                  }`}
                  onClick={() => {
                    onSelectCategory(entry.categoryCode);
                    onScrollToCatalog();
                  }}
                >
                  {renderHeroCategoryIcon(entry.iconKey)}
                  <span className="truncate whitespace-nowrap">
                    {entry.label}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* 中部第 1 列：源头直采热榜（3 行横向商品卡） */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-brand-storefront-border/60 bg-gradient-to-b from-brand-storefront-soft via-white to-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-storefront text-white">
                <Flame size={12} aria-hidden="true" />
              </span>
              <h2 className="min-w-0 truncate whitespace-nowrap text-[14px] font-extrabold text-[#1F2937]">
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
                className="inline-flex shrink-0 items-center whitespace-nowrap text-[12px] font-medium text-ink-muted transition-colors hover:text-brand-storefront"
                onClick={() => onSceneChange("WHOLESALE")}
              >
                更多
                <ChevronRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col justify-between gap-2">
            {hotWholesaleItems.map((item) => {
              const displayTitle = formatStorefrontDisplayTitle(item.title);
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  className="group flex min-h-0 flex-1 items-center gap-2.5 rounded-xl border border-transparent bg-[#FAFBFC] px-2 py-1.5 text-left transition-all hover:border-brand-storefront-border hover:bg-brand-storefront-soft"
                  onClick={() => onSelectProduct(item)}
                >
                  <div className="h-[64px] w-[64px] shrink-0 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                    <ProductPhoto
                      listingId={item.id}
                      imageId={catalogImageIds(item)[0]}
                      publicUrl={item.publicUrl}
                      category={item.category}
                      title={item.title}
                      eager
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="truncate text-[13px] font-semibold text-[#1F2937] group-hover:text-brand-storefront">
                      {displayTitle}
                    </div>
                    <div className="flex flex-nowrap items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
                      <PriceDisplay
                        cents={moqUnitPriceCentsOf(item)}
                        size="sm"
                        suffix={`/${itemUnitLabel(item)}`}
                      />
                      <span className="shrink-0 whitespace-nowrap rounded bg-brand-storefront-soft px-1.5 py-0.5 text-[10px] leading-none font-semibold text-brand-storefront-hover">
                        {resolveHotWholesaleTag(item)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
            {hotWholesaleItems.length === 0 && heroLoading && (
              <div
                data-testid="hero-hot-skeleton"
                className="flex min-h-0 flex-1 flex-col justify-between gap-2"
                aria-busy="true"
                aria-label="正在加载热榜货源"
              >
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="flex min-h-0 flex-1 animate-pulse items-center gap-2.5 rounded-xl bg-canvas-subtle px-2 py-1.5"
                  >
                    <div className="h-[64px] w-[64px] shrink-0 rounded-lg bg-canvas-muted" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-4/5 rounded bg-canvas-muted" />
                      <div className="h-3 w-1/2 rounded bg-canvas-muted" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {hotWholesaleItems.length === 0 && !heroLoading && (
              <div className="flex flex-1 items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                暂无热榜货源
              </div>
            )}
          </div>
        </div>

        {/* 中部第 2 列：企业撤场清仓 / 阶梯批价优选（2×2 高密度方卡） */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-brand-storefront-border/60 bg-gradient-to-b from-brand-storefront-soft via-white to-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-storefront-accent text-white">
                <Tag size={12} aria-hidden="true" />
              </span>
              <h2 className="min-w-0 truncate whitespace-nowrap text-[14px] font-extrabold text-[#1F2937]">
                {capabilities.clearanceEnabled
                  ? "企业撤场清仓"
                  : "阶梯批价优选"}
              </h2>
              {capabilities.clearanceEnabled && (
                <HeroFlashCountdown
                  flashEndsAtEpochMs={portalHome?.flashEndsAtEpochMs}
                  serverNowEpochMs={portalHome?.serverNowEpochMs}
                />
              )}
            </div>
            {capabilities.clearanceEnabled && (
              <button
                type="button"
                className="inline-flex shrink-0 items-center whitespace-nowrap text-[12px] font-medium text-ink-muted transition-colors hover:text-brand-storefront"
                onClick={() => onSceneChange("CLEARANCE")}
              >
                更多
                <ChevronRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2">
            {clearanceBentoItems.map((item) => {
              const displayTitle = formatStorefrontDisplayTitle(item.title);
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  className="group flex min-h-0 flex-col overflow-hidden rounded-xl border border-transparent bg-[#FAFBFC] p-1.5 text-left transition-all hover:border-brand-storefront-border hover:bg-brand-storefront-soft"
                  onClick={() => onSelectProduct(item)}
                >
                  <div className="relative min-h-[70px] w-full flex-1 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                    <ProductPhoto
                      listingId={item.id}
                      imageId={catalogImageIds(item)[0]}
                      publicUrl={item.publicUrl}
                      category={item.category}
                      title={item.title}
                      eager
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="absolute top-0 left-0 max-w-full truncate whitespace-nowrap rounded-br-lg bg-brand-storefront-accent/90 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white">
                      {resolveClearanceTrustTag(item)}
                    </span>
                    {item.negotiable && (
                      <span
                        data-testid="clearance-bento-negotiable"
                        className="absolute right-0 bottom-0 whitespace-nowrap rounded-tl-lg bg-slate-900/72 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white backdrop-blur-[2px]"
                      >
                        可议价
                      </span>
                    )}
                  </div>
                  <div className="mt-1 shrink-0 truncate text-[12px] font-semibold text-[#1F2937] group-hover:text-brand-storefront">
                    {displayTitle}
                  </div>
                  <div className="shrink-0 overflow-hidden whitespace-nowrap">
                    <PriceDisplay
                      cents={moqUnitPriceCentsOf(item)}
                      size="sm"
                      suffix={`/${itemUnitLabel(item)}`}
                    />
                  </div>
                </button>
              );
            })}
            {clearanceBentoItems.length === 0 && heroLoading && (
              <div
                data-testid="hero-clearance-skeleton"
                className="col-span-2 row-span-2 grid grid-cols-2 grid-rows-2 gap-2"
                aria-busy="true"
                aria-label="正在加载专场货源"
              >
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="flex animate-pulse flex-col rounded-xl bg-canvas-subtle p-1.5"
                  >
                    <div className="min-h-[70px] flex-1 rounded-lg bg-canvas-muted" />
                    <div className="mt-1.5 h-3 w-4/5 rounded bg-canvas-muted" />
                    <div className="mt-1 h-3 w-1/2 rounded bg-canvas-muted" />
                  </div>
                ))}
              </div>
            )}
            {clearanceBentoItems.length === 0 && !heroLoading && (
              <div className="col-span-2 row-span-2 flex items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                暂无专场货源
              </div>
            )}
          </div>
        </div>

        {/* 中部第 3 列：爆款快消耗材（2×2 高密度方卡） */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-brand-storefront-border/60 bg-gradient-to-b from-brand-storefront-soft via-white to-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-storefront-accent text-white">
                <Sparkles size={12} aria-hidden="true" />
              </span>
              <h2 className="min-w-0 truncate whitespace-nowrap text-[14px] font-extrabold text-[#1F2937]">
                爆款快消耗材
              </h2>
            </div>
            <button
              type="button"
              className="inline-flex shrink-0 items-center whitespace-nowrap text-[12px] font-medium text-ink-muted transition-colors hover:text-brand-storefront"
              onClick={() => {
                if (packagingEnabled) onSelectCategory("PACKAGING");
                else if (capabilities.wholesaleEnabled)
                  onSceneChange("WHOLESALE");
                onScrollToCatalog();
              }}
            >
              更多
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2">
            {fastConsumableItems.map((item) => {
              const displayTitle = formatStorefrontDisplayTitle(item.title);
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  className="group flex min-h-0 flex-col overflow-hidden rounded-xl border border-transparent bg-[#FAFBFC] p-1.5 text-left transition-all hover:border-brand-storefront-border hover:bg-brand-storefront-soft"
                  onClick={() => onSelectProduct(item)}
                >
                  <div className="relative min-h-[70px] w-full flex-1 overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
                    <ProductPhoto
                      listingId={item.id}
                      imageId={catalogImageIds(item)[0]}
                      publicUrl={item.publicUrl}
                      category={item.category}
                      title={item.title}
                      eager
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="absolute top-0 left-0 max-w-full truncate whitespace-nowrap rounded-br-lg bg-brand-storefront-accent/90 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-white">
                      {resolveConsumableTag(item)}
                    </span>
                  </div>
                  <div className="mt-1 shrink-0 truncate text-[12px] font-semibold text-[#1F2937] group-hover:text-brand-storefront">
                    {displayTitle}
                  </div>
                  <div className="shrink-0 overflow-hidden whitespace-nowrap">
                    <PriceDisplay
                      cents={moqUnitPriceCentsOf(item)}
                      size="sm"
                      suffix={`/${itemUnitLabel(item)}`}
                    />
                  </div>
                </button>
              );
            })}
            {fastConsumableItems.length === 0 && heroLoading && (
              <div
                data-testid="hero-consumable-skeleton"
                className="col-span-2 row-span-2 grid grid-cols-2 grid-rows-2 gap-2"
                aria-busy="true"
                aria-label="正在加载耗材货源"
              >
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="flex animate-pulse flex-col rounded-xl bg-canvas-subtle p-1.5"
                  >
                    <div className="min-h-[70px] flex-1 rounded-lg bg-canvas-muted" />
                    <div className="mt-1.5 h-3 w-4/5 rounded bg-canvas-muted" />
                    <div className="mt-1 h-3 w-1/2 rounded bg-canvas-muted" />
                  </div>
                ))}
              </div>
            )}
            {fastConsumableItems.length === 0 && !heroLoading && (
              <div className="col-span-2 row-span-2 flex items-center justify-center rounded-xl bg-canvas-subtle py-6 text-caption text-ink-muted">
                暂无耗材货源
              </div>
            )}
          </div>
        </div>

        {/* ④ 右侧采购工作台 */}
        <aside
          aria-label="买家快捷工作台"
          className="flex flex-col justify-between overflow-hidden rounded-2xl border border-brand-storefront-border/60 bg-white px-4 py-4 shadow-[0_8px_24px_rgba(15,23,42,0.05)] xl:h-[332px]"
        >
          {user ? (
            <>
              {/* 已登录顶部身份区 */}
              <div className="flex items-center gap-2.5">
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-storefront-accent to-brand-storefront text-[15px] font-extrabold text-white shadow-xs">
                  {(user.login[0] || "U").toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <strong className="block truncate text-[15px] leading-snug font-bold text-[#1F2937]">
                    Hi, {user.login}
                  </strong>
                  <button
                    type="button"
                    className="mt-0.5 text-[12px] font-medium text-ink-muted transition-colors hover:text-brand-storefront"
                    onClick={() => onOpenBuyerCenter("orders")}
                  >
                    买家中心 · 查看采购进度
                  </button>
                </div>
              </div>

              {/* 已登录中部浅暖杏色真实 4 项采购状态 */}
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-brand-storefront-soft px-1.5 py-3">
                <button
                  type="button"
                  className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_PAY")}
                >
                  <strong className="text-[16px] leading-tight font-extrabold text-brand-storefront tabular-nums">
                    {buyerStatsError || buyerStats.pendingPay == null
                      ? "--"
                      : buyerStats.pendingPay}
                  </strong>
                  <span className="mt-1 whitespace-nowrap text-[11px] font-medium text-ink-muted">
                    待付款
                  </span>
                </button>
                <button
                  type="button"
                  className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_PICKUP")}
                >
                  <strong className="text-[16px] leading-tight font-extrabold text-brand-storefront tabular-nums">
                    {buyerStatsError || buyerStats.pendingPickup == null
                      ? "--"
                      : buyerStats.pendingPickup}
                  </strong>
                  <span className="mt-1 whitespace-nowrap text-[11px] font-medium text-ink-muted">
                    待自提
                  </span>
                </button>
                <button
                  type="button"
                  className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                  onClick={() => onOpenBuyerCenter("orders", "PENDING_RECEIVE")}
                >
                  <strong className="text-[16px] leading-tight font-extrabold text-brand-storefront tabular-nums">
                    {buyerStatsError || buyerStats.pendingReceive == null
                      ? "--"
                      : buyerStats.pendingReceive}
                  </strong>
                  <span className="mt-1 whitespace-nowrap text-[11px] font-medium text-ink-muted">
                    待收货
                  </span>
                </button>
                {capabilities.clearanceEnabled ? (
                  <button
                    type="button"
                    className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                    onClick={() => onOpenBuyerCenter("quotes", "ALL", "quotes")}
                  >
                    <strong className="text-[16px] leading-tight font-extrabold text-brand-storefront tabular-nums">
                      {buyerStatsError || buyerStats.activeInquiries == null
                        ? "--"
                        : buyerStats.activeInquiries}
                    </strong>
                    <span className="mt-1 whitespace-nowrap text-[11px] font-medium text-ink-muted">
                      议价看货
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="flex flex-col items-center rounded-lg py-1 transition-colors hover:bg-white/80"
                    onClick={() => onOpenBuyerCenter("invoices")}
                  >
                    <strong className="text-[16px] leading-tight font-extrabold text-brand-storefront tabular-nums">
                      {buyerStatsError || buyerStats.invoiceCount == null
                        ? "--"
                        : buyerStats.invoiceCount}
                    </strong>
                    <span className="mt-1 whitespace-nowrap text-[11px] font-medium text-ink-muted">
                      开票记录
                    </span>
                  </button>
                )}
              </div>
              {displayStatsError && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg bg-status-danger-soft px-2.5 py-1.5 text-[11px] text-status-danger"
                >
                  <span className="truncate">{displayStatsError}</span>
                  {onRetryBuyerStats && (
                    <button
                      type="button"
                      className="shrink-0 font-semibold text-brand-storefront hover:underline"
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
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-brand-storefront-accent to-brand-storefront px-4 text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.24)] transition-opacity hover:opacity-95"
                  onClick={onSwitchMerchant}
                >
                  <Store size={15} aria-hidden="true" />
                  进入商家工作台
                </button>
              ) : (
                <button
                  type="button"
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-brand-storefront-accent to-brand-storefront px-4 text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.24)] transition-opacity hover:opacity-95"
                  onClick={() => onOpenBuyerCenter("orders")}
                >
                  进入买家中心
                </button>
              )}
            </>
          ) : (
            <>
              {/* 未登录顶部：品牌小头像 + 15px 精简欢迎语（不截断） */}
              <div className="flex items-center gap-2.5">
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-storefront-accent to-brand-storefront text-white shadow-[0_4px_12px_rgba(255,80,0,0.22)]">
                  <Smile size={21} strokeWidth={2} aria-hidden="true" />
                </div>
                <strong className="min-w-0 truncate whitespace-nowrap text-[15px] leading-snug font-bold text-[#1F2937]">
                  欢迎来到{BRAND.brandName}
                </strong>
              </div>

              {/* 未登录中部：浅暖杏色内嵌框排 3 列核心价值点（严格 4 字不折行） */}
              <div
                data-testid="workbench-value-props"
                className="grid grid-cols-3 gap-1.5 rounded-xl bg-brand-storefront-soft px-2 py-4 text-center"
              >
                <div className="flex flex-col items-center">
                  <FileText
                    size={19}
                    strokeWidth={1.75}
                    className="mb-1.5 text-brand-storefront"
                    aria-hidden="true"
                  />
                  <strong className="whitespace-nowrap text-[14px] leading-tight font-bold text-[#1F2937]">
                    阶梯批价
                  </strong>
                  <span className="mt-1 whitespace-nowrap text-[12px] leading-tight text-ink-muted">
                    {factoryEnabled
                      ? "源头直采"
                      : selfOpOnly
                        ? "自营直采"
                        : "优选直采"}
                  </span>
                </div>

                {capabilities.clearanceEnabled ? (
                  <div className="flex flex-col items-center">
                    <Handshake
                      size={19}
                      strokeWidth={1.75}
                      className="mb-1.5 text-brand-storefront"
                      aria-hidden="true"
                    />
                    <strong className="whitespace-nowrap text-[14px] leading-tight font-bold text-[#1F2937]">
                      议价看货
                    </strong>
                    <span className="mt-1 whitespace-nowrap text-[12px] leading-tight text-ink-muted">
                      实拍验货
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <FileCheck2
                      size={19}
                      strokeWidth={1.75}
                      className="mb-1.5 text-brand-storefront"
                      aria-hidden="true"
                    />
                    <strong className="whitespace-nowrap text-[14px] leading-tight font-bold text-[#1F2937]">
                      企业专票
                    </strong>
                    <span className="mt-1 whitespace-nowrap text-[12px] leading-tight text-ink-muted">
                      合规直开
                    </span>
                  </div>
                )}

                <div className="flex flex-col items-center">
                  <Truck
                    size={19}
                    strokeWidth={1.75}
                    className="mb-1.5 text-brand-storefront"
                    aria-hidden="true"
                  />
                  <strong className="whitespace-nowrap text-[14px] leading-tight font-bold text-[#1F2937]">
                    免邮自提
                  </strong>
                  <span className="mt-1 whitespace-nowrap text-[12px] leading-tight text-ink-muted">
                    到店自提
                  </span>
                </div>
              </div>

              {/* 全卡唯一实心橙主按钮「立即登录」（商家入驻已移至顶栏） */}
              <button
                type="button"
                className="inline-flex h-10 w-full items-center justify-center rounded-full bg-gradient-to-r from-brand-storefront-accent to-brand-storefront px-4 text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(255,80,0,0.24)] transition-opacity hover:opacity-95"
                onClick={() => onOpenAuth("login")}
              >
                立即登录
              </button>
            </>
          )}

          {/* 底部 4 个浅灰圆角小胶囊（收藏 / 足迹 / 自提 / 专票，严格 2 字对称防截断） */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              className="relative inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-canvas px-0.5 text-[11px] font-medium text-ink-body transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
              onClick={onOpenFavorites}
            >
              <Star
                size={12}
                strokeWidth={1.9}
                className="shrink-0"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">收藏</span>
              {favoriteCount > 0 && (
                <span className="absolute -top-1 -right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-brand-storefront px-1 text-[9px] leading-none font-bold text-white">
                  {favoriteCount > 99 ? "99+" : favoriteCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="relative inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-canvas px-0.5 text-[11px] font-medium text-ink-body transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
              onClick={onOpenFootprints}
            >
              <Footprints
                size={12}
                strokeWidth={1.9}
                className="shrink-0"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">足迹</span>
              {footprintCount > 0 && (
                <span className="absolute -top-1 -right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-brand-storefront-accent px-1 text-[9px] leading-none font-bold text-white">
                  {footprintCount > 99 ? "99+" : footprintCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-canvas px-0.5 text-[11px] font-medium text-ink-body transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
              onClick={() => {
                onTogglePickupOnly(true);
                onScrollToCatalog();
              }}
            >
              <MapPin
                size={12}
                strokeWidth={1.9}
                className="shrink-0"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">自提</span>
            </button>

            <button
              type="button"
              className="inline-flex h-[32px] items-center justify-center gap-1 rounded-full bg-canvas px-0.5 text-[11px] font-medium text-ink-body transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("invoices")}
            >
              <FileCheck2
                size={12}
                strokeWidth={1.9}
                className="shrink-0"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">专票</span>
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
});
