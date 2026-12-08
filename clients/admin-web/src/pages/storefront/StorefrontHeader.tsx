import { hasSupplierWorkspace, hasPlatformWorkspace } from "../../domain/accessControl";
import { resolveMerchantEntry } from "../../domain/merchantEntry";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LiveUser, Workspace } from "../../types";
import type {
  BuyerCenterTab,
  StorefrontPageView,
  StorefrontScene,
} from "./storefrontTypes";
import { SfIcon } from "./StorefrontIcons";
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
  onSwitchWorkspace: (workspace: Workspace, userOverride?: LiveUser | null) => void;
  onLogout: () => void;
}) {
  const historyScopeId = userId !== undefined ? userId : (user?.id ?? null);
  const [historyItems, setHistoryItems] = useState<string[]>(() =>
    loadSearchHistory(historyScopeId),
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const el = headerRef.current;
    if (!el) return;
    const syncHeaderHeight = () => {
      const height = Math.round(el.getBoundingClientRect?.().height ?? 0);
      const rootStyle = document?.documentElement?.style;
      if (height > 0 && rootStyle && typeof rootStyle.setProperty === "function") {
        rootStyle.setProperty("--sf-header-height", `${height}px`);
      }
    };
    syncHeaderHeight();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(syncHeaderHeight);
      ro.observe(el);
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("resize", syncHeaderHeight);
    }
    return () => {
      ro?.disconnect();
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("resize", syncHeaderHeight);
      }
      const rootStyle = document?.documentElement?.style;
      if (rootStyle && typeof rootStyle.removeProperty === "function") {
        rootStyle.removeProperty("--sf-header-height");
      }
    };
  }, []);

  const merchantEntry = resolveMerchantEntry(user);
  const hasSupplier = hasSupplierWorkspace(user);
  const hasPlatform = hasPlatformWorkspace(user);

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
    <header ref={headerRef} className="sf-header-wrap">
      <div className="sf-util-bar">
        <div className="sf-container sf-util-inner">
          <div className="sf-util-left">
            <span className="sf-util-welcome">欢迎来到易富路</span>
            {user ? (
              <div className="sf-util-account">
                <span className="sf-util-user">
                  <SfIcon name="user" size={14} />
                  <b>{user.login}</b>
                </span>
                <button
                  type="button"
                  className="sf-util-link sf-util-logout"
                  onClick={onLogout}
                >
                  退出
                </button>
              </div>
            ) : (
              <div className="sf-util-auth">
                <button
                  type="button"
                  className="sf-util-link sf-util-highlight"
                  onClick={() => onOpenAuth("login")}
                >
                  请登录
                </button>
                <span className="sf-util-sep">|</span>
                <button
                  type="button"
                  className="sf-util-link"
                  onClick={() => onOpenAuth("register")}
                >
                  免费注册
                </button>
              </div>
            )}
          </div>

          <nav className="sf-util-right" aria-label="买家快捷导航">
            <button
              type="button"
              className={`sf-util-link ${pageView === "market" ? "sf-util-highlight" : ""}`}
              onClick={onGoHome}
            >
              商城首页
            </button>
            <span className="sf-util-sep">|</span>
            <button
              type="button"
              className="sf-util-link"
              onClick={() => onOpenBuyerCenter("orders")}
            >
              我的订单
            </button>
            <span className="sf-util-sep">|</span>
            <button
              type="button"
              className="sf-util-link"
              onClick={() => onOpenBuyerCenter("quotes")}
            >
              议价与看货
            </button>
            <span className="sf-util-sep">|</span>
            <button
              type="button"
              className="sf-util-link"
              onClick={() => onOpenBuyerCenter("invoices")}
            >
              我的发票
            </button>
            <span className="sf-util-sep">|</span>
            {merchantEntry.hasMerchantCenter && (
              <button
                type="button"
                className="sf-workspace-pill sf-workspace-merchant"
                onClick={() => onSwitchWorkspace("merchant")}
              >
                <SfIcon name="shop" size={13} />
                {merchantEntry.merchantCenterLabel}
              </button>
            )}
            {merchantEntry.ownerRejectedMerchant && (
              <button
                type="button"
                className="sf-util-link sf-util-highlight"
                onClick={onOpenShopApply}
              >
                入驻已驳回 · 重新提交
              </button>
            )}
            {capabilities.externalMerchantEntryEnabled &&
              !merchantEntry.hasMerchantCenter &&
              !merchantEntry.ownerRejectedMerchant && (
                <button
                  type="button"
                  className="sf-util-link sf-util-highlight"
                  onClick={onOpenShopApply}
                >
                  免费开店
                </button>
              )}
            {hasSupplier && (
              <button
                type="button"
                className="sf-workspace-pill sf-workspace-supplier"
                onClick={() => onSwitchWorkspace("supplier")}
              >
                <SfIcon name="truck" size={13} />
                代发门户
              </button>
            )}
            {hasPlatform && (
              <button
                type="button"
                className="sf-workspace-pill sf-workspace-platform"
                onClick={() => onSwitchWorkspace("platform")}
              >
                <SfIcon name="shield" size={13} />
                平台后台
              </button>
            )}
          </nav>
        </div>
      </div>

      <div className="sf-main-header">
        <div className="sf-container sf-main-header-inner">
          <button
            type="button"
            className="sf-brand"
            onClick={onGoHome}
            aria-label="返回易富路商城首页"
          >
            <span className="sf-brand-mark">易</span>
            <span className="sf-brand-copy">
              <strong>易富路</strong>
              <small>
                {capabilities.clearanceEnabled
                  ? "源头批发 & 企业清仓"
                  : "源头批发直采"}
              </small>
            </span>
          </button>

          <div className="sf-search-zone" ref={searchWrapRef}>
            <div className="sf-search-tabs" role="tablist" aria-label="搜索频道">
              <button
                type="button"
                role="tab"
                aria-selected={scene === "ALL"}
                className={scene === "ALL" ? "is-active" : ""}
                onClick={() => onSceneChange("ALL")}
              >
                全部货源
              </button>
              {capabilities.wholesaleEnabled && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === "WHOLESALE"}
                  className={scene === "WHOLESALE" ? "is-active" : ""}
                  onClick={() => onSceneChange("WHOLESALE")}
                >
                  源头批发
                </button>
              )}
              {capabilities.clearanceEnabled && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === "CLEARANCE"}
                  className={scene === "CLEARANCE" ? "is-active" : ""}
                  onClick={() => onSceneChange("CLEARANCE")}
                >
                  清仓捡漏
                </button>
              )}
            </div>

            <div className="sf-search-box-rel">
              <form className="sf-search-box" onSubmit={handleSubmit}>
                <SfIcon name="search" size={18} className="sf-search-icon" />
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
                  placeholder={
                    scene === "CLEARANCE"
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
                    className="sf-search-clear"
                    onClick={() => {
                      onClearKeyword();
                    }}
                    aria-label="清空搜索词"
                  >
                    <SfIcon name="close" size={15} />
                  </button>
                )}
                <button type="submit" className="sf-search-btn">
                  搜索
                </button>
              </form>

              {historyOpen && historyItems.length > 0 && (
                <div
                  className="sf-search-history-pop"
                  role="listbox"
                  aria-label="最近搜索历史"
                >
                  <div className="sf-search-history-head">
                    <span>
                      <SfIcon name="history" size={13} /> 最近搜索
                    </span>
                    <button
                      type="button"
                      className="sf-history-clear-all"
                      onClick={() => {
                        clearSearchHistoryAll(historyScopeId);
                        setHistoryItems([]);
                        setHistoryOpen(false);
                      }}
                    >
                      清空历史
                    </button>
                  </div>
                  <div className="sf-search-history-list">
                    {historyItems.map((term) => (
                      <div key={term} className="sf-search-history-chip">
                        <button
                          type="button"
                          className="sf-history-term-btn"
                          title={term}
                          onClick={() => handlePickKeyword(term)}
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          className="sf-history-del-btn"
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
                          <SfIcon name="close" size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="sf-hot-pills">
              <span>热搜：</span>
              {HOT_KEYWORDS.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  className={keyword === kw ? "is-active" : ""}
                  onClick={() => handlePickKeyword(kw)}
                >
                  {kw}
                </button>
              ))}
            </div>
          </div>

          <div className="sf-header-actions">
            <button
              type="button"
              className="sf-cart-trigger"
              onClick={onOpenCart}
            >
              <SfIcon name="cart" size={20} />
              <span>进货单</span>
              {cartCount > 0 && <em className="sf-cart-badge">{cartCount}</em>}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
