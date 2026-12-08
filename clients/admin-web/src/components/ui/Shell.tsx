import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  canSeeSection,
} from "../../domain/accessControl";
import {
  PLATFORM_MENU_GROUPS,
  SHELL_MERCHANT_MENU_GROUPS,
} from "../../domain/navigation";
import type {
  Merchant,
  Order,
  PlatformPendingCounts,
  PlatformSection,
  Product,
  Workspace,
} from "../../types";
import { hasOpenOverlay } from "../overlayStack";
import { Icon } from "../primitives";
import { QuickSearchBar } from "./QuickSearchBar";
import { Avatar } from "./StatusBadges";

const WORKSPACE_NAME_LABEL: Record<Workspace, string> = {
  platform: "平台管理端",
  merchant: "商家工作台",
  supplier: "代发供应商门户",
  buyer: "采购商城",
};

/** 导航壳层组件属性 */
export interface ShellProps {
  workspace: "platform" | "merchant";
  section: PlatformSection;
  access?: AccessContext;
  merchantName?: string;
  userName?: string;
  userRoleLabel?: string;
  pendingOrderCount?: number;
  pendingCounts?: PlatformPendingCounts;
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: PlatformSection) => void;
  onQuickSearchSelect?: (section: PlatformSection, keyword: string) => void;
  onLogout?: () => void;
  storefrontLink?: ReactNode;
  children: ReactNode;
}

/** 平台管理端与商家工作台共用导航壳层 */
export function Shell({
  workspace,
  section,
  access = ANONYMOUS_ACCESS,
  merchantName = "当前商家",
  userName,
  userRoleLabel,
  pendingOrderCount,
  pendingCounts,
  products,
  orders,
  merchants,
  availableWorkspaces = ["platform"],
  onWorkspaceChange,
  onSectionChange,
  onQuickSearchSelect,
  onLogout,
  storefrontLink,
  children,
}: ShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!accountOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        accountRef.current &&
        event.target instanceof Node &&
        !accountRef.current.contains(event.target)
      ) {
        setAccountOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !hasOpenOverlay()) {
        setAccountOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [accountOpen]);

  const rawGroups =
    workspace === "platform" ? PLATFORM_MENU_GROUPS : SHELL_MERCHANT_MENU_GROUPS;
  const visibleGroups = rawGroups
    .map((group) => ({
      group: group.group,
      items: group.items.filter((item) =>
        canSeeSection(workspace, item.section, access),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const flatMenu = visibleGroups.flatMap((g) => g.items);

  const title = workspace === "platform" ? "平台管理" : "商家工作台";
  const displayUser =
    userName || (workspace === "platform" ? "平台账号" : merchantName);
  const displayRole =
    userRoleLabel || (workspace === "platform" ? "平台岗位" : "商家成员");
  const roleChips = displayRole
    .split(" / ")
    .map((item) => item.trim())
    .filter(Boolean);

  const badgeForSection = (sec: PlatformSection): number => {
    if (workspace === "platform") {
      if (sec === "merchants") return pendingCounts?.merchants ?? 0;
      if (sec === "clearance") return pendingCounts?.clearance ?? 0;
      if (sec === "wholesale") return pendingCounts?.wholesale ?? 0;
      if (sec === "aftersales") return pendingCounts?.aftersales ?? 0;
      if (sec === "finance") return pendingCounts?.finance ?? 0;
      if (sec === "orders") {
        return pendingCounts?.orders ?? pendingOrderCount ?? 0;
      }
    }
    if (sec === "orders") return pendingOrderCount ?? 0;
    return 0;
  };

  return (
    <div className={`console-shell ${mobileOpen ? "sidebar-open" : ""}`}>
      <aside className="sidebar">
        <div className="brand-wrap">
          <div className="brand-mark">易</div>
          <div>
            <div className="brand-name">易富路</div>
            <div className="brand-caption">清仓与批发运营中心</div>
          </div>
          <button
            type="button"
            className="sidebar-close"
            onClick={() => setMobileOpen(false)}
            aria-label="收起侧栏"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <nav className="side-nav" aria-label="主导航">
          {visibleGroups.map((group, idx) => (
            <div className="side-nav-group" key={group.group || `group-${idx}`}>
              {group.group && (
                <div className="sidebar-label">{group.group}</div>
              )}
              {group.items.map((item) => {
                const count = badgeForSection(item.section);
                return (
                  <button
                    type="button"
                    key={item.section}
                    className={`side-link ${section === item.section ? "active" : ""}`}
                    onClick={() => {
                      onSectionChange(item.section);
                      setMobileOpen(false);
                    }}
                  >
                    <Icon name={item.icon} size={17} />
                    <span>{item.label}</span>
                    {count > 0 && <span className="menu-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            <Avatar text={displayUser} />
            <div>
              <b>{displayUser}</b>
              <span>{displayRole}</span>
            </div>
            {onLogout && (
              <button
                type="button"
                className="sidebar-logout-btn"
                onClick={onLogout}
                title="退出登录"
                aria-label="退出登录"
              >
                <Icon name="logout" size={16} />
              </button>
            )}
          </div>
        </div>
      </aside>
      <div className="shell-body">
        <header className="topbar">
          <button
            type="button"
            className="mobile-menu"
            onClick={() => setMobileOpen(true)}
            aria-label="展开菜单"
          >
            <Icon name="grid" size={20} />
          </button>
          <div className="breadcrumb">
            <span>{title}</span>
            <Icon name="chevron" size={14} />
            <strong>
              {flatMenu.find((item) => item.section === section)?.label ||
                "经营概览"}
            </strong>
          </div>
          <div className="topbar-actions">
            <QuickSearchBar
              workspace={workspace}
              access={access}
              products={products}
              orders={orders}
              merchants={merchants}
              onNavigate={onSectionChange}
              onSelectSearch={onQuickSearchSelect}
            />
            {storefrontLink ?? (
              <a href="#market" className="storefront-jump-link">
                <Icon name="cart" size={15} />
                <span>逛采购商城</span>
              </a>
            )}
            <div className="account-popover-wrap" ref={accountRef}>
              <button
                type="button"
                className={`top-avatar-btn ${accountOpen ? "is-open" : ""}`}
                onClick={() => setAccountOpen((prev) => !prev)}
                aria-expanded={accountOpen}
                aria-label="账号与工作台菜单"
              >
                <Avatar text={displayUser} />
                <span className="top-avatar-meta">
                  <b>{displayUser}</b>
                  <small>{roleChips[0] ?? displayRole}</small>
                </span>
                <Icon name="down" size={13} />
              </button>
              {accountOpen && (
                <div className="account-popover" role="menu">
                  <div className="account-popover-head">
                    <Avatar text={displayUser} className="avatar-lg" />
                    <div>
                      <b>{displayUser}</b>
                      <div className="account-role-pills">
                        {roleChips.map((chip) => (
                          <span key={chip} className="account-role-pill">
                            {chip}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  {availableWorkspaces.length > 1 && (
                    <div className="account-popover-group">
                      <span className="account-popover-label">切换工作台</span>
                      {availableWorkspaces.map((ws) => (
                        <button
                          key={ws}
                          type="button"
                          className={`account-popover-item ${ws === workspace ? "is-current" : ""}`}
                          onClick={() => {
                            setAccountOpen(false);
                            onWorkspaceChange(ws);
                          }}
                        >
                          <Icon
                            name={
                              ws === "platform"
                                ? "shield"
                                : ws === "buyer"
                                  ? "cart"
                                  : "shop"
                            }
                            size={15}
                          />
                          <span>{WORKSPACE_NAME_LABEL[ws]}</span>
                          {ws === workspace && <em>当前</em>}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="account-popover-group">
                    <button
                      type="button"
                      className="account-popover-item"
                      onClick={() => {
                        setAccountOpen(false);
                        onSectionChange("settings");
                      }}
                    >
                      <Icon name="settings" size={15} />
                      <span>
                        {workspace === "platform"
                          ? "系统运行与审计日志"
                          : "店铺设置"}
                      </span>
                    </button>
                    {onLogout && (
                      <button
                        type="button"
                        className="account-popover-item is-danger"
                        onClick={() => {
                          setAccountOpen(false);
                          onLogout();
                        }}
                      >
                        <Icon name="logout" size={15} />
                        <span>退出当前账号</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
