import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { productStatusLabel } from "../constants/domainLabels";
import type {
  Merchant,
  Order,
  PlatformPendingCounts,
  PlatformSection,
  Product,
  ProductStatus,
  Section,
  SellerType,
  ToastMessage,
  Workspace,
} from "../types";
import { formatCategories, formatCategory, money, shortCode, shortId } from "../utils/format";
import type { QueryErrorInfo } from "../utils/useRequestEpoch";
import { hasOpenOverlay } from "./overlayStack";
import { Icon } from "./primitives";

export * from "../utils/format";
export { CopyId, Icon, PERMISSION_LABELS } from "./primitives";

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
    status.includes("执行中") ||
    status.includes("退款中") ||
    status === "PENDING_REVIEW" ||
    status === "REQUESTED" ||
    status === "EXECUTING" ||
    status === "PENDING"
      ? "orange"
      : status.includes("完成") ||
          status.includes("经营中") ||
          status.includes("营业中") ||
          status.includes("在售") ||
          status.includes("一致") ||
          status.includes("已到账") ||
          status.includes("已退款") ||
          status.includes("已核验") ||
          status.includes("已开票") ||
          status.includes("已同步") ||
          status.includes("正常合作") ||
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
            status.includes("失败") ||
            status.includes("耗尽") ||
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

const platformMenuGroups: Array<{
  group: string;
  items: Array<{
    section: PlatformSection;
    label: string;
    icon: string;
  }>;
}> = [
  {
    group: "",
    items: [{ section: "dashboard", label: "经营概览", icon: "grid" }],
  },
  {
    group: "商家与商品",
    items: [
      { section: "merchants", label: "商家管理", icon: "shop" },
      { section: "clearance", label: "企业清仓审核", icon: "box" },
      { section: "wholesale", label: "批发商品审核", icon: "box" },
      { section: "products", label: "类目与商品", icon: "clipboard" },
    ],
  },
  {
    group: "交易与财务",
    items: [
      { section: "orders", label: "订单监管", icon: "truck" },
      { section: "aftersales", label: "售后与纠纷", icon: "shield" },
      { section: "finance", label: "财务与对账", icon: "coins" },
    ],
  },
  {
    group: "系统管理",
    items: [
      { section: "permissions", label: "角色与权限", icon: "users" },
      { section: "settings", label: "系统设置", icon: "settings" },
    ],
  },
];

const merchantMenuGroups: Array<{
  group: string;
  items: Array<{
    section: Section;
    label: string;
    icon: string;
  }>;
}> = [
  {
    group: "",
    items: [
      { section: "dashboard", label: "经营概览", icon: "grid" },
      { section: "clearance", label: "企业清仓", icon: "box" },
      { section: "wholesale", label: "批发商品", icon: "box" },
    ],
  },
  {
    group: "交易与订单",
    items: [
      { section: "inventory", label: "库存与价格", icon: "chart" },
      { section: "quotes", label: "询价与报价", icon: "clipboard" },
      { section: "orders", label: "交易订单", icon: "truck" },
      { section: "aftersales", label: "售后服务", icon: "shield" },
    ],
  },
  {
    group: "店铺管理",
    items: [
      { section: "permissions", label: "员工与权限", icon: "users" },
      { section: "settings", label: "店铺设置", icon: "shop" },
    ],
  },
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

interface SearchHit {
  key: string;
  kind: "商品" | "订单" | "商家";
  title: string;
  sub: string;
  target: PlatformSection;
  filterKeyword: string;
}

const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
};

const WORKSPACE_NAME_LABEL: Record<Workspace, string> = {
  platform: "平台管理端",
  merchant: "商家工作台",
  supplier: "代发供应商门户",
  buyer: "采购商城",
};

export function QuickSearchBar({
  workspace,
  permissions,
  products = [],
  orders = [],
  merchants = [],
  onNavigate,
  onSelectSearch,
  className = "",
}: {
  workspace: "platform" | "merchant";
  permissions?: string[];
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  onNavigate: (section: PlatformSection) => void;
  onSelectSearch?: (section: PlatformSection, keyword: string) => void;
  className?: string;
}) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "/" && hasOpenOverlay()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (hasOpenOverlay()) return;
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setFocused(true);
        return;
      }
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        inputRef.current?.focus();
        setFocused(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (
        wrapRef.current &&
        event.target instanceof Node &&
        !wrapRef.current.contains(event.target)
      ) {
        setFocused(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  const hits = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    if (!keyword) return [] as SearchHit[];
    const result: SearchHit[] = [];

    if (canSeeSection(workspace, "products", permissions)) {
      for (const p of products) {
        const hay = `${p.title} ${p.skuCode ?? ""} ${formatCategory(p.category)} ${p.merchantName}`.toLowerCase();
        if (hay.includes(keyword)) {
          const target: PlatformSection =
            workspace === "merchant"
              ? p.mode === "clearance"
                ? "clearance"
                : "products"
              : "products";
          result.push({
            key: `p-${p.id}`,
            kind: "商品",
            title: p.title,
            sub: `${p.merchantName} · ${formatCategory(p.category)} · ${money(p.price)}`,
            target,
            filterKeyword: p.title,
          });
          if (result.length >= 4) break;
        }
      }
    }

    if (canSeeSection(workspace, "orders", permissions)) {
      for (const o of orders) {
        const hay = `${o.id} ${shortCode(o.id)} ${o.buyer} ${o.item} ${o.merchant}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `o-${o.id}`,
            kind: "订单",
            title: `${shortId(o.id)} · ${o.item}`,
            sub: `${o.buyer} · ${money(o.amount)} · ${o.status}`,
            target: "orders",
            filterKeyword: o.id,
          });
          if (result.length >= 7) break;
        }
      }
    }

    if (workspace === "platform" && canSeeSection("platform", "merchants", permissions)) {
      for (const m of merchants) {
        const hay = `${m.name} ${m.id} ${formatCategories(m.category)} ${m.servicePhone ?? ""}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `m-${m.id}`,
            kind: "商家",
            title: m.name,
            sub: `${formatCategories(m.category)} · ${m.products} 款商品`,
            target: "merchants",
            filterKeyword: m.name,
          });
          if (result.length >= 9) break;
        }
      }
    }

    return result.slice(0, 8);
  }, [q, workspace, permissions, products, orders, merchants]);

  useEffect(() => {
    setActiveIndex(0);
  }, [q]);

  const selectHit = (hit: SearchHit) => {
    onSelectSearch?.(hit.target, hit.filterKeyword);
    onNavigate(hit.target);
    setQ("");
    setFocused(false);
    inputRef.current?.blur();
  };

  return (
    <div className={`quick-search-wrap ${className}`.trim()} ref={wrapRef}>
      <div className={`global-search ${focused ? "is-focused" : ""}`}>
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          value={q}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setFocused(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && hits.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % hits.length);
            } else if (e.key === "ArrowUp" && hits.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev - 1 + hits.length) % hits.length);
            } else if (e.key === "Enter" && hits[activeIndex]) {
              e.preventDefault();
              selectHit(hits[activeIndex]);
            } else if (e.key === "Escape") {
              setQ("");
              setFocused(false);
              inputRef.current?.blur();
            }
          }}
          placeholder={
            workspace === "platform"
              ? "搜索商品、订单或商家…"
              : "搜索商品、订单或收货人…"
          }
          aria-label="全局快捷搜索"
        />
        {!q && !focused && <kbd className="search-kbd">Ctrl K</kbd>}
        {q && (
          <button
            type="button"
            className="quick-search-clear"
            onClick={() => {
              setQ("");
              inputRef.current?.focus();
            }}
            aria-label="清空搜索"
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>
      {focused && q.trim().length > 0 && (
        <div className="quick-search-dropdown" role="listbox">
          {hits.length > 0 ? (
            <>
              {hits.map((hit, idx) => (
                <button
                  type="button"
                  key={hit.key}
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`quick-search-item ${idx === activeIndex ? "is-highlighted" : ""}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit)}
                >
                  <span className="quick-search-tag">{hit.kind}</span>
                  <span className="quick-search-main">
                    <b>{hit.title}</b>
                    <small>{hit.sub}</small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              <div className="quick-search-foot">
                <span>↑↓ 选择 · Enter 直达筛选 · Esc 关闭</span>
              </div>
            </>
          ) : (
            <div className="quick-search-empty">未找到匹配项，试试其他关键词</div>
          )}
        </div>
      )}
    </div>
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
  pendingCounts,
  products,
  orders,
  merchants,
  availableWorkspaces = ["platform"],
  onWorkspaceChange,
  onSectionChange,
  onQuickSearchSelect,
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
  pendingCounts?: PlatformPendingCounts;
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: PlatformSection) => void;
  onQuickSearchSelect?: (section: PlatformSection, keyword: string) => void;
  onLogout?: () => void;
  children: ReactNode;
}) {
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
    workspace === "platform" ? platformMenuGroups : merchantMenuGroups;
  const visibleGroups = rawGroups
    .map((group) => ({
      group: group.group,
      items: group.items.filter((item) =>
        canSeeSection(workspace, item.section, permissions),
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
              permissions={permissions}
              products={products}
              orders={orders}
              merchants={merchants}
              onNavigate={onSectionChange}
              onSelectSearch={onQuickSearchSelect}
            />
            <a href="#market" className="storefront-jump-link">
              <Icon name="cart" size={15} />
              <span>逛采购商城</span>
            </a>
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

export function PageTitle({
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
          <span>{delta}</span>
          <Icon name="arrow" size={14} />
        </div>
      )}
    </button>
  );
}

export function TrendChart({ color = "#2563eb" }: { color?: string }) {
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
        <Icon name="box" size={28} strokeWidth={1.5} />
      </div>
      <b>{title}</b>
      <span>{desc}</span>
    </div>
  );
}

export function QueryErrorBanner({
  error,
  onRetry,
  compact = false,
  title,
}: {
  error: QueryErrorInfo | string | null | undefined;
  onRetry?: () => void;
  compact?: boolean;
  title?: string;
}) {
  if (!error) return null;
  if (typeof error === "string" && !error.trim()) return null;

  const kind = typeof error === "string" ? "network" : error.kind;
  const rawMessage =
    typeof error === "string"
      ? error.trim()
      : error.message.trim() || "网络连接异常，请稍后重试";

  const iconName =
    kind === "unauthorized"
      ? "user"
      : kind === "forbidden"
        ? "shield"
        : "alert";

  const bannerMessage =
    kind === "unauthorized"
      ? "登录会话已失效，请重新登录后继续操作"
      : kind === "forbidden"
        ? "当前账号暂无该模块访问权限，或所属主体已停用"
        : `${title ?? "数据加载失败"}：${rawMessage}`;

  return (
    <div
      className={`query-error-banner is-${kind} ${compact ? "is-compact" : ""}`.trim()}
      role="alert"
    >
      <span className="query-error-banner-icon">
        <Icon name={iconName} size={compact ? 15 : 17} />
      </span>
      <div className="query-error-banner-body">
        <span>{bannerMessage}</span>
      </div>
      {kind === "network" && onRetry && (
        <button
          type="button"
          className="btn btn-secondary btn-xs query-error-retry-btn"
          onClick={onRetry}
        >
          <Icon name="refresh" size={13} />
          <span>重新加载</span>
        </button>
      )}
    </div>
  );
}
