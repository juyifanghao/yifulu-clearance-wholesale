import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Camera,
  Clock,
  FileText,
  Handshake,
  Home,
  Search,
  ShoppingCart,
  Store,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  hasPlatformWorkspace,
  hasSupplierWorkspace,
} from "../../domain/accessControl";
import { resolveMerchantEntry } from "../../domain/merchantEntry";
import type { LiveUser, Workspace } from "../../types";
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
import { useStorefrontHeaderHeight } from "./app/useStorefrontHeaderHeight";
import { ImageSearchHelperModal } from "./ImageSearchHelperModal";
import { SF_CONTAINER } from "./StorefrontPrimitives";
import type {
  BuyerCenterTab,
  StorefrontPageView,
  StorefrontScene,
} from "./storefrontTypes";

export {
  SEARCH_KEYWORD_MAX_LENGTH,
  loadSearchHistory,
  saveSearchHistoryTerm,
  searchHistoryStorageKey,
};

const WHOLESALE_HOT_KEYWORDS = [
  "包装耗材",
  "置物货架",
  "工作服",
  "打包胶带",
  "门店纸杯",
  "五金工具",
];
const CLEARANCE_HOT_KEYWORDS = [
  "不锈钢操作台",
  "撤场设备",
  "仓储货架",
  "冷柜展示架",
  "工作服尾货",
];
const COMBINED_HOT_KEYWORDS = [
  "包装耗材",
  "不锈钢操作台",
  "置物货架",
  "工作服",
  "打包胶带",
  "门店纸杯",
  "五金工具",
];

function brandSubtitleFor(capabilities: StorefrontCapabilities): string {
  if (capabilities.wholesaleEnabled && capabilities.clearanceEnabled) {
    return "源头批发 & 企业清仓";
  }
  if (capabilities.wholesaleEnabled) return "源头工厂批发市场";
  if (capabilities.clearanceEnabled) return "企业撤场清仓专场";
  return "B2B 批发商城";
}

function searchPlaceholderFor(capabilities: StorefrontCapabilities): string {
  if (capabilities.wholesaleEnabled && capabilities.clearanceEnabled) {
    return "搜索源头批发好货、企业撤场设备、门店耗材...";
  }
  if (capabilities.wholesaleEnabled) {
    return "搜索源头批发好货、门店耗材、办公与五金...";
  }
  if (capabilities.clearanceEnabled) {
    return "搜索企业撤场设备、工厂尾货、仓储货架...";
  }
  return "搜索商品标题、类目、商家名称或 SKU 编码...";
}

function hotKeywordsFor(capabilities: StorefrontCapabilities): string[] {
  if (capabilities.wholesaleEnabled && capabilities.clearanceEnabled) {
    return COMBINED_HOT_KEYWORDS;
  }
  if (capabilities.wholesaleEnabled) return WHOLESALE_HOT_KEYWORDS;
  if (capabilities.clearanceEnabled) return CLEARANCE_HOT_KEYWORDS;
  return COMBINED_HOT_KEYWORDS;
}

export function StorefrontHeader({
  user,
  userId,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  pageView,
  scene,
  keyword,
  cartCount,
  onSceneChange,
  onKeywordChange,
  onClearKeyword,
  onSearchSubmit,
  onHotKeyword,
  onGoHome,
  onOpenCart,
  onOpenBuyerCenter,
  onOpenAuth,
  onOpenShopApply,
  onSwitchWorkspace,
  onLogout,
}: {
  user: LiveUser | null;
  userId?: string | null;
  capabilities?: StorefrontCapabilities;
  pageView: StorefrontPageView;
  scene: StorefrontScene;
  keyword: string;
  cartCount: number;
  onSceneChange: (scene: StorefrontScene) => void;
  onKeywordChange: (val: string) => void;
  onClearKeyword: () => void;
  onSearchSubmit: () => void;
  onHotKeyword: (kw: string) => void;
  onGoHome: () => void;
  onOpenCart: () => void;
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
  const headerRef = useRef<HTMLElement | null>(null);
  const searchAreaRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const historyScopeId = userId ?? user?.id ?? null;
  const [searchHistory, setSearchHistory] = useState<string[]>(() =>
    loadSearchHistory(historyScopeId),
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [imageSearchOpen, setImageSearchOpen] = useState(false);

  useStorefrontHeaderHeight(headerRef);

  useEffect(() => {
    setSearchHistory(loadSearchHistory(historyScopeId));
  }, [historyScopeId]);

  useEffect(() => {
    if (!historyOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        searchAreaRef.current &&
        !searchAreaRef.current.contains(event.target as Node)
      ) {
        setHistoryOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [historyOpen]);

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

  const sceneTabs: Array<[StorefrontScene, string]> = [["ALL", "全部货源"]];
  if (capabilities.wholesaleEnabled) {
    sceneTabs.push(["WHOLESALE", "源头批发"]);
  }
  if (capabilities.clearanceEnabled) {
    sceneTabs.push(["CLEARANCE", "清仓抢漏"]);
  }

  const hotKeywords = hotKeywordsFor(capabilities);

  return (
    <>
      <header
        ref={headerRef}
        className="sticky top-0 z-40 bg-gradient-to-b from-[#ff4b00] via-[#ff5e12] to-[#ff7526] text-white shadow-[0_6px_22px_rgba(204,54,0,0.22)]"
      >
        {/* 顶部轻量功能通栏（与主搜索区融合为统一暖橙渐变） */}
        <div className="border-b border-white/15 bg-black/5 text-caption">
          <div
            className={`${SF_CONTAINER} flex min-h-8 flex-wrap items-center justify-between gap-2 py-1`}
          >
            <div className="flex flex-wrap items-center gap-2 text-white/90">
              <span>欢迎来到易富路</span>
              {user ? (
                <>
                  <span className="inline-flex items-center gap-1 font-semibold text-white">
                    <User size={12} />
                    {user.login}
                  </span>
                  <button
                    type="button"
                    className="rounded px-1.5 py-0.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                    onClick={onLogout}
                  >
                    [退出]
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="rounded px-1.5 py-0.5 font-semibold text-white underline-offset-2 transition-colors hover:bg-white/15 hover:underline"
                    onClick={() => onOpenAuth("login")}
                  >
                    请登录
                  </button>
                  <button
                    type="button"
                    className="rounded px-1.5 py-0.5 text-white/90 transition-colors hover:bg-white/15 hover:text-white"
                    onClick={() => onOpenAuth("register")}
                  >
                    免费注册
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1 text-white/90">
              <button
                type="button"
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors hover:bg-white/15 hover:text-white ${
                  pageView === "market" ? "bg-white/15 font-semibold text-white" : ""
                }`}
                onClick={onGoHome}
              >
                <Home size={12} />
                商城首页
              </button>
              <span className="text-white/30" aria-hidden="true">
                |
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors hover:bg-white/15 hover:text-white"
                onClick={() => onOpenBuyerCenter("orders")}
              >
                <FileText size={12} />
                我的订单
              </button>
              {capabilities.clearanceEnabled && (
                <>
                  <span className="text-white/30" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors hover:bg-white/15 hover:text-white"
                    onClick={() => onOpenBuyerCenter("quotes")}
                  >
                    <Handshake size={12} />
                    议价与看货
                  </button>
                </>
              )}
              <span className="text-white/30" aria-hidden="true">
                |
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors hover:bg-white/15 hover:text-white"
                onClick={() => onOpenBuyerCenter("invoices")}
              >
                我的发票
              </button>
              <span className="text-white/30" aria-hidden="true">
                |
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors hover:bg-white/15 hover:text-white"
                onClick={onOpenCart}
              >
                <ShoppingCart size={12} />
                进货单
                {cartCount > 0 && (
                  <span className="rounded-full bg-white px-1.5 text-[10px] leading-4 font-bold text-[#ff5000]">
                    {cartCount > 99 ? "99+" : cartCount}
                  </span>
                )}
              </button>

              {hasMerchantCenter && !ownerRejectedMerchant ? (
                <>
                  <span className="text-white/30" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full border border-white/35 bg-white/18 px-2.5 py-0.5 font-semibold text-white transition-colors hover:bg-white/28"
                    onClick={() => onSwitchWorkspace("merchant")}
                  >
                    <Store size={12} />
                    商家工作台
                  </button>
                </>
              ) : ownerRejectedMerchant ? (
                <>
                  <span className="text-white/30" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-400/25 px-2.5 py-0.5 font-semibold text-white transition-colors hover:bg-amber-400/35"
                    onClick={onOpenShopApply}
                  >
                    <Store size={12} />
                    重新申请开店
                  </button>
                </>
              ) : (
                <>
                  <span className="text-white/30" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold text-white transition-colors hover:bg-white/15"
                    onClick={onOpenShopApply}
                  >
                    <Store size={12} />
                    免费开店
                  </button>
                </>
              )}

              {hasSupplierCenter && (
                <>
                  <span className="text-white/30" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full border border-white/30 bg-white/15 px-2.5 py-0.5 font-semibold text-white transition-colors hover:bg-white/25"
                    onClick={() => onSwitchWorkspace("supplier")}
                  >
                    代发工作台
                  </button>
                </>
              )}

              {hasPlatformCenter && (
                <>
                  <span className="text-white/30" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full border border-white/30 bg-white/15 px-2.5 py-0.5 font-semibold text-white transition-colors hover:bg-white/25"
                    onClick={() => onSwitchWorkspace("platform")}
                  >
                    平台后台
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 主搜索区（全幅暖橙渐变 + 轻量白字下划线频道 Tab + 以图找货 + 进货单角标） */}
        <div className="pt-2.5 pb-3.5">
          <div
            className={`${SF_CONTAINER} flex flex-wrap items-center justify-between gap-4`}
          >
            {/* 品牌 Logo */}
            <button
              type="button"
              className="flex shrink-0 items-center gap-2.5 text-left transition-opacity hover:opacity-95"
              onClick={onGoHome}
            >
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white text-[22px] font-black text-[#ff5000] shadow-[0_4px_14px_rgba(180,45,0,0.20)]">
                易
              </span>
              <span className="flex flex-col">
                <strong className="text-[22px] leading-tight font-extrabold tracking-tight text-white">
                  易富路
                </strong>
                <small className="text-caption font-medium text-white/85">
                  {brandSubtitleFor(capabilities)}
                </small>
              </span>
            </button>

            {/* 搜索主区 */}
            <div ref={searchAreaRef} className="relative min-w-0 flex-1 max-w-[760px]">
              {/* 轻量白字下划线频道 Tab（不抢搜索按钮焦点） */}
              <div className="mb-1.5 flex items-center gap-5 pl-2">
                {sceneTabs.map(([code, label]) => {
                  const active = scene === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      className={`relative pb-1 text-console transition-colors ${
                        active
                          ? "font-bold text-white"
                          : "font-medium text-white/80 hover:text-white"
                      }`}
                      onClick={() => onSceneChange(code)}
                    >
                      {label}
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute right-0 bottom-0 left-0 h-[2.5px] rounded-full bg-white"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* 白色圆角搜索框 + 橙色搜索主按钮 + 紧贴「以图找货」 */}
              <form
                className="flex h-11 items-center gap-1.5 rounded-full bg-white pr-1.5 pl-4 shadow-[0_6px_22px_rgba(168,42,0,0.18)] ring-1 ring-white/40 transition-shadow focus-within:ring-2 focus-within:ring-white"
                onSubmit={handleSubmit}
              >
                <Search
                  size={16}
                  className="shrink-0 text-ink-placeholder"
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
                  placeholder={searchPlaceholderFor(capabilities)}
                  aria-label="搜索商品关键词"
                  className="h-full min-w-0 flex-1 bg-transparent text-console text-ink-storefront outline-none placeholder:text-ink-placeholder [&::-webkit-search-cancel-button]:hidden"
                />
                {keyword.length > 0 && (
                  <button
                    type="button"
                    aria-label="清空搜索关键词"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-placeholder transition-colors hover:bg-canvas-muted hover:text-ink-storefront"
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
                  className="inline-flex h-8.5 shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#ff6a00] to-[#ff4b00] px-5 text-console font-bold text-white shadow-xs transition-opacity hover:opacity-95"
                >
                  <Search size={14} aria-hidden="true" />
                  搜索
                </button>

                <button
                  type="button"
                  aria-label="以图找货"
                  className="inline-flex h-8.5 shrink-0 items-center gap-1 rounded-full border border-[#ffd2b8] bg-[#fff4ec] px-3.5 text-dense font-semibold text-[#ff5000] transition-colors hover:border-[#ff8c4d] hover:bg-[#ffe8d9]"
                  onClick={() => {
                    setHistoryOpen(false);
                    setImageSearchOpen(true);
                  }}
                >
                  <Camera size={14} aria-hidden="true" />
                  <span className="hidden sm:inline">以图找货</span>
                </button>
              </form>

              {/* 最近搜索历史弹层 */}
              {historyOpen && searchHistory.length > 0 && (
                <div
                  role="region"
                  aria-label="最近搜索历史"
                  className="absolute top-[74px] right-0 left-0 z-50 rounded-2xl border border-line bg-surface p-3 text-ink-storefront shadow-xl"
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

              {/* 热搜词 */}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-2 text-caption text-white/85">
                {hotKeywords.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    className="transition-colors hover:text-white hover:underline"
                    onClick={() => handlePickKeyword(kw)}
                  >
                    {kw}
                  </button>
                ))}
              </div>
            </div>

            {/* 进货单白色胶囊按钮 + 实时件数角标 */}
            <button
              type="button"
              className="relative inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-white px-5 text-console font-bold text-[#ff5000] shadow-[0_6px_18px_rgba(168,42,0,0.16)] transition-all hover:bg-[#fff8f4] hover:shadow-[0_8px_22px_rgba(168,42,0,0.22)]"
              onClick={onOpenCart}
            >
              <ShoppingCart size={18} strokeWidth={2.2} />
              <span>进货单</span>
              {cartCount > 0 && (
                <span
                  aria-label={`进货单共 ${cartCount} 件`}
                  className="absolute -top-1.5 -right-1 inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-full border-2 border-[#ff5e12] bg-[#ff3b00] px-1.5 text-[11px] leading-none font-extrabold text-white shadow-xs"
                >
                  {cartCount > 99 ? "99+" : cartCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <ImageSearchHelperModal
        open={imageSearchOpen}
        onClose={() => setImageSearchOpen(false)}
        onSearchKeyword={handlePickKeyword}
      />
    </>
  );
}
