import { useEffect, useRef, useState, type FormEvent } from "react";
import { Tabs } from "@base-ui/react/tabs";
import {
  History,
  Search,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
  User,
  X,
} from "lucide-react";
import {
  hasPlatformWorkspace,
  hasSupplierWorkspace,
} from "../../domain/accessControl";
import { resolveMerchantEntry } from "../../domain/merchantEntry";
import type { LiveUser, Workspace } from "../../types";
import { SF_CONTAINER } from "./StorefrontPrimitives";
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

const HOT_KEYWORDS = [
  "奶茶杯",
  "封箱胶带",
  "周转收纳箱",
  "展示货架",
  "不锈钢操作台",
  "复印纸",
];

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
  onSceneChange: (next: StorefrontScene) => void;
  onKeywordChange: (next: string) => void;
  onClearKeyword: () => void;
  onSearchSubmit: () => void;
  onHotKeyword: (kw: string) => void;
  onGoHome: () => void;
  onOpenCart: () => void;
  onOpenBuyerCenter: (tab: BuyerCenterTab) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenShopApply: () => void;
  onSwitchWorkspace: (
    workspace: Workspace,
    userOverride?: LiveUser | null,
  ) => void;
  onLogout: () => void;
}) {
  const historyScopeId = userId !== undefined ? userId : (user?.id ?? null);
  const [historyItems, setHistoryItems] = useState<string[]>(() =>
    loadSearchHistory(historyScopeId),
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  useStorefrontHeaderHeight(headerRef);

  const merchantEntry = resolveMerchantEntry(user);
  const hasSupplier = hasSupplierWorkspace(user);
  const hasPlatform = hasPlatformWorkspace(user);
  const showOpenShopLink =
    capabilities.externalMerchantEntryEnabled &&
    !merchantEntry.hasMerchantCenter &&
    !merchantEntry.ownerRejectedMerchant;
  const hasTrailingUtilityAction =
    merchantEntry.hasMerchantCenter ||
    Boolean(merchantEntry.ownerRejectedMerchant) ||
    showOpenShopLink ||
    hasSupplier ||
    hasPlatform;

  useEffect(() => {
    setHistoryItems(loadSearchHistory(historyScopeId));
    setHistoryOpen(false);
  }, [historyScopeId]);

  useEffect(() => {
    if (!historyOpen) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (
        searchWrapRef.current &&
        !searchWrapRef.current.contains(e.target as Node)
      ) {
        setHistoryOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHistoryOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [historyOpen]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (keyword.trim()) {
      setHistoryItems(saveSearchHistoryTerm(keyword, historyScopeId));
    }
    setHistoryOpen(false);
    onSearchSubmit();
  };

  const handlePickKeyword = (kw: string) => {
    setHistoryItems(saveSearchHistoryTerm(kw, historyScopeId));
    setHistoryOpen(false);
    onHotKeyword(kw);
  };

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-40 border-b border-line bg-surface shadow-xs"
    >
      <div className="border-b border-line bg-canvas-subtle text-dense text-ink-muted">
        <div
          className={`${SF_CONTAINER} flex min-h-8 flex-wrap items-center justify-between gap-2 py-1`}
        >
          <div className="flex items-center gap-3">
            <span>欢迎来到易富路</span>
            {user ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-ink-storefront">
                  <User size={13} className="text-brand-storefront" />
                  <b>{user.login}</b>
                </span>
                <button
                  type="button"
                  className="text-ink-muted hover:text-brand-storefront"
                  onClick={() => {
                    setHistoryOpen(false);
                    onLogout();
                  }}
                >
                  退出
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="font-semibold text-brand-storefront hover:underline"
                  onClick={() => onOpenAuth("login")}
                >
                  请登录
                </button>
                <span className="text-line-strong">|</span>
                <button
                  type="button"
                  className="hover:text-brand-storefront"
                  onClick={() => onOpenAuth("register")}
                >
                  免费注册
                </button>
              </div>
            )}
          </div>

          <nav
            className="flex flex-wrap items-center gap-2.5"
            aria-label="买家快捷导航"
          >
            <button
              type="button"
              className={
                pageView === "market"
                  ? "font-semibold text-brand-storefront"
                  : "hover:text-brand-storefront"
              }
              onClick={onGoHome}
            >
              商城首页
            </button>
            <span className="text-line-strong">|</span>
            <button
              type="button"
              className="hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("orders")}
            >
              我的订单
            </button>
            {capabilities.clearanceEnabled && (
              <>
                <span className="text-line-strong">|</span>
                <button
                  type="button"
                  className="hover:text-brand-storefront"
                  onClick={() => onOpenBuyerCenter("quotes")}
                >
                  议价与看货
                </button>
              </>
            )}
            <span className="text-line-strong">|</span>
            <button
              type="button"
              className="hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("invoices")}
            >
              我的发票
            </button>
            {hasTrailingUtilityAction && (
              <span className="text-line-strong">|</span>
            )}
            {merchantEntry.hasMerchantCenter && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                onClick={() => onSwitchWorkspace("merchant")}
              >
                <Store size={12} />
                {merchantEntry.merchantCenterLabel}
              </button>
            )}
            {merchantEntry.ownerRejectedMerchant && (
              <button
                type="button"
                className="font-semibold text-brand-storefront hover:underline"
                onClick={onOpenShopApply}
              >
                入驻已驳回 · 重新提交
              </button>
            )}
            {showOpenShopLink && (
              <button
                type="button"
                className="font-semibold text-brand-storefront hover:underline"
                onClick={onOpenShopApply}
              >
                免费开店
              </button>
            )}
            {hasSupplier && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full border border-brand-merchant-border bg-brand-merchant-soft px-2.5 py-0.5 text-caption font-semibold text-brand-merchant hover:bg-[#ffe8dc]"
                onClick={() => onSwitchWorkspace("supplier")}
              >
                <Truck size={12} />
                代发门户
              </button>
            )}
            {hasPlatform && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full border border-brand-platform-border bg-brand-platform-soft px-2.5 py-0.5 text-caption font-semibold text-brand-platform hover:bg-blue-100"
                onClick={() => onSwitchWorkspace("platform")}
              >
                <ShieldCheck size={12} />
                平台后台
              </button>
            )}
          </nav>
        </div>
      </div>

      <div className="py-3.5">
        <div
          className={`${SF_CONTAINER} flex flex-wrap items-center justify-between gap-4`}
        >
          <button
            type="button"
            className="flex shrink-0 items-center gap-2.5 text-left"
            onClick={onGoHome}
            aria-label="返回易富路商城首页"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#ff6a00] to-brand-storefront text-xl font-black text-white shadow-sm">
              易
            </span>
            <span className="flex flex-col">
              <strong className="text-xl leading-tight font-black tracking-tight text-ink-storefront">
                易富路
              </strong>
              <small className="text-caption font-medium text-brand-storefront">
                {capabilities.wholesaleEnabled && capabilities.clearanceEnabled
                  ? "源头批发 & 企业清仓"
                  : capabilities.clearanceEnabled
                    ? "企业清仓特卖"
                    : "源头批发直采"}
              </small>
            </span>
          </button>

          <div
            className="min-w-[280px] flex-1 max-w-2xl"
            ref={searchWrapRef}
          >
            <Tabs.Root
              value={scene}
              onValueChange={(val) => {
                if (
                  val === "ALL" ||
                  val === "WHOLESALE" ||
                  val === "CLEARANCE"
                ) {
                  onSceneChange(val);
                }
              }}
            >
              <Tabs.List
                aria-label="搜索频道"
                className="mb-1 flex items-center gap-1"
              >
                <Tabs.Tab
                  value="ALL"
                  className={`rounded-t-lg px-3 py-1 text-dense font-semibold transition-colors ${
                    scene === "ALL"
                      ? "bg-brand-storefront text-white"
                      : "text-ink-secondary hover:text-brand-storefront"
                  }`}
                >
                  全部货源
                </Tabs.Tab>
                {capabilities.wholesaleEnabled && (
                  <Tabs.Tab
                    value="WHOLESALE"
                    className={`rounded-t-lg px-3 py-1 text-dense font-semibold transition-colors ${
                      scene === "WHOLESALE"
                        ? "bg-brand-storefront text-white"
                        : "text-ink-secondary hover:text-brand-storefront"
                    }`}
                  >
                    源头批发
                  </Tabs.Tab>
                )}
                {capabilities.clearanceEnabled && (
                  <Tabs.Tab
                    value="CLEARANCE"
                    className={`rounded-t-lg px-3 py-1 text-dense font-semibold transition-colors ${
                      scene === "CLEARANCE"
                        ? "bg-status-crimson text-white"
                        : "text-ink-secondary hover:text-status-crimson"
                    }`}
                  >
                    清仓捡漏
                  </Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs.Root>

            <div className="relative">
              <form
                className={`flex h-10 items-center overflow-hidden rounded-full border-2 bg-surface pl-3.5 transition-colors ${
                  scene === "CLEARANCE"
                    ? "border-status-crimson"
                    : "border-brand-storefront"
                }`}
                onSubmit={handleSubmit}
              >
                <Search
                  size={17}
                  className="shrink-0 text-ink-placeholder"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  maxLength={SEARCH_KEYWORD_MAX_LENGTH}
                  value={keyword}
                  onFocus={() => {
                    setHistoryItems(loadSearchHistory(historyScopeId));
                    setHistoryOpen(true);
                  }}
                  onChange={(e) =>
                    onKeywordChange(
                      e.target.value.slice(0, SEARCH_KEYWORD_MAX_LENGTH),
                    )
                  }
                  className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-console text-ink-storefront outline-none placeholder:text-ink-placeholder"
                  placeholder={
                    scene === "CLEARANCE" ||
                    (!capabilities.wholesaleEnabled &&
                      capabilities.clearanceEnabled)
                      ? "搜撤场货架、不锈钢设备、断码尾货…"
                      : scene === "WHOLESALE" || !capabilities.clearanceEnabled
                        ? "搜奶茶杯、胶带、五金工具、办公耗材…"
                        : "搜源头批发好货、企业撤场设备、门店耗材…"
                  }
                  aria-label="搜索商品关键词"
                />
                {keyword && (
                  <button
                    type="button"
                    className="mr-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-canvas-storefront hover:text-ink-storefront"
                    onClick={onClearKeyword}
                    aria-label="清空搜索词"
                  >
                    <X size={14} />
                  </button>
                )}
                <button
                  type="submit"
                  className={`h-full shrink-0 px-6 text-sm font-bold text-white transition-colors ${
                    scene === "CLEARANCE"
                      ? "bg-status-crimson hover:bg-rose-700"
                      : "bg-brand-storefront hover:bg-brand-storefront-hover"
                  }`}
                >
                  搜索
                </button>
              </form>

              {historyOpen && historyItems.length > 0 && (
                <div
                  className="absolute inset-x-0 top-full z-50 mt-1.5 rounded-xl border border-line bg-surface p-3 shadow-lg"
                  role="listbox"
                  aria-label="最近搜索历史"
                >
                  <div className="mb-2 flex items-center justify-between text-caption text-ink-muted">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <History size={13} /> 最近搜索
                    </span>
                    <button
                      type="button"
                      className="hover:text-brand-storefront"
                      onClick={() => {
                        clearSearchHistoryAll(historyScopeId);
                        setHistoryItems([]);
                        setHistoryOpen(false);
                      }}
                    >
                      清空历史
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {historyItems.map((term) => (
                      <div
                        key={term}
                        className="inline-flex items-center rounded-full border border-line bg-canvas-subtle text-caption text-ink-secondary"
                      >
                        <button
                          type="button"
                          className="max-w-[160px] truncate px-2.5 py-1 hover:text-brand-storefront"
                          title={term}
                          onClick={() => handlePickKeyword(term)}
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          className="pr-2 pl-0.5 text-ink-muted hover:text-status-danger"
                          aria-label={`删除历史词 ${term}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            const next = removeSearchHistoryTerm(
                              term,
                              historyScopeId,
                            );
                            setHistoryItems(next);
                          }}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-caption text-ink-muted">
              <span>热搜：</span>
              {HOT_KEYWORDS.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  className={
                    keyword === kw
                      ? "font-semibold text-brand-storefront"
                      : "hover:text-brand-storefront"
                  }
                  onClick={() => handlePickKeyword(kw)}
                >
                  {kw}
                </button>
              ))}
            </div>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              className="relative inline-flex h-10 items-center gap-2 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-4 text-console font-bold text-brand-storefront transition-colors hover:bg-[#ffe8dc]"
              onClick={onOpenCart}
            >
              <ShoppingCart size={18} />
              <span>进货单</span>
              {cartCount > 0 && (
                <em className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-storefront px-1.5 py-0.5 text-caption font-bold not-italic text-white">
                  {cartCount}
                </em>
              )}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
