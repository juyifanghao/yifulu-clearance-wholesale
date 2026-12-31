import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ChevronDown,
  Clock,
  FileCheck2,
  FileText,
  Footprints,
  Handshake,
  LogOut,
  Search,
  ShoppingCart,
  Star,
  Store,
  Trash2,
  User,
  X,
} from "lucide-react";
import { BRAND_LOGO_SRC } from "../../constants/brandAssets";
import { BRAND } from "../../generated/brand";
import {
  hasPlatformWorkspace,
  hasSupplierWorkspace,
} from "../../domain/accessControl";
import { resolveMerchantEntry } from "../../domain/merchantEntry";
import type { CategoryOption, LiveUser, Workspace } from "../../types";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  SEARCH_KEYWORD_MAX_LENGTH,
  clearSearchHistoryAll,
  loadSearchHistory,
  removeSearchHistoryTerm,
  saveSearchHistoryTerm,
  searchHistoryStorageKey,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import type { StorefrontSellerFilter } from "./app/storefrontFilterReducer";
import { useStorefrontHeaderHeight } from "./app/useStorefrontHeaderHeight";
import { StorefrontCompactStickyBar } from "./StorefrontCompactStickyBar";
import { SF_CONTAINER } from "./StorefrontPrimitives";
import {
  isFactorySellerEnabled,
  isSelfOperatedOnly,
  type BuyerCenterTab,
  type StorefrontPageView,
  type StorefrontScene,
} from "./storefrontTypes";

export {
  SEARCH_KEYWORD_MAX_LENGTH,
  loadSearchHistory,
  saveSearchHistoryTerm,
  searchHistoryStorageKey,
};

function brandSubtitleFor(capabilities: StorefrontCapabilities): string {
  const factoryEnabled = isFactorySellerEnabled(capabilities);
  const selfOpOnly = isSelfOperatedOnly(capabilities);
  if (capabilities.wholesaleEnabled && capabilities.clearanceEnabled) {
    return factoryEnabled ? "源头批发 · 企业清仓" : "自营直采 · 企业清仓";
  }
  if (capabilities.wholesaleEnabled) {
    return selfOpOnly
      ? "自营直采批发商城"
      : factoryEnabled
        ? "源头工厂批发市场"
        : "优选批发商城";
  }
  if (capabilities.clearanceEnabled) return "企业撤场清仓专场";
  return "B2B 批发商城";
}

function searchPlaceholderFor(capabilities: StorefrontCapabilities): string {
  const factoryEnabled = isFactorySellerEnabled(capabilities);
  if (capabilities.wholesaleEnabled && capabilities.clearanceEnabled) {
    return factoryEnabled ? "搜厂货、设备、耗材" : "搜自营货源、清仓设备";
  }
  if (capabilities.wholesaleEnabled) {
    return factoryEnabled ? "搜源头厂货、门店耗材" : "搜自营货源、门店耗材";
  }
  if (capabilities.clearanceEnabled) {
    return factoryEnabled ? "搜撤场设备、工厂尾货" : "搜撤场设备、闲置资产";
  }
  return "搜商品、商家或SKU";
}

const COMPACT_HEADER_SCROLL_THRESHOLD = 140;

type TopDropdownKey = "wholesale" | "clearance" | "merchant" | "account";

export function StorefrontHeader({
  user,
  userId,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  visibleCategories = [],
  categoriesLoaded = false,
  pageView,
  heroSeamless,
  scene,
  pickupOnly = false,
  keyword,
  cartCount,
  favoriteCount = 0,
  footprintCount = 0,
  onSceneChange,
  onTogglePickupOnly,
  onSelectCategory,
  onSellerFilterChange,
  onKeywordChange,
  onClearKeyword,
  onSearchSubmit,
  onHotKeyword,
  onGoHome,
  onOpenCart,
  onOpenFavorites,
  onOpenFootprints,
  onOpenBuyerCenter,
  onOpenAuth,
  onOpenShopApply,
  onSwitchWorkspace,
  onLogout,
}: {
  user: LiveUser | null;
  userId?: string | null;
  capabilities?: StorefrontCapabilities;
  visibleCategories?: CategoryOption[];
  categoriesLoaded?: boolean;
  pageView: StorefrontPageView;
  heroSeamless?: boolean;
  scene: StorefrontScene;
  pickupOnly?: boolean;
  keyword: string;
  cartCount: number;
  favoriteCount?: number;
  footprintCount?: number;
  onSceneChange: (scene: StorefrontScene) => void;
  onTogglePickupOnly?: (val: boolean) => void;
  onSelectCategory?: (code: string) => void;
  onSellerFilterChange?: (seller: StorefrontSellerFilter) => void;
  onKeywordChange: (val: string) => void;
  onClearKeyword: () => void;
  onSearchSubmit: () => void;
  onHotKeyword: (kw: string) => void;
  onGoHome: () => void;
  onOpenCart: () => void;
  onOpenFavorites?: () => void;
  onOpenFootprints?: () => void;
  onOpenBuyerCenter: (tab: BuyerCenterTab) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenShopApply: () => void;
  onSwitchWorkspace: (
    target: Workspace,
    overrideUser?: LiveUser | null,
  ) => void;
  onLogout: () => void;
}) {
  const { hasMerchantCenter, ownerRejectedMerchant } = resolveMerchantEntry(user);
  const hasSupplierCenter = hasSupplierWorkspace(user);
  const hasPlatformCenter = hasPlatformWorkspace(user);
  const compactHeaderRef = useRef<HTMLDivElement | null>(null);
  const searchAreaRef = useRef<HTMLDivElement | null>(null);
  const topNavRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownTriggerRefs = useRef<
    Record<TopDropdownKey, HTMLButtonElement | null>
  >({
    wholesale: null,
    clearance: null,
    merchant: null,
    account: null,
  });
  const dropdownMenuRefs = useRef<
    Record<TopDropdownKey, HTMLDivElement | null>
  >({
    wholesale: null,
    clearance: null,
    merchant: null,
    account: null,
  });
  const historyScopeId = userId ?? user?.id ?? null;
  const [searchHistory, setSearchHistory] = useState<string[]>(() =>
    loadSearchHistory(historyScopeId),
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<TopDropdownKey | null>(null);
  const [compactVisible, setCompactVisible] = useState(false);

  const isHeroSeamless = heroSeamless ?? pageView === "market";

  useStorefrontHeaderHeight(compactHeaderRef);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncCompactVisibility = () => {
      setCompactVisible(window.scrollY > COMPACT_HEADER_SCROLL_THRESHOLD);
    };
    syncCompactVisibility();
    window.addEventListener("scroll", syncCompactVisibility, { passive: true });
    return () => window.removeEventListener("scroll", syncCompactVisibility);
  }, []);

  useEffect(() => {
    setSearchHistory(loadSearchHistory(historyScopeId));
  }, [historyScopeId]);

  useEffect(() => {
    if (!historyOpen && !openDropdown) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        historyOpen &&
        searchAreaRef.current &&
        !searchAreaRef.current.contains(target)
      ) {
        setHistoryOpen(false);
      }
      if (
        openDropdown &&
        topNavRef.current &&
        !topNavRef.current.contains(target)
      ) {
        setOpenDropdown(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (openDropdown) {
          const activeKey = openDropdown;
          setOpenDropdown(null);
          dropdownTriggerRefs.current[activeKey]?.focus();
        }
        setHistoryOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [historyOpen, openDropdown]);

  const commitKeywordHistory = (kw: string) => {
    const trimmed = kw.trim();
    if (!trimmed) return;
    setSearchHistory(saveSearchHistoryTerm(trimmed, historyScopeId));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitKeywordHistory(keyword);
    setHistoryOpen(false);
    onSearchSubmit();
  };

  const handlePickKeyword = (kw: string) => {
    commitKeywordHistory(kw);
    setHistoryOpen(false);
    onHotKeyword(kw);
  };

  const factoryEnabled = isFactorySellerEnabled(capabilities);
  const selfOpOnly = isSelfOperatedOnly(capabilities);
  const dualSceneEnabled =
    capabilities.wholesaleEnabled && capabilities.clearanceEnabled;
  const packagingEnabled =
    !categoriesLoaded ||
    visibleCategories.some(
      (cat) => cat.code === "PACKAGING" && cat.enabled !== false,
    );
  const equipmentEnabled =
    !categoriesLoaded ||
    visibleCategories.some(
      (cat) => cat.code === "EQUIPMENT" && cat.enabled !== false,
    );

  const wholesaleMenuTitle = factoryEnabled
    ? "源头厂货"
    : selfOpOnly
      ? "自营直采"
      : "精选货源";
  const wholesaleAllItemLabel = factoryEnabled
    ? "全部源头批发"
    : selfOpOnly
      ? "全部自营货源"
      : "全部批发货源";

  const sceneTabs: Array<[StorefrontScene, string]> = dualSceneEnabled
    ? [
        ["ALL", "全部货源"],
        ["WHOLESALE", factoryEnabled ? "源头批发" : "精选批发"],
        ["CLEARANCE", "清仓捡漏"],
      ]
    : [
        [
          "ALL",
          capabilities.wholesaleEnabled
            ? selfOpOnly
              ? "自营货源"
              : "全部货源"
            : "清仓货源",
        ],
      ];

  const searchPlaceholder = searchPlaceholderFor(capabilities);

  const toggleDropdown = (key: TopDropdownKey) => {
    setOpenDropdown((prev) => (prev === key ? null : key));
  };

  const handleMenuKeyDown = (
    key: TopDropdownKey,
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    const menuEl = dropdownMenuRefs.current[key];
    if (!menuEl) return;
    const items = Array.from(
      menuEl.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
    );
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.findIndex(
      (item) => item === document.activeElement,
    );
    if (event.key === "Home") {
      items[0]?.focus();
      return;
    }
    if (event.key === "End") {
      items[items.length - 1]?.focus();
      return;
    }
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      currentIndex === -1
        ? event.key === "ArrowDown"
          ? 0
          : items.length - 1
        : (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const externalEntryEnabled = capabilities.externalMerchantEntryEnabled;
  const canEnterMerchantCenter =
    hasMerchantCenter && (!ownerRejectedMerchant || !externalEntryEnabled);
  const hasBackofficeAccess = hasSupplierCenter || hasPlatformCenter;
  const showOpenOrResubmitEntry =
    !canEnterMerchantCenter && externalEntryEnabled;
  const showCooperationEntry =
    !canEnterMerchantCenter && !externalEntryEnabled && !hasBackofficeAccess;
  const showMerchantDropdown =
    canEnterMerchantCenter ||
    showOpenOrResubmitEntry ||
    showCooperationEntry ||
    hasBackofficeAccess;

  const merchantMenuLabel = canEnterMerchantCenter
    ? "商家工作台"
    : showOpenOrResubmitEntry
      ? ownerRejectedMerchant
        ? "重新申请开店"
        : "免费入驻"
      : hasBackofficeAccess
        ? "工作台"
        : showCooperationEntry
          ? "供货/回收合作"
          : "工作台";

  return (
    <>
      <header
        data-testid="storefront-hero-header"
        className={`relative z-30 text-white ${
          isHeroSeamless
            ? "bg-transparent"
            : "bg-gradient-to-b from-brand-storefront to-brand-storefront-accent"
        }`}
      >
        {/* ① 1688 级顶部导航栏：Logo 提上首行左侧 + 14px 下拉菜单 + 右侧双层图标矩阵（gap 24px，零竖线） + 纯白登录按钮 */}
        <div ref={topNavRef} className="pt-3 pb-2">
          <div
            className={`${SF_CONTAINER} flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5`}
          >
            {/* 左侧：品牌 Logo + 14px 轻量化下拉导航 */}
            <div className="flex flex-wrap items-center gap-x-7 gap-y-2">
              <button
                type="button"
                className="flex shrink-0 items-center gap-2 text-left transition-opacity hover:opacity-95"
                onClick={onGoHome}
              >
                <span className="inline-flex h-9 w-9 shrink-0 overflow-hidden rounded-[10px] border-[1.5px] border-white/50 shadow-[0_3px_10px_rgba(140,30,0,0.24)]">
                  <img
                    src={BRAND_LOGO_SRC}
                    alt=""
                    width={36}
                    height={36}
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </span>
                <span className="flex flex-col leading-none">
                  <strong className="text-[20px] leading-tight font-extrabold tracking-tight text-white">
                    {BRAND.brandName}
                  </strong>
                  <small className="mt-0.5 text-[10px] leading-none font-medium text-white/85">
                    {brandSubtitleFor(capabilities)}
                  </small>
                </span>
              </button>

              <nav
                aria-label="顶部频道导航"
                className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[14px] font-medium text-white/95"
              >
                {capabilities.wholesaleEnabled && (
                  <div className="relative">
                    <button
                      ref={(el) => {
                        dropdownTriggerRefs.current.wholesale = el;
                      }}
                      type="button"
                      aria-expanded={openDropdown === "wholesale"}
                      className="inline-flex items-center gap-1 py-1 text-[14px] font-medium text-white/95 transition-colors hover:text-white"
                      onClick={() => toggleDropdown("wholesale")}
                    >
                      <span>{wholesaleMenuTitle}</span>
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-150 ${
                          openDropdown === "wholesale" ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {openDropdown === "wholesale" && (
                      <div
                        ref={(el) => {
                          dropdownMenuRefs.current.wholesale = el;
                        }}
                        role="menu"
                        aria-label={`${wholesaleMenuTitle}菜单`}
                        onKeyDown={(e) => handleMenuKeyDown("wholesale", e)}
                        className="absolute top-[calc(100%+6px)] left-0 z-50 w-40 rounded-xl border border-slate-100 bg-white p-1.5 text-[#1F2937] shadow-[0_12px_28px_rgba(15,23,42,0.14)]"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                          onClick={() => {
                            setOpenDropdown(null);
                            onTogglePickupOnly?.(false);
                            onSceneChange("WHOLESALE");
                          }}
                        >
                          {wholesaleAllItemLabel}
                        </button>
                        {factoryEnabled && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                            onClick={() => {
                              setOpenDropdown(null);
                              onSceneChange("WHOLESALE");
                              onSellerFilterChange?.("FACTORY");
                            }}
                          >
                            源头工厂直供
                          </button>
                        )}
                        {packagingEnabled && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                            onClick={() => {
                              setOpenDropdown(null);
                              onSelectCategory?.("PACKAGING");
                            }}
                          >
                            爆款包装耗材
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {capabilities.clearanceEnabled && (
                  <div className="relative">
                    <button
                      ref={(el) => {
                        dropdownTriggerRefs.current.clearance = el;
                      }}
                      type="button"
                      aria-expanded={openDropdown === "clearance"}
                      className="inline-flex items-center gap-1 py-1 text-[14px] font-medium text-white/95 transition-colors hover:text-white"
                      onClick={() => toggleDropdown("clearance")}
                    >
                      <span>企业清仓</span>
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-150 ${
                          openDropdown === "clearance" ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {openDropdown === "clearance" && (
                      <div
                        ref={(el) => {
                          dropdownMenuRefs.current.clearance = el;
                        }}
                        role="menu"
                        aria-label="企业清仓菜单"
                        onKeyDown={(e) => handleMenuKeyDown("clearance", e)}
                        className="absolute top-[calc(100%+6px)] left-0 z-50 w-40 rounded-xl border border-slate-100 bg-white p-1.5 text-[#1F2937] shadow-[0_12px_28px_rgba(15,23,42,0.14)]"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                          onClick={() => {
                            setOpenDropdown(null);
                            onTogglePickupOnly?.(false);
                            onSceneChange("CLEARANCE");
                          }}
                        >
                          全部企业清仓
                        </button>
                        {equipmentEnabled && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                            onClick={() => {
                              setOpenDropdown(null);
                              onSceneChange("CLEARANCE");
                              onSelectCategory?.("EQUIPMENT");
                            }}
                          >
                            商用撤场设备
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                          onClick={() => {
                            setOpenDropdown(null);
                            onOpenBuyerCenter("quotes");
                          }}
                        >
                          议价与预约看货
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {showMerchantDropdown && (
                  <div className="relative">
                    <button
                      ref={(el) => {
                        dropdownTriggerRefs.current.merchant = el;
                      }}
                      type="button"
                      aria-expanded={openDropdown === "merchant"}
                      className="inline-flex items-center gap-1 py-1 text-[14px] font-medium text-white/95 transition-colors hover:text-white"
                      onClick={() => toggleDropdown("merchant")}
                    >
                      <span>{merchantMenuLabel}</span>
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-150 ${
                          openDropdown === "merchant" ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {openDropdown === "merchant" && (
                      <div
                        ref={(el) => {
                          dropdownMenuRefs.current.merchant = el;
                        }}
                        role="menu"
                        aria-label="入驻与工作台菜单"
                        onKeyDown={(e) => handleMenuKeyDown("merchant", e)}
                        className="absolute top-[calc(100%+6px)] left-0 z-50 w-44 rounded-xl border border-slate-100 bg-white p-1.5 text-[#1F2937] shadow-[0_12px_28px_rgba(15,23,42,0.14)]"
                      >
                        {canEnterMerchantCenter && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-brand-storefront transition-colors hover:bg-brand-storefront-soft"
                            onClick={() => {
                              setOpenDropdown(null);
                              onSwitchWorkspace("merchant");
                            }}
                          >
                            <Store size={14} aria-hidden="true" />
                            进入商家工作台
                          </button>
                        )}
                        {showOpenOrResubmitEntry && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-brand-storefront transition-colors hover:bg-brand-storefront-soft"
                            onClick={() => {
                              setOpenDropdown(null);
                              onOpenShopApply();
                            }}
                          >
                            <Store size={14} aria-hidden="true" />
                            {ownerRejectedMerchant
                              ? "重新提交开店申请"
                              : factoryEnabled
                                ? "工厂/批发商免费入驻"
                                : "批发商免费入驻"}
                          </button>
                        )}
                        {showCooperationEntry && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-brand-storefront transition-colors hover:bg-brand-storefront-soft"
                            onClick={() => {
                              setOpenDropdown(null);
                              onOpenShopApply();
                            }}
                          >
                            <Handshake size={14} aria-hidden="true" />
                            设备回收 / 供货合作
                          </button>
                        )}
                        {hasSupplierCenter && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                            onClick={() => {
                              setOpenDropdown(null);
                              onSwitchWorkspace("supplier");
                            }}
                          >
                            代发工作台
                          </button>
                        )}
                        {hasPlatformCenter && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                            onClick={() => {
                              setOpenDropdown(null);
                              onSwitchWorkspace("platform");
                            }}
                          >
                            平台后台
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </nav>
            </div>

            {/* 右侧：上 20px 线性图标 + 下 12px 文字纵向双层矩阵（移动端自适应防溢出） + 纯白圆角登录按钮 */}
            <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-6">
              <div className="flex flex-wrap items-center gap-3.5 sm:gap-6">
                <button
                  type="button"
                  className="group relative flex flex-col items-center gap-1 text-white/95 transition-opacity hover:text-white hover:opacity-100"
                  onClick={() => onOpenFavorites?.()}
                >
                  <Star size={20} strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-[12px] leading-none font-medium">
                    收藏
                  </span>
                  {favoriteCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] leading-none font-bold text-brand-storefront shadow-xs">
                      {favoriteCount > 99 ? "99+" : favoriteCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="group relative flex flex-col items-center gap-1 text-white/95 transition-opacity hover:text-white hover:opacity-100"
                  onClick={() => onOpenFootprints?.()}
                >
                  <Footprints size={20} strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-[12px] leading-none font-medium">
                    足迹
                  </span>
                  {footprintCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-white/95 px-1 text-[10px] leading-none font-bold text-brand-storefront shadow-xs">
                      {footprintCount > 99 ? "99+" : footprintCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="group relative flex flex-col items-center gap-1 text-white/95 transition-opacity hover:text-white hover:opacity-100"
                  onClick={onOpenCart}
                >
                  <ShoppingCart
                    size={20}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="text-[12px] leading-none font-medium">
                    进货单
                  </span>
                  {cartCount > 0 && (
                    <span
                      aria-label={`进货单共 ${cartCount} 件`}
                      className="absolute -top-1.5 -right-2.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-white px-1 text-[10px] leading-none font-extrabold text-brand-storefront shadow-xs"
                    >
                      {cartCount > 99 ? "99+" : cartCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="group flex flex-col items-center gap-1 text-white/95 transition-opacity hover:text-white hover:opacity-100"
                  onClick={() => onOpenBuyerCenter("orders")}
                >
                  <FileText size={20} strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-[12px] leading-none font-medium">
                    我的订单
                  </span>
                </button>

                {capabilities.clearanceEnabled ? (
                  <button
                    type="button"
                    className="group flex flex-col items-center gap-1 text-white/95 transition-opacity hover:text-white hover:opacity-100"
                    onClick={() => onOpenBuyerCenter("quotes")}
                  >
                    <Handshake
                      size={20}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="text-[12px] leading-none font-medium">
                      议价看货
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="group flex flex-col items-center gap-1 text-white/95 transition-opacity hover:text-white hover:opacity-100"
                    onClick={() => onOpenBuyerCenter("invoices")}
                  >
                    <FileCheck2
                      size={20}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="text-[12px] leading-none font-medium">
                      我的发票
                    </span>
                  </button>
                )}
              </div>

              {user ? (
                <div className="relative">
                  <button
                    ref={(el) => {
                      dropdownTriggerRefs.current.account = el;
                    }}
                    type="button"
                    aria-expanded={openDropdown === "account"}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-3.5 text-[13px] font-semibold text-brand-storefront shadow-[0_2px_10px_rgba(180,45,0,0.14)] transition-colors hover:bg-brand-storefront-soft"
                    onClick={() => toggleDropdown("account")}
                  >
                    <User size={14} aria-hidden="true" />
                    <span className="max-w-[160px] truncate">{user.login}</span>
                    <ChevronDown size={13} aria-hidden="true" />
                  </button>
                  {openDropdown === "account" && (
                    <div
                      ref={(el) => {
                        dropdownMenuRefs.current.account = el;
                      }}
                      role="menu"
                      aria-label="会员账号菜单"
                      onKeyDown={(e) => handleMenuKeyDown("account", e)}
                      className="absolute top-[calc(100%+6px)] right-0 z-50 w-44 rounded-xl border border-slate-100 bg-white p-1.5 text-[#1F2937] shadow-[0_12px_28px_rgba(15,23,42,0.14)]"
                    >
                      {(canEnterMerchantCenter ||
                        hasSupplierCenter ||
                        hasPlatformCenter) && (
                        <>
                          {canEnterMerchantCenter && (
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-brand-storefront transition-colors hover:bg-brand-storefront-soft"
                              onClick={() => {
                                setOpenDropdown(null);
                                onSwitchWorkspace("merchant");
                              }}
                            >
                              <Store size={14} aria-hidden="true" />
                              进入商家工作台
                            </button>
                          )}
                          {hasSupplierCenter && (
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                              onClick={() => {
                                setOpenDropdown(null);
                                onSwitchWorkspace("supplier");
                              }}
                            >
                              <Store size={14} aria-hidden="true" />
                              代发工作台
                            </button>
                          )}
                          {hasPlatformCenter && (
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                              onClick={() => {
                                setOpenDropdown(null);
                                onSwitchWorkspace("platform");
                              }}
                            >
                              <Store size={14} aria-hidden="true" />
                              平台后台
                            </button>
                          )}
                          <div className="my-1 border-t border-slate-100" />
                        </>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                        onClick={() => {
                          setOpenDropdown(null);
                          onOpenBuyerCenter("orders");
                        }}
                      >
                        <FileText size={14} aria-hidden="true" />
                        买家中心
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
                        onClick={() => {
                          setOpenDropdown(null);
                          onOpenBuyerCenter("invoices");
                        }}
                      >
                        <FileCheck2 size={14} aria-hidden="true" />
                        我的发票
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium text-slate-600 transition-colors hover:bg-red-50 hover:text-red-600"
                        onClick={() => {
                          setOpenDropdown(null);
                          onLogout();
                        }}
                      >
                        <LogOut size={14} aria-hidden="true" />
                        退出登录
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-white px-5 text-[14px] font-semibold text-brand-storefront shadow-[0_2px_10px_rgba(180,45,0,0.14)] transition-colors hover:bg-brand-storefront-soft"
                  onClick={() => onOpenAuth("login")}
                >
                  登录
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ② 居中大搜索区：17px 居中频道 Tab（3px 圆角白底线）+ 46px 12px圆角搜索框 + 18px 纯净暖橙留白 */}
        <div className="pt-1.5 pb-[18px]">
          <div className={`${SF_CONTAINER}`}>
            <div ref={searchAreaRef} className="relative mx-auto max-w-[790px]">
              {/* 上方频道 Tab 居中放大至 17px、font-weight: 600 */}
              <div
                aria-label="搜索频道切换"
                className="mb-3 flex flex-wrap items-center justify-center gap-7"
              >
                {sceneTabs.map(([code, label]) => {
                  const active = !pickupOnly && scene === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={active}
                      className={`relative pb-1.5 text-[17px] leading-tight font-semibold transition-colors ${
                        active
                          ? "text-white"
                          : "text-white/80 hover:text-white"
                      }`}
                      onClick={() => {
                        onTogglePickupOnly?.(false);
                        onSceneChange(code);
                      }}
                    >
                      {label}
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute right-2 bottom-0 left-2 h-[3px] rounded-full bg-white"
                        />
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={pickupOnly}
                  className={`relative pb-1.5 text-[17px] leading-tight font-semibold transition-colors ${
                    pickupOnly
                      ? "text-white"
                      : "text-white/80 hover:text-white"
                  }`}
                  onClick={() => {
                    onSceneChange("ALL");
                    onTogglePickupOnly?.(true);
                  }}
                >
                  同城自提
                  {pickupOnly && (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 bottom-0 left-2 h-[3px] rounded-full bg-white"
                    />
                  )}
                </button>
              </div>

              {/* 46px 12px圆角矩形搜索框 */}
              <div className="flex items-center gap-[10px]">
                <form
                  className="flex h-[46px] min-w-0 flex-1 items-center gap-2 rounded-[12px] bg-white pr-1.5 pl-4 shadow-[0_6px_20px_rgba(168,42,0,0.16)] ring-1 ring-white/50 transition-shadow focus-within:ring-2 focus-within:ring-white"
                  onSubmit={handleSubmit}
                >
                  <Search
                    size={18}
                    className="shrink-0 text-[#94A3B8]"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    type="search"
                    maxLength={SEARCH_KEYWORD_MAX_LENGTH}
                    value={keyword}
                    onFocus={() => setHistoryOpen(true)}
                    onChange={(e) => onKeywordChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setHistoryOpen(false);
                        if (keyword) {
                          onClearKeyword();
                        }
                      }
                    }}
                    placeholder={searchPlaceholder}
                    aria-label="搜索商品关键词"
                    className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[#1F2937] outline-none placeholder:text-[#94A3B8] [&::-webkit-search-cancel-button]:hidden"
                  />
                  {keyword.length > 0 && (
                    <button
                      type="button"
                      aria-label="清空搜索关键词"
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#94A3B8] transition-colors hover:bg-slate-100 hover:text-[#1F2937]"
                      onClick={() => {
                        onClearKeyword();
                        searchInputRef.current?.focus();
                      }}
                    >
                      <X size={14} />
                    </button>
                  )}

                  <button
                    type="submit"
                    className="inline-flex h-[36px] shrink-0 items-center gap-1.5 rounded-[9px] bg-gradient-to-r from-brand-storefront-accent to-brand-storefront px-5 text-[14px] font-semibold text-white shadow-xs transition-opacity hover:opacity-95"
                  >
                    <Search size={15} aria-hidden="true" />
                    搜索
                  </button>
                </form>
              </div>

              {/* 最近搜索历史弹层 */}
              {historyOpen && searchHistory.length > 0 && (
                <div
                  role="region"
                  aria-label="最近搜索历史"
                  className="absolute top-[86px] right-0 left-0 z-50 rounded-2xl border border-line bg-surface p-3 text-ink-storefront shadow-xl"
                >
                  <div className="mb-2 flex items-center justify-between text-caption text-ink-muted">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Clock size={12} />
                      最近搜索
                    </span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-ink-muted transition-colors hover:bg-canvas-muted hover:text-status-danger"
                      onClick={() => {
                        clearSearchHistoryAll(historyScopeId);
                        setSearchHistory([]);
                      }}
                    >
                      <Trash2 size={11} />
                      清空历史
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {searchHistory.map((item) => (
                      <span
                        key={item}
                        className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas-subtle py-0.5 pr-1.5 pl-2.5 text-dense text-ink-secondary"
                      >
                        <button
                          type="button"
                          className="transition-colors hover:text-brand-storefront"
                          onClick={() => handlePickKeyword(item)}
                        >
                          {item}
                        </button>
                        <button
                          type="button"
                          aria-label={`删除搜索记录 ${item}`}
                          className="rounded-full p-0.5 text-ink-placeholder hover:bg-canvas-muted hover:text-status-danger"
                          onClick={() =>
                            setSearchHistory(
                              removeSearchHistoryTerm(item, historyScopeId),
                            )
                          }
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <StorefrontCompactStickyBar
        ref={compactHeaderRef}
        visible={compactVisible}
        capabilities={capabilities}
        scene={scene}
        sceneTabs={sceneTabs}
        keyword={keyword}
        placeholder={searchPlaceholder}
        cartCount={cartCount}
        searchHistory={searchHistory}
        onSceneChange={(next) => {
          onTogglePickupOnly?.(false);
          onSceneChange(next);
        }}
        onKeywordChange={onKeywordChange}
        onClearKeyword={onClearKeyword}
        onSearchSubmit={handleSubmit}
        onPickKeyword={handlePickKeyword}
        onRemoveHistoryItem={(term) =>
          setSearchHistory(removeSearchHistoryTerm(term, historyScopeId))
        }
        onClearHistory={() => {
          clearSearchHistoryAll(historyScopeId);
          setSearchHistory([]);
        }}
        onGoHome={onGoHome}
        onOpenCart={onOpenCart}
        onOpenBuyerCenter={onOpenBuyerCenter}
      />
    </>
  );
}
