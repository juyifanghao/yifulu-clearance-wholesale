import { type FormEvent } from "react";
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

export function StorefrontHeader({
  user,
  pageView,
  scene,
  keyword,
  cartCount,
  onSceneChange,
  onKeywordChange,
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
  const hasMerchant = Boolean(user && (user.merchants?.length ?? 0) > 0);
  const merchantPending = Boolean(
    hasMerchant && user?.merchants[0]?.state !== "ACTIVE",
  );
  const hasSupplier = Boolean(user && (user.suppliers?.length ?? 0) > 0);
  const hasPlatform = Boolean(
    user &&
      ((user.platformRoles?.length ?? 0) > 0 ||
        (user.permissions?.length ?? 0) > 0),
  );

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSearchSubmit();
  };

  return (
    <header className="sf-header-wrap">
      <div className="sf-util-bar">
        <div className="sf-container sf-util-inner">
          <div className="sf-util-left">
            <span className="sf-util-welcome">欢迎来到易富路批发清仓网</span>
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
            {pageView !== "market" && (
              <button
                type="button"
                className="sf-util-link sf-util-highlight"
                onClick={onGoHome}
              >
                采购商城首页
              </button>
            )}
            <button
              type="button"
              className="sf-util-link"
              onClick={() => onOpenBuyerCenter("orders")}
            >
              我的订单
            </button>
            <button
              type="button"
              className="sf-util-link"
              onClick={onOpenCart}
            >
              进货单 ({cartCount})
            </button>
            <button
              type="button"
              className="sf-util-link"
              onClick={() => onOpenBuyerCenter("quotes")}
            >
              我的议价
            </button>
            <button
              type="button"
              className="sf-util-link"
              onClick={() => onOpenBuyerCenter("invoices")}
            >
              开票抬头
            </button>
            <span className="sf-util-sep">|</span>
            {hasMerchant ? (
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

          <div className="sf-search-zone">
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

            <form className="sf-search-box" onSubmit={handleSubmit}>
              <SfIcon name="search" size={18} className="sf-search-icon" />
              <input
                type="search"
                value={keyword}
                onChange={(e) => onKeywordChange(e.target.value)}
                placeholder={
                  scene === "CLEARANCE"
                    ? "搜门店撤场货架、不锈钢设备、断码尾货…"
                    : scene === "WHOLESALE"
                      ? "搜源头工厂奶茶杯、胶带、五金工具、办公耗材…"
                      : "搜源头批发好货、企业撤场设备、门店高频耗材…"
                }
                aria-label="搜索商品关键词"
              />
              {keyword && (
                <button
                  type="button"
                  className="sf-search-clear"
                  onClick={() => {
                    onKeywordChange("");
                    onHotKeyword("");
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

            <div className="sf-hot-pills">
              <span>热搜：</span>
              {HOT_KEYWORDS.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  className={keyword === kw ? "is-active" : ""}
                  onClick={() => onHotKeyword(kw)}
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
              <em className="sf-cart-badge">{cartCount}</em>
            </button>
            <button
              type="button"
              className="sf-orders-trigger"
              onClick={() => onOpenBuyerCenter("orders")}
            >
              <SfIcon name="invoice" size={18} />
              <span>我的订单</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
