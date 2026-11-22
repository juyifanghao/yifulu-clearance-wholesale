import { useState, type ReactNode } from "react";
import { productStatusLabel } from "../mock";
import type {
  PlatformSection,
  Product,
  ProductMode,
  ProductStatus,
  Section,
  SellerType,
  ToastMessage,
  Workspace,
} from "../types";

export const money = (value: number) =>
  `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: value < 10 && value % 1 !== 0 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const compactMoney = (value: number) =>
  value >= 10000 ? `¥${(value / 10000).toFixed(1)}万` : money(value);
export const modeLabel: Record<ProductMode, string> = {
  clearance: "企业清仓",
  wholesale: "批发市场",
};

const iconPaths: Record<string, ReactNode> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  shop: (
    <>
      <path d="M4 10h16v10H4z" />
      <path d="M3 10 5 4h14l2 6M8 10v10M16 10v10" />
    </>
  ),
  box: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4.5V3h6v1.5M8 10h8M8 14h5" />
    </>
  ),
  truck: (
    <>
      <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
  chart: (
    <>
      <path d="M4 19V5M4 19h17" />
      <path d="m7 15 3-4 3 2 5-7" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 20 6v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6Z" />
      <path d="m8.5 12 2.3 2.3 4.8-5" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c.4-3.2 2.4-5 6-5s5.6 1.8 6 5" />
      <path d="M16 5.5a3 3 0 0 1 0 5.7M17 15c2.5.3 3.8 2 4 4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 5 5" />
    </>
  ),
  bell: (
    <>
      <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </>
  ),
  chevron: <path d="m9 18 6-6-6-6" />,
  down: <path d="m6 9 6 6 6-6" />,
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 3v4M17 3v4M3 10h18" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4h2l2 11h10l3-8H6" />
      <circle cx="9" cy="19" r="1.5" />
      <circle cx="17" cy="19" r="1.5" />
    </>
  ),
  heart: (
    <path d="M20.8 8.6c0 5.4-8.8 10-8.8 10s-8.8-4.6-8.8-10A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8.8 2.6Z" />
  ),
  home: (
    <>
      <path d="m3 10 9-7 9 7v10H3z" />
      <path d="M9 20v-6h6v6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4 21c.4-4 3-6 8-6s7.6 2 8 6" />
    </>
  ),
  back: <path d="m15 18-6-6 6-6" />,
  download: (
    <>
      <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  edit: (
    <>
      <path d="m4 16-.8 4.8L8 20l11-11-4-4Z" />
      <path d="m13 6 4 4" />
    </>
  ),
  logout: (
    <>
      <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
    </>
  ),
  question: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.8 9a2.4 2.4 0 0 1 4.7.8c0 1.6-2.5 2-2.5 3.5M12 16.5h.01" />
    </>
  ),
  list: (
    <>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" strokeWidth="2.6" />
    </>
  ),
  inquiry: (
    <>
      <path d="M4 5h16v11H8l-4 4Z" />
      <path d="M8 9h8M8 12h5" />
    </>
  ),
  package: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9M8 5.2l8 4.5" />
    </>
  ),
  warehouse: (
    <>
      <path d="m3 9 9-5 9 5v12H3Z" />
      <path d="M7 21v-8h10v8M7 17h10" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3 2.8 20h18.4Z" />
      <path d="M12 9v5M12 17.5h.01" />
    </>
  ),
  coins: (
    <>
      <ellipse cx="9" cy="6" rx="6" ry="3" />
      <path d="M3 6v4c0 1.7 2.7 3 6 3s6-1.3 6-3V6M3 10v4c0 1.7 2.7 3 6 3" />
      <path d="M13 12c.8 1.2 2.7 2 4.5 2 2.5 0 4.5-1.1 4.5-2.5v-4C22 6.1 20 5 17.5 5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 7v5h-5M4 17v-5h5" />
      <path d="M6.1 8A7 7 0 0 1 19 11M5 13a7 7 0 0 0 12.9 3" />
    </>
  ),
  print: (
    <>
      <path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
      <path d="M7 14h10v7H7Z" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  strokeWidth = 1.8,
}: {
  name: string;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name] || iconPaths.grid}
    </svg>
  );
}

export const sellerTypeLabel: Record<SellerType, string> = {
  SELF_OPERATED: "自营",
  FACTORY: "工厂",
  MERCHANT: "商家",
};

export const sellerTypeFullLabel: Record<SellerType, string> = {
  SELF_OPERATED: "平台自营",
  FACTORY: "源头工厂",
  MERCHANT: "认证商家",
};

export function SellerTypeBadge({
  sellerType,
}: {
  sellerType?: SellerType | string | null;
}) {
  if (
    sellerType !== "SELF_OPERATED" &&
    sellerType !== "FACTORY" &&
    sellerType !== "MERCHANT"
  ) {
    return null;
  }
  const cls =
    sellerType === "SELF_OPERATED"
      ? "seller-self"
      : sellerType === "FACTORY"
        ? "seller-factory"
        : "seller-merchant";
  return (
    <span
      className={`seller-badge ${cls}`}
      title={sellerTypeFullLabel[sellerType]}
    >
      {sellerTypeLabel[sellerType]}
    </span>
  );
}

export function StatusBadge({
  status,
  tone,
}: {
  status: string;
  tone?: "blue" | "green" | "orange" | "red" | "gray";
}) {
  const inferred =
    tone ||
    (status.includes("待") ||
    status.includes("介入") ||
    status.includes("处理中") ||
    status.includes("退款中") ||
    status === "PENDING_REVIEW" ||
    status === "REQUESTED" ||
    status === "PENDING"
      ? "orange"
      : status.includes("完成") ||
          status.includes("经营中") ||
          status.includes("一致") ||
          status.includes("已到账") ||
          status.includes("已退款") ||
          status.includes("已核验") ||
          status.includes("启用") ||
          status === "PUBLISHED" ||
          status === "ACTIVE" ||
          status === "SUCCEEDED" ||
          status === "VERIFIED"
        ? "green"
        : status.includes("售后") ||
            status.includes("驳回") ||
            status.includes("暂停") ||
            status.includes("差异") ||
            status.includes("异常") ||
            status.includes("停用") ||
            status === "REJECTED" ||
            status === "SUSPENDED"
          ? "red"
          : "gray");
  const text = productStatusLabel[status as ProductStatus] || status;
  return (
    <span className={`status status-${inferred}`}>
      <i />
      {text}
    </span>
  );
}

export function Avatar({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return <span className={`avatar ${className}`}>{text.slice(0, 1)}</span>;
}

export function Toasts({ messages }: { messages: ToastMessage[] }) {
  return (
    <div className="toast-stack">
      {messages.map((message) => (
        <div key={message.id} className={`toast toast-${message.tone}`}>
          <span className="toast-dot" />
          {message.text}
        </div>
      ))}
    </div>
  );
}

const platformMenu: {
  section: PlatformSection;
  label: string;
  icon: string;
  divider?: boolean;
}[] = [
  { section: "dashboard", label: "经营概览", icon: "grid" },
  { section: "merchants", label: "商家与店铺", icon: "shop", divider: true },
  { section: "clearance", label: "企业清仓审核", icon: "box" },
  { section: "wholesale", label: "批发商品审核", icon: "box" },
  { section: "products", label: "类目与商品", icon: "clipboard" },
  { section: "orders", label: "订单监管", icon: "truck" },
  { section: "aftersales", label: "售后与纠纷", icon: "shield" },
  { section: "finance", label: "财务与对账", icon: "coins" },
  { section: "permissions", label: "角色与权限", icon: "users", divider: true },
  { section: "settings", label: "系统设置", icon: "chart" },
];

const merchantMenu: {
  section: Section;
  label: string;
  icon: string;
  divider?: boolean;
}[] = [
  { section: "dashboard", label: "经营概览", icon: "grid" },
  { section: "clearance", label: "企业清仓", icon: "box" },
  { section: "wholesale", label: "批发商品", icon: "box" },
  { section: "inventory", label: "库存与价格", icon: "chart", divider: true },
  { section: "quotes", label: "询价与报价", icon: "clipboard" },
  { section: "orders", label: "交易订单", icon: "truck" },
  { section: "aftersales", label: "售后服务", icon: "shield" },
  { section: "permissions", label: "员工与权限", icon: "users", divider: true },
  { section: "settings", label: "店铺设置", icon: "shop" },
];

export function canSeeSection(
  workspace: "platform" | "merchant",
  section: PlatformSection,
  permissions?: string[],
) {
  if (!permissions) return true;
  if (section === "dashboard" || section === "settings") return true;
  const required: Partial<Record<PlatformSection, string[]>> =
    workspace === "platform"
      ? {
          merchants: ["platform.merchant.review"],
          clearance: ["platform.clearance.review", "platform.catalog.manage"],
          wholesale: ["platform.wholesale.review", "platform.catalog.manage"],
          products: [
            "platform.catalog.manage",
            "platform.clearance.review",
            "platform.wholesale.review",
          ],
          orders: ["platform.order.read", "platform.aftersales.decide"],
          aftersales: ["platform.aftersales.decide"],
          finance: ["platform.payment.verify", "platform.reconciliation.read"],
          permissions: ["platform.role.manage"],
        }
      : {
          products: [
            "merchant.wholesale.create",
            "merchant.wholesale.edit",
            "merchant.clearance.create",
            "merchant.clearance.edit",
            "merchant.inventory.read",
          ],
          clearance: [
            "merchant.clearance.create",
            "merchant.clearance.edit",
            "merchant.inventory.read",
          ],
          wholesale: [
            "merchant.wholesale.create",
            "merchant.wholesale.edit",
            "merchant.inventory.read",
          ],
          inventory: ["merchant.inventory.read", "merchant.inventory.adjust"],
          suppliers: [
            "merchant.staff.manage",
            "merchant.order.read",
            "merchant.order.ship",
            "merchant.wholesale.create",
            "merchant.wholesale.edit",
          ],
          quotes: ["merchant.quote.read", "merchant.quote.reply"],
          orders: [
            "merchant.order.read",
            "merchant.order.ship",
            "merchant.pickup.verify",
          ],
          aftersales: [
            "merchant.aftersales.read",
            "merchant.aftersales.review",
            "merchant.refund.request",
          ],
          permissions: ["merchant.staff.manage"],
        };
  return Boolean(
    required[section]?.some((permission) => permissions.includes(permission)),
  );
}

export function Shell({
  workspace,
  section,
  permissions,
  merchantName = "当前商家",
  userName,
  userRoleLabel,
  pendingOrderCount,
  availableWorkspaces = ["platform"],
  onWorkspaceChange,
  onSectionChange,
  onLogout,
  children,
}: {
  workspace: "platform" | "merchant";
  section: PlatformSection;
  permissions?: string[];
  merchantName?: string;
  userName?: string;
  userRoleLabel?: string;
  pendingOrderCount?: number;
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: PlatformSection) => void;
  onLogout?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menu = (workspace === "platform" ? platformMenu : merchantMenu).filter(
    (item) => canSeeSection(workspace, item.section, permissions),
  );
  const title = workspace === "platform" ? "平台管理" : "商家工作台";
  const displayUser =
    userName || (workspace === "platform" ? "平台账号" : merchantName);
  const displayRole =
    userRoleLabel || (workspace === "platform" ? "平台岗位" : "商家成员");
  return (
    <div className={`console-shell ${mobileOpen ? "sidebar-open" : ""}`}>
      <aside className="sidebar">
        <div className="brand-wrap">
          <div className="brand-mark">易</div>
          <div>
            <div className="brand-name">易富路</div>
            <div className="brand-caption">双板块交易平台</div>
          </div>
          <button
            className="sidebar-close"
            onClick={() => setMobileOpen(false)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="workspace-switch">
          <span className="workspace-icon">
            <Icon
              name={workspace === "platform" ? "shield" : "shop"}
              size={15}
            />
          </span>
          <select
            value={workspace}
            onChange={(e) => onWorkspaceChange(e.target.value as Workspace)}
            aria-label="切换工作台"
          >
            {availableWorkspaces.includes("platform") && (
              <option value="platform">平台管理端</option>
            )}
            {availableWorkspaces.includes("merchant") && (
              <option value="merchant">商家工作台</option>
            )}
            {availableWorkspaces.includes("supplier") && (
              <option value="supplier">代发供应商门户</option>
            )}
            {availableWorkspaces.includes("buyer") && (
              <option value="buyer">买家小程序预览</option>
            )}
          </select>
          <Icon name="down" size={14} />
        </div>
        <div className="sidebar-label">工作台</div>
        <nav className="side-nav">
          {menu.map((item) => (
            <div key={item.section}>
              {item.divider && <div className="menu-divider" />}
              <button
                className={`side-link ${section === item.section ? "active" : ""}`}
                onClick={() => {
                  onSectionChange(item.section);
                  setMobileOpen(false);
                }}
              >
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
                {item.section === "orders" &&
                  typeof pendingOrderCount === "number" &&
                  pendingOrderCount > 0 && (
                    <span className="menu-count">{pendingOrderCount}</span>
                  )}
              </button>
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon">
              <Icon name="question" size={16} />
            </div>
            <div>
              <b>需要帮助？</b>
              <span>按岗位权限展示可用功能</span>
            </div>
          </div>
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
                title="退出当前登录会话"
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
          <button className="mobile-menu" onClick={() => setMobileOpen(true)}>
            <Icon name="grid" size={20} />
          </button>
          <div className="breadcrumb">
            <span>{title}</span>
            <Icon name="chevron" size={14} />
            <strong>
              {menu.find((item) => item.section === section)?.label ||
                "经营概览"}
            </strong>
          </div>
          <div className="topbar-actions">
            <div
              className="global-search"
              title="跨模块全局检索将在后续步骤提供"
            >
              <Icon name="search" size={16} />
              <input
                disabled
                placeholder="全局搜索将在后续步骤提供"
                aria-label="全局搜索（后续步骤提供）"
              />
            </div>
            <button
              className="icon-button"
              disabled
              title="通知中心将在后续步骤提供"
              aria-label="通知（后续步骤提供）"
            >
              <Icon name="bell" size={18} />
            </button>
            <div className="top-avatar" aria-label="当前登录账号">
              <Avatar text={displayUser} />
              <span>{displayUser}</span>
            </div>
            {onLogout && (
              <button
                type="button"
                className="btn btn-secondary btn-logout"
                onClick={onLogout}
              >
                <Icon name="logout" size={15} />
                退出登录
              </button>
            )}
          </div>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}

export function PageTitle({
  eyebrow,
  title,
  desc,
  action,
  children,
}: {
  eyebrow?: string;
  title: string;
  desc?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      <div className="page-title-actions">
        {action}
        {children}
      </div>
    </div>
  );
}

export function StatCard({
  label,
  value,
  delta,
  icon,
  tone = "blue",
  disabled = false,
  title,
  onClick,
}: {
  label: string;
  value: string;
  delta?: string;
  icon: string;
  tone?: string;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`stat-card stat-${tone}`}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <div className="stat-head">
        <span>{label}</span>
        <span className="stat-icon">
          <Icon name={icon} size={18} />
        </span>
      </div>
      <strong>{value}</strong>
      {delta && (
        <div className="stat-foot">
          <span className={delta.startsWith("-") ? "negative" : "positive"}>
            {delta.startsWith("-") ? "↓" : "↑"} {delta.replace("-", "")}{" "}
          </span>
          <span>较昨日</span>
          <Icon name="arrow" size={14} />
        </div>
      )}
    </button>
  );
}

export function TrendChart({ color = "#2f6df6" }: { color?: string }) {
  return (
    <div className="trend-chart">
      <svg
        viewBox="0 0 700 190"
        preserveAspectRatio="none"
        role="img"
        aria-label="近七日趋势图"
      >
        <defs>
          <linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".18" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 158 C54 149 63 116 104 130 S174 117 218 126 S287 97 332 111 S394 100 440 90 S490 114 535 84 S600 86 700 40 L700 190 L0 190Z"
          fill="url(#chartFill)"
        />
        <path
          d="M0 158 C54 149 63 116 104 130 S174 117 218 126 S287 97 332 111 S394 100 440 90 S490 114 535 84 S600 86 700 40"
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <div className="chart-labels">
        <span>11/10</span>
        <span>11/11</span>
        <span>11/12</span>
        <span>11/13</span>
        <span>11/14</span>
        <span>11/15</span>
        <span>11/16</span>
      </div>
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
  className = "",
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({
  title = "暂无数据",
  desc = "换个筛选条件再试试",
}: {
  title?: string;
  desc?: string;
}) {
  return (
    <div className="empty-state">
      <div className="empty-illustration">
        <Icon name="box" size={30} />
      </div>
      <b>{title}</b>
      <span>{desc}</span>
    </div>
  );
}
