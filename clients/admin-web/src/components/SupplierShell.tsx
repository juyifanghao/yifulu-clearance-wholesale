import { useState, type ReactNode } from "react";
import type { Section, Workspace } from "../types";
import { Avatar, Icon } from "./ui";

const navGroups: Array<{
  label?: string;
  items: Array<{ section: Section; label: string; icon: string; badge?: boolean }>;
}> = [
  {
    label: "交易管理",
    items: [
      { section: "dashboard", label: "工作台", icon: "grid" },
      { section: "products", label: "商品与报价", icon: "list" },
      { section: "quotes", label: "客户询盘", icon: "inquiry" },
      { section: "orders", label: "订单发货", icon: "package", badge: true },
    ],
  },
  {
    label: "仓储物流",
    items: [
      { section: "inventory", label: "库存与预警", icon: "warehouse" },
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
  dashboard: { parent: "供应商工作台", title: "工作台总览" },
  merchants: { parent: "供应商工作台", title: "企业资料" },
  products: { parent: "商品管理", title: "报价" },
  clearance: { parent: "商品管理", title: "清仓商品" },
  wholesale: { parent: "商品管理", title: "报价" },
  quotes: { parent: "供应商工作台", title: "询价与报价" },
  orders: { parent: "订单管理", title: "订单发货" },
  inventory: { parent: "仓储物流", title: "库存预警" },
  aftersales: { parent: "交易管理", title: "售后服务" },
  permissions: { parent: "企业设置", title: "成员与权限" },
  settings: { parent: "企业设置", title: "企业设置" },
};

const permitted = (section: Section, permissions?: string[]) => {
  if (!permissions) return true;
  if (section === "dashboard" || section === "settings") return true;
  const required: Partial<Record<Section, string[]>> = {
    products: [
      "merchant.wholesale.create",
      "merchant.wholesale.edit",
      "merchant.clearance.create",
      "merchant.clearance.edit",
      "merchant.inventory.read",
    ],
    clearance: ["merchant.clearance.create", "merchant.clearance.edit"],
    wholesale: ["merchant.wholesale.create", "merchant.wholesale.edit"],
    quotes: ["merchant.quote.read", "merchant.quote.reply"],
    orders: [
      "merchant.order.read",
      "merchant.order.ship",
      "merchant.pickup.verify",
    ],
    inventory: ["merchant.inventory.read", "merchant.inventory.adjust"],
    aftersales: [
      "merchant.aftersales.read",
      "merchant.aftersales.review",
    ],
    permissions: ["merchant.staff.manage"],
  };
  return Boolean(
    required[section]?.some((permission) => permissions.includes(permission)),
  );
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
  merchantName = "江西华盛五金有限公司",
  availableWorkspaces = ["merchant", "buyer"],
  onWorkspaceChange,
  onSectionChange,
  children,
}: {
  section: Section;
  permissions?: string[];
  merchantName?: string;
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: Section) => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const meta = pageMeta[section] ?? pageMeta.dashboard;
  return (
    <div className={`supplier-shell ${mobileOpen ? "is-mobile-open" : ""}`}>
      <aside className="supplier-sidebar">
        <div className="supplier-brand">
          <SupplierBrandMark />
          <span>
            <b>集采云</b>
            <small>供应商工作台</small>
          </span>
          <button
            className="supplier-side-close"
            onClick={() => setMobileOpen(false)}
            aria-label="关闭导航"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <nav className="supplier-nav" aria-label="供应商工作台导航">
          {navGroups.map((group, groupIndex) => {
            const items = group.items.filter((item) =>
              permitted(item.section, permissions),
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
                    {item.badge && <em>12</em>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="supplier-side-footer">
          <div className="supplier-service">
            <Icon name="question" size={17} />
            <span>专属客服</span>
            <Icon name="chevron" size={14} />
          </div>
          <div className="supplier-side-user">
            <Avatar text="张" />
            <span>
              <b>张经理</b>
              <small>企业管理员</small>
            </span>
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
            <label className="supplier-company-select">
              <span>江西华盛五金有限公司</span>
              <select
                value="merchant"
                aria-label="切换工作空间"
                onChange={(event) =>
                  onWorkspaceChange(event.target.value as Workspace)
                }
              >
                <option value="merchant">江西华盛五金有限公司</option>
                {availableWorkspaces.includes("platform") && (
                  <option value="platform">平台管理端</option>
                )}
                {availableWorkspaces.includes("buyer") && (
                  <option value="buyer">买家端预览</option>
                )}
              </select>
              <Icon name="down" size={13} />
            </label>
            <button className="supplier-icon-btn" aria-label="通知">
              <Icon name="bell" size={19} />
              <i />
            </button>
            <button className="supplier-icon-btn" aria-label="帮助">
              <Icon name="question" size={19} />
            </button>
            <button className="supplier-profile">
              <Avatar text="张" />
              <span>张经理</span>
              <Icon name="down" size={13} />
            </button>
          </div>
        </header>
        <main className="supplier-main">{children}</main>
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
