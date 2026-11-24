import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LiveUser, Workspace } from "../../types";
import type {
  BuyerCenterTab,
  StorefrontPageView,
  StorefrontScene,
} from "./storefrontTypes";
import { SfIcon } from "./StorefrontIcons";

const HOT_KEYWORDS = [
  "奶茶杯",
  "封箱胶带",
  "周转收纳箱",
  "展示货架",
  "不锈钢操作台",
  "复印纸",
];

const SEARCH_HISTORY_KEY = "yifulu.search.history.v1";

export function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .slice(0, 8);
  } catch {
    return [];
  }
}

export function saveSearchHistoryTerm(term: string): string[] {
  const clean = term.trim();
  if (!clean) return loadSearchHistory();
  const prev = loadSearchHistory().filter((item) => item !== clean);
  const next = [clean, ...prev].slice(0, 8);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

function removeSearchHistoryTerm(term: string): string[] {
  const next = loadSearchHistory().filter((item) => item !== term);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

function clearSearchHistoryAll(): void {
  try {
    localStorage.removeItem(SEARCH_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function StorefrontHeader({
  user,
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
  onSwitchWorkspace: (workspace: Workspace) => void;
  onLogout: () => void;
}) {
  const [historyItems, setHistoryItems] = useState<string[]>(loadSearchHistory);
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const hasMerchant = Boolean(user && (user.merchants?.length ?? 0) > 0);
  const merchantRejected = Boolean(
    hasMerchant && user?.merchants[0]?.state === "REJECTED",
  );
  const merchantPending = Boolean(
    hasMerchant &&
      user?.merchants[0]?.state !== "ACTIVE" &&
      user?.merchants[0]?.state !== "REJECTED",
  );
  const hasSupplier = Boolean(user && (user.suppliers?.length ?? 0) > 0);
  const hasPlatform = Boolean(
    user &&
      ((user.platformRoles?.length ?? 0) > 0 ||
        (user.permissions?.length ?? 0) > 0),
  );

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
      setHistoryItems(saveSearchHistoryTerm(keyword));
    }
    setHistoryOpen(false);
    onSearchSubmit();
  };

  const handlePickKeyword = (kw: string) => {
    setHistoryItems(saveSearchHistoryTerm(kw));
    setHistoryOpen(false);
    onHotKeyword(kw);
  };

  return (
    <header className="sf-header-wrap">
      <div className="sf-util-bar">
        <div className="sf-container sf-util-inner">
          <div className="sf-util-left">
            <span className="sf-util-welcome">易富路 · B2B源头批发与企业清仓</span>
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
            {merchantRejected ? (
              <button
                type="button"
                className="sf-util-link sf-util-highlight"
                onClick={onOpenShopApply}
              >
                入驻已驳回 · 重新提交
              </button>
            ) : hasMerchant ? (
              <button
                type="button"
                className="sf-workspace-pill sf-workspace-merchant"
                onClick={() => onSwitchWorkspace("merchant")}
              >
                <SfIcon name="shop" size={13} />
                {merchantPending ? "卖家中心（审核中）" : "卖家中心"}
              </button>
            ) : (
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
              <small>源头批发 &amp; 企业清仓</small>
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
              <button
                type="button"
                role="tab"
                aria-selected={scene === "WHOLESALE"}
                className={scene === "WHOLESALE" ? "is-active" : ""}
                onClick={() => onSceneChange("WHOLESALE")}
              >
                源头批发
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scene === "CLEARANCE"}
                className={scene === "CLEARANCE" ? "is-active" : ""}
                onClick={() => onSceneChange("CLEARANCE")}
              >
                清仓捡漏
              </button>
            </div>

            <div className="sf-search-box-rel">
              <form className="sf-search-box" onSubmit={handleSubmit}>
                <SfIcon name="search" size={18} className="sf-search-icon" />
                <input
                  type="text"
                  value={keyword}
                  onFocus={() => {
                    setHistoryItems(loadSearchHistory());
                    setHistoryOpen(true);
                  }}
                  onChange={(e) => onKeywordChange(e.target.value)}
                  placeholder={
                    scene === "CLEARANCE"
                      ? "搜撤场货架、不锈钢设备、断码尾货…"
                      : scene === "WHOLESALE"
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
                        clearSearchHistoryAll();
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
                            const next = removeSearchHistoryTerm(term);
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
