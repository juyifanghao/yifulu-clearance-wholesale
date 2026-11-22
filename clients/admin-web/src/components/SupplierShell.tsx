import { useState, type ReactNode } from "react";
import type { Section, Workspace } from "../types";
import { Avatar, Icon, canSeeSection } from "./ui";

const navGroups: Array<{
  label?: string;
  items: Array<{ section: Section; label: string; icon: string; badge?: boolean }>;
}> = [
  {
    label: "交易管理",
    items: [
      { section: "dashboard", label: "工作台", icon: "grid" },
      { section: "products", label: "商品与报价", icon: "list" },
      { section: "clearance", label: "清仓批次", icon: "box" },
      { section: "quotes", label: "客户询盘", icon: "inquiry" },
      { section: "orders", label: "订单发货", icon: "package", badge: true },
    ],
  },
  {
    label: "仓储物流",
    items: [
      { section: "inventory", label: "库存与预警", icon: "warehouse" },
      { section: "suppliers", label: "代发与对账", icon: "package" },
      { section: "aftersales", label: "售后服务", icon: "shield" },
    ],
  },
  {
    label: "设置",
    items: [
      { section: "permissions", label: "成员与权限", icon: "users" },
      { section: "settings", label: "企业设置", icon: "settings" },
    ],
  },
];

const pageMeta: Record<Section, { parent: string; title: string }> = {
  dashboard: { parent: "商家工作台", title: "工作台总览" },
  merchants: { parent: "商家工作台", title: "企业资料" },
  products: { parent: "商品管理", title: "商品与报价" },
  clearance: { parent: "商品管理", title: "清仓批次" },
  wholesale: { parent: "商品管理", title: "商品与报价" },
  quotes: { parent: "商家工作台", title: "询价与报价" },
  orders: { parent: "订单管理", title: "订单发货" },
  inventory: { parent: "仓储物流", title: "库存预警" },
  suppliers: { parent: "仓储物流", title: "代发供应商与对账" },
  aftersales: { parent: "交易管理", title: "售后服务" },
  permissions: { parent: "企业设置", title: "成员与权限" },
  settings: { parent: "企业设置", title: "店铺与自提网点" },
};

const sellerTypeBadgeLabel: Record<string, { label: string; tone: string }> = {
  SELF_OPERATED: { label: "自营", tone: "orange" },
  FACTORY: { label: "工厂", tone: "blue" },
  MERCHANT: { label: "商家", tone: "green" },
};

const merchantStateText: Record<string, string> = {
  APPLIED: "您的商家入驻正在等待平台审核，审核通过后店铺与商品即可公开销售。",
  SUSPENDED: "当前店铺已暂停经营，请联系平台运营核实恢复。",
  REJECTED: "商家入驻申请已被驳回，请核对资料后重新提交。",
};

function SupplierBrandMark() {
  return (
    <span className="supplier-brand-mark" aria-hidden="true">
      <svg viewBox="0 0 44 44">
        <path
          d="M10 27c0-5 4-9 9-9 1-6 6-10 12-9 6 1 10 6 10 12 2 1 3 3 3 5 0 4-3 7-7 7H15c-3 0-5-2-5-6Z"
          fill="currentColor"
        />
        <path
          d="M19 33V21l7-5 7 5v12h-5v-8h-4v8Z"
          fill="#fff"
          opacity=".95"
        />
      </svg>
    </span>
  );
}

export function SupplierShell({
  section,
  permissions,
  merchantName = "商家工作台",
  merchantState,
  sellerType,
  userName = "商家账号",
  userRoleLabel = "商家成员",
  pendingOrderCount,
  availableWorkspaces = ["merchant"],
  onWorkspaceChange,
  onSectionChange,
  onLogout,
  children,
}: {
  section: Section;
  permissions?: string[];
  merchantName?: string;
  merchantState?: string;
  sellerType?: string;
  userName?: string;
  userRoleLabel?: string;
  pendingOrderCount?: number;
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: Section) => void;
  onLogout?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const meta = pageMeta[section] ?? pageMeta.dashboard;
  const sellerBadge = sellerType ? sellerTypeBadgeLabel[sellerType] : undefined;
  const stateNotice =
    merchantState && merchantState !== "ACTIVE"
      ? (merchantStateText[merchantState] ??
        `当前商家状态：${merchantState}`)
      : "";
  return (
    <div className={`supplier-shell ${mobileOpen ? "is-mobile-open" : ""}`}>
      <aside className="supplier-sidebar">
        <div className="supplier-brand">
          <SupplierBrandMark />
          <span>
            <b>易富路</b>
            <small>商家工作台</small>
          </span>
          <button
            className="supplier-side-close"
            onClick={() => setMobileOpen(false)}
            aria-label="关闭导航"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <nav className="supplier-nav" aria-label="商家工作台导航">
          {navGroups.map((group, groupIndex) => {
            const items = group.items.filter((item) =>
              canSeeSection("merchant", item.section, permissions),
            );
            if (items.length === 0) return null;
            return (
              <div className="supplier-nav-group" key={group.label ?? groupIndex}>
                {group.label && <span>{group.label}</span>}
                {items.map((item) => (
                  <button
                    key={item.section}
                    className={item.section === section ? "is-active" : ""}
                    onClick={() => {
                      onSectionChange(item.section);
                      setMobileOpen(false);
                    }}
                  >
                    <Icon name={item.icon} size={18} />
                    <b>{item.label}</b>
                    {item.badge &&
                      typeof pendingOrderCount === "number" &&
                      pendingOrderCount > 0 && <em>{pendingOrderCount}</em>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="supplier-side-footer">
          <div className="supplier-side-user">
            <Avatar text={userName || merchantName} />
            <span>
              <b>{userName}</b>
              <small>{userRoleLabel}</small>
            </span>
            {onLogout && (
              <button
                type="button"
                className="supplier-side-logout"
                onClick={onLogout}
                title="退出当前登录会话"
                aria-label="退出登录"
              >
                <Icon name="logout" size={16} />
              </button>
            )}
          </div>
        </div>
      </aside>
      <div className="supplier-body">
        <header className="supplier-topbar">
          <button
            className="supplier-mobile-menu"
            onClick={() => setMobileOpen(true)}
            aria-label="打开导航"
          >
            <Icon name="grid" size={20} />
          </button>
          <div className="supplier-breadcrumb">
            <span>{meta.parent}</span>
            <i>/</i>
            <b>{meta.title}</b>
          </div>
          <div className="supplier-top-actions">
            {sellerBadge && (
              <span
                className={`supplier-status-pill tone-${sellerBadge.tone}`}
                title="平台审核认定的卖家身份类型（只读）"
              >
                {sellerBadge.label}
              </span>
            )}
            <label className="supplier-company-select">
              <span>{merchantName}</span>
              <select
                value="merchant"
                aria-label="切换工作空间"
                onChange={(event) =>
                  onWorkspaceChange(event.target.value as Workspace)
                }
              >
                <option value="merchant">{merchantName}</option>
                {availableWorkspaces.includes("platform") && (
                  <option value="platform">平台管理端</option>
                )}
                {availableWorkspaces.includes("supplier") && (
                  <option value="supplier">代发供应商门户</option>
                )}
                {availableWorkspaces.includes("buyer") && (
                  <option value="buyer">买家端预览</option>
                )}
              </select>
              <Icon name="down" size={13} />
            </label>
            <button
              className="supplier-icon-btn"
              aria-label="通知（后续步骤提供）"
              disabled
              title="通知中心将在后续步骤提供"
            >
              <Icon name="bell" size={19} />
            </button>
            <button
              className="supplier-icon-btn"
              aria-label="帮助（后续步骤提供）"
              disabled
              title="帮助文档将在后续步骤提供"
            >
              <Icon name="question" size={19} />
            </button>
            <div className="supplier-profile" aria-label="当前登录账号">
              <Avatar text={userName || merchantName} />
              <span>{userName}</span>
            </div>
            {onLogout && (
              <button
                type="button"
                className="supplier-outline-button supplier-logout-btn"
                onClick={onLogout}
              >
                <Icon name="logout" size={15} />
                退出登录
              </button>
            )}
          </div>
        </header>
        <main className="supplier-main">
          {stateNotice && (
            <div className="supplier-api-gap-banner supplier-state-banner">
              <Icon name="alert" size={16} />
              <span>{stateNotice}</span>
            </div>
          )}
          {children}
        </main>
      </div>
      {mobileOpen && (
        <button
          className="supplier-mobile-scrim"
          onClick={() => setMobileOpen(false)}
          aria-label="关闭导航遮罩"
        />
      )}
      <span className="supplier-company-name" aria-hidden="true">
        {merchantName}
      </span>
    </div>
  );
}
