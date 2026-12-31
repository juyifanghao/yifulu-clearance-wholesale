import { useMemo, useState, type ReactNode } from "react";
import { BRAND_LOGO_SRC } from "../../constants/brandAssets";
import { BRAND } from "../../generated/brand";
import {
  DownOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
} from "@ant-design/icons";
import {
  Badge,
  Breadcrumb,
  Button,
  Drawer,
  Dropdown,
  Layout,
  Menu,
  Tag,
  type MenuProps,
} from "antd";
import {
  ANONYMOUS_ACCESS,
  canSeeSection,
  type AccessContext,
} from "../../domain/accessControl";
import {
  PLATFORM_MENU_GROUPS,
  SUPPLIER_NAV_GROUPS,
  getSupplierPageMeta,
  isSectionEnabledByScenes,
} from "../../domain/navigation";
import { resolvePlatformFinanceQueueCount } from "../../domain/platformFinanceTodo";
import type {
  DashboardSummary,
  MarketScene,
  Merchant,
  Order,
  PlatformPendingCounts,
  PlatformSection,
  Product,
  Workspace,
} from "../../types";
import { Icon } from "../primitives";
import { ConsoleThemeProvider } from "../theme/ConsoleThemeProvider";
import {
  QuickSearchBar,
  type QuickSearchRemoteProduct,
} from "../ui/QuickSearchBar";
import { Avatar } from "../ui/StatusBadges";

const { Sider, Header, Content } = Layout;

const WORKSPACE_NAME_LABEL: Readonly<Record<Workspace, string>> = {
  platform: "平台管理端",
  merchant: "商家工作台",
  supplier: "代发供应商门户",
  buyer: "采购商城",
};

const WORKSPACE_ICON_NAME: Readonly<Record<Workspace, string>> = {
  platform: "shield",
  merchant: "shop",
  supplier: "package",
  buyer: "cart",
};

export interface ConsoleNavGroup {
  readonly label: string;
  readonly items: ReadonlyArray<{
    readonly section: PlatformSection;
    readonly label: string;
    readonly icon: string;
  }>;
}

/**
 * 仅消费轻量级 `dashboardSummary` 聚合计数字段计算侧边栏待办角标，
 * 彻底告别首屏串行拉取 10 页 1,000 单在前端本地遍历统计角标。
 */
export function resolveConsoleSectionBadges(
  surface: "platform" | "merchant",
  dashboardSummary?: DashboardSummary | null,
  pendingCounts?: PlatformPendingCounts,
): Partial<Record<PlatformSection, number>> {
  if (surface === "platform") {
    return {
      merchants:
        pendingCounts?.merchants ??
        Number(dashboardSummary?.pendingMerchantReviews ?? 0),
      clearance:
        pendingCounts?.clearance ??
        Number(dashboardSummary?.pendingClearanceReviews ?? 0),
      wholesale:
        pendingCounts?.wholesale ??
        Number(dashboardSummary?.pendingWholesaleReviews ?? 0),
      orders:
        pendingCounts?.orders ??
        Number(dashboardSummary?.pendingShipments ?? 0),
      aftersales:
        pendingCounts?.aftersales ??
        Number(dashboardSummary?.disputedAfterSales ?? 0),
      finance:
        pendingCounts?.finance ??
        (resolvePlatformFinanceQueueCount(dashboardSummary ?? null) ?? 0),
    };
  }
  return {
    orders:
      pendingCounts?.orders ??
      Number(dashboardSummary?.pendingShipments ?? 0) +
        Number(dashboardSummary?.ordersByState?.AWAITING_FREIGHT_QUOTE ?? 0),
    quotes: Number(dashboardSummary?.pendingQuotes ?? 0),
    aftersales:
      pendingCounts?.aftersales ??
      Number(dashboardSummary?.pendingAfterSales ?? 0),
  };
}

function buildConsoleMenuItems(
  visibleGroups: readonly ConsoleNavGroup[],
  badgeMap: Partial<Record<PlatformSection, number>>,
  isCollapsed: boolean,
): MenuProps["items"] {
  const result: NonNullable<MenuProps["items"]> = [];
  visibleGroups.forEach((group, idx) => {
    const children: NonNullable<MenuProps["items"]> = group.items.map(
      (item) => {
        const count = badgeMap[item.section] ?? 0;
        return {
          key: item.section,
          icon: (
            <span className="relative inline-flex items-center justify-center">
              <Icon name={item.icon} size={16} />
              {isCollapsed && count > 0 && (
                <span
                  data-testid={`collapsed-badge-${item.section}`}
                  aria-label={`待处理 ${count} 项`}
                  className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-status-danger ring-2 ring-surface"
                />
              )}
            </span>
          ),
          title:
            isCollapsed && count > 0
              ? `${item.label}（待处理 ${count} 项）`
              : undefined,
          label: isCollapsed ? (
            item.label
          ) : (
            <span className="flex items-center justify-between gap-2 pr-1">
              <span className="truncate">{item.label}</span>
              {count > 0 && (
                <Badge
                  count={count}
                  size="small"
                  overflowCount={999}
                  title={`待处理 ${count} 项`}
                />
              )}
            </span>
          ),
        };
      },
    );

    if (!group.label || isCollapsed) {
      result.push(...children);
      return;
    }
    result.push({
      type: "group" as const,
      key: `group-${idx}-${group.label}`,
      label: (
        <span className="text-caption font-semibold tracking-wider text-ink-muted">
          {group.label}
        </span>
      ),
      children,
    });
  });
  return result;
}

export interface ConsoleLayoutProps {
  surface: "platform" | "merchant";
  section: PlatformSection;
  access?: AccessContext;
  enabledScenes?: readonly MarketScene[];
  merchantName?: string;
  userName?: string;
  userRoleLabel?: string;
  dashboardSummary?: DashboardSummary | null;
  pendingCounts?: PlatformPendingCounts;
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  quickSearchHasMore?: boolean;
  categoryLabels?: ReadonlyMap<string, string>;
  onQuickSearchRemoteProducts?: (
    keyword: string,
    options: { scene?: MarketScene; signal: AbortSignal },
  ) => Promise<QuickSearchRemoteProduct[]>;
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: PlatformSection) => void;
  onQuickSearchSelect?: (section: PlatformSection, keyword: string) => void;
  onQuickSearchFocus?: () => void;
  onLogout?: () => void;
  storefrontLink?: ReactNode;
  siderExtra?: ReactNode;
  headerExtra?: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}

/**
 * 统一后台布局壳层（Ant Design v6 Layout + Menu + Badge + Dropdown + Tailwind v4）：
 * - `surface="platform"` 自动应用飞书蓝（#2563eb）主题资产与平台治理菜单；
 * - `surface="merchant"` 自动应用千牛橙（#ff5000）主题资产与商家工作台菜单（供 Wave F4 直接合入）。
 */
export function ConsoleLayout({
  surface,
  section,
  access = ANONYMOUS_ACCESS,
  enabledScenes,
  merchantName = "当前商家",
  userName,
  userRoleLabel,
  dashboardSummary,
  pendingCounts,
  products = [],
  orders = [],
  merchants = [],
  quickSearchHasMore = false,
  categoryLabels,
  onQuickSearchRemoteProducts,
  availableWorkspaces,
  onWorkspaceChange,
  onSectionChange,
  onQuickSearchSelect,
  onQuickSearchFocus,
  onLogout,
  storefrontLink,
  siderExtra,
  headerExtra,
  banner,
  children,
}: ConsoleLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const effectiveWorkspaces = useMemo<readonly Workspace[]>(
    () =>
      availableWorkspaces && availableWorkspaces.length > 0
        ? availableWorkspaces
        : [surface],
    [availableWorkspaces, surface],
  );

  const visibleGroups = useMemo<ConsoleNavGroup[]>(() => {
    const rawGroups: ConsoleNavGroup[] =
      surface === "platform"
        ? PLATFORM_MENU_GROUPS.map((g) => ({
            label: g.group,
            items: g.items,
          }))
        : SUPPLIER_NAV_GROUPS.map((g) => ({
            label: g.label ?? "",
            items: g.items,
          }));

    return rawGroups
      .map((group) => ({
        label: group.label,
        items: group.items.filter(
          (item) =>
            canSeeSection(surface, item.section, access) &&
            isSectionEnabledByScenes(surface, item.section, enabledScenes),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [surface, access, enabledScenes]);

  const flatItems = useMemo(
    () => visibleGroups.flatMap((group) => group.items),
    [visibleGroups],
  );

  const badgeMap = useMemo(
    () => resolveConsoleSectionBadges(surface, dashboardSummary, pendingCounts),
    [surface, dashboardSummary, pendingCounts],
  );

  const desktopMenuItems = useMemo(
    () => buildConsoleMenuItems(visibleGroups, badgeMap, collapsed),
    [visibleGroups, badgeMap, collapsed],
  );
  const mobileMenuItems = useMemo(
    () => buildConsoleMenuItems(visibleGroups, badgeMap, false),
    [visibleGroups, badgeMap],
  );

  const isPlatform = surface === "platform";
  const displayUser =
    userName || (isPlatform ? "平台账号" : merchantName || "商家账号");
  const displayRole =
    userRoleLabel || (isPlatform ? "平台岗位" : "商家成员");
  const roleChips = useMemo(
    () =>
      displayRole
        .split(" / ")
        .map((item) => item.trim())
        .filter(Boolean),
    [displayRole],
  );

  const breadcrumbMeta = useMemo(() => {
    if (isPlatform) {
      return {
        parent: "平台管理",
        title:
          flatItems.find((item) => item.section === section)?.label ??
          "经营概览",
      };
    }
    const meta = getSupplierPageMeta(
      section === "finance" ? "dashboard" : section,
    );
    return { parent: meta.parent, title: meta.title };
  }, [isPlatform, flatItems, section]);

  const accountMenuItems = useMemo<MenuProps["items"]>(() => {
    const items: NonNullable<MenuProps["items"]> = [
      {
        key: "account-profile",
        disabled: true,
        label: (
          <div className="cursor-default py-1">
            <div className="text-console font-semibold text-ink-primary">
              {displayUser}
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {roleChips.map((chip) => (
                <Tag
                  key={chip}
                  color={isPlatform ? "blue" : "orange"}
                  className="m-0 text-caption"
                >
                  {chip}
                </Tag>
              ))}
            </div>
          </div>
        ),
      },
      { type: "divider" },
    ];

    if (effectiveWorkspaces.length > 1) {
      items.push({
        type: "group",
        key: "workspace-switch-group",
        label: "切换工作台",
        children: effectiveWorkspaces.map((ws) => ({
          key: `ws:${ws}`,
          icon: <Icon name={WORKSPACE_ICON_NAME[ws]} size={15} />,
          label: (
            <span className="flex items-center justify-between gap-4">
              <span>{WORKSPACE_NAME_LABEL[ws]}</span>
              {ws === surface && (
                <Tag
                  color={isPlatform ? "blue" : "orange"}
                  className="m-0 text-2xs"
                >
                  当前
                </Tag>
              )}
            </span>
          ),
          onClick: () => onWorkspaceChange(ws),
        })),
      });
      items.push({ type: "divider" });
    }

    items.push({
      key: "goto-settings",
      icon: <SettingOutlined />,
      label: isPlatform ? "系统运行与审计日志" : "店铺设置",
      onClick: () => onSectionChange("settings"),
    });

    if (onLogout) {
      items.push({
        key: "account-logout",
        danger: true,
        icon: <LogoutOutlined />,
        label: "退出当前账号",
        onClick: () => onLogout(),
      });
    }

    return items;
  }, [
    displayUser,
    roleChips,
    isPlatform,
    effectiveWorkspaces,
    surface,
    onWorkspaceChange,
    onSectionChange,
    onLogout,
  ]);

  const renderBrandHeader = (compact: boolean) => (
    <div
      className={[
        "flex h-14 shrink-0 items-center border-b border-line px-4",
        compact ? "justify-center" : "gap-2.5",
      ].join(" ")}
    >
      <div className="flex h-8 w-8 shrink-0 overflow-hidden rounded-lg shadow-xs">
        <img
          src={BRAND_LOGO_SRC}
          alt=""
          width={32}
          height={32}
          decoding="async"
          className="h-full w-full object-cover"
        />
      </div>
      {!compact && (
        <div className="min-w-0 flex-1">
          <div className="truncate text-console font-bold text-ink-primary">
            {BRAND.brandName}
          </div>
          <div className="truncate text-caption text-ink-muted">
            {isPlatform ? "清仓与批发运营中心" : "商家经营工作台"}
          </div>
        </div>
      )}
    </div>
  );

  const renderUserFooter = (compact: boolean) => (
    <div className="shrink-0 border-t border-line p-3">
      <div
        className={[
          "flex items-center",
          compact ? "justify-center" : "justify-between gap-2",
        ].join(" ")}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Avatar text={displayUser} />
          {!compact && (
            <div className="min-w-0">
              <div className="truncate text-dense font-semibold text-ink-primary">
                {displayUser}
              </div>
              <div className="truncate text-caption text-ink-muted">
                {displayRole}
              </div>
            </div>
          )}
        </div>
        {!compact && onLogout && (
          <Button
            type="text"
            size="small"
            icon={<LogoutOutlined />}
            onClick={onLogout}
            title="退出登录"
            aria-label="退出登录"
          />
        )}
      </div>
    </div>
  );

  return (
    <ConsoleThemeProvider surface={surface} appComponent={false}>
      <Layout
        data-surface={surface}
        className="min-h-screen bg-canvas"
        hasSider
      >
        <Sider
          width={232}
          collapsedWidth={64}
          collapsed={collapsed}
          theme="light"
          className="hidden border-r border-line bg-surface lg:block"
        >
          <div className="sticky top-0 flex h-screen flex-col overflow-hidden">
            {renderBrandHeader(collapsed)}
            {!collapsed && siderExtra && (
              <div className="shrink-0 border-b border-line px-3 py-2.5">
                {siderExtra}
              </div>
            )}
            <nav
              aria-label={isPlatform ? "平台主导航" : "商家工作台导航"}
              className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2"
            >
              <Menu
                mode="inline"
                selectedKeys={[section]}
                items={desktopMenuItems}
                onClick={({ key }) => onSectionChange(key as PlatformSection)}
                style={{ borderInlineEnd: "none" }}
              />
            </nav>
            {renderUserFooter(collapsed)}
          </div>
        </Sider>

        <Drawer
          open={mobileOpen}
          placement="left"
          size={248}
          closable={false}
          destroyOnHidden
          onClose={() => setMobileOpen(false)}
          styles={{ body: { padding: 0, overflow: "hidden" } }}
        >
          <div className="flex h-full flex-col overflow-hidden bg-surface">
            {renderBrandHeader(false)}
            {siderExtra && (
              <div className="shrink-0 border-b border-line px-3 py-2.5">
                {siderExtra}
              </div>
            )}
            <nav
              aria-label="移动端主导航"
              className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2"
            >
              <Menu
                mode="inline"
                selectedKeys={[section]}
                items={mobileMenuItems}
                onClick={({ key }) => {
                  onSectionChange(key as PlatformSection);
                  setMobileOpen(false);
                }}
                style={{ borderInlineEnd: "none" }}
              />
            </nav>
            {renderUserFooter(false)}
          </div>
        </Drawer>

        <Layout className="min-w-0 flex-1 bg-canvas">
          <Header
            style={{
              background: "#ffffff",
              paddingInline: 16,
              height: 56,
              lineHeight: "normal",
            }}
            className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line shadow-2xs"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              <span className="inline-flex shrink-0 lg:hidden">
                <Button
                  type="text"
                  icon={<MenuOutlined />}
                  onClick={() => setMobileOpen(true)}
                  aria-label="展开菜单"
                />
              </span>
              <span className="hidden shrink-0 lg:inline-flex">
                <Button
                  type="text"
                  className="text-ink-muted"
                  icon={
                    collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />
                  }
                  onClick={() => setCollapsed((prev) => !prev)}
                  aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
                />
              </span>
              <Breadcrumb
                className="min-w-0 overflow-hidden [&>ol]:flex-nowrap [&>ol]:items-center [&>ol>li:last-child]:min-w-0 [&>ol>li:last-child]:truncate"
                items={[
                  {
                    title: (
                      <span className="whitespace-nowrap text-dense text-ink-muted">
                        {breadcrumbMeta.parent}
                      </span>
                    ),
                  },
                  {
                    title: (
                      <strong className="block truncate whitespace-nowrap text-console font-semibold text-ink-primary">
                        {breadcrumbMeta.title}
                      </strong>
                    ),
                  },
                ]}
              />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div
                className="hidden shrink-0 sm:block"
                onFocusCapture={onQuickSearchFocus}
              >
                <QuickSearchBar
                  workspace={surface}
                  access={access}
                  enabledScenes={enabledScenes}
                  hasMore={quickSearchHasMore}
                  categoryLabels={categoryLabels}
                  onSearchRemoteProducts={onQuickSearchRemoteProducts}
                  products={products}
                  orders={orders}
                  merchants={merchants}
                  onNavigate={onSectionChange}
                  onSelectSearch={onQuickSearchSelect}
                  className="[&_.global-search]:w-44 lg:[&_.global-search]:w-52 xl:[&_.global-search]:w-72"
                />
              </div>

              {headerExtra}

              {storefrontLink ?? (
                <a
                  href="#market"
                  title="逛采购商城"
                  aria-label="逛采购商城"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-canvas-subtle px-2.5 py-1.5 text-dense font-medium text-ink-secondary no-underline transition hover:border-line-strong hover:text-ink-primary xl:px-3"
                >
                  <ShoppingCartOutlined />
                  <span className="hidden xl:inline">逛采购商城</span>
                </a>
              )}

              <Dropdown
                trigger={["click"]}
                placement="bottomRight"
                menu={{ items: accountMenuItems }}
              >
                <button
                  type="button"
                  aria-label="账号与工作台菜单"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1 text-left transition hover:border-line-strong hover:bg-canvas-subtle"
                >
                  <Avatar text={displayUser} />
                  <span className="hidden min-w-0 sm:block">
                    <span className="block max-w-28 truncate text-dense font-semibold text-ink-primary">
                      {displayUser}
                    </span>
                    <span className="block max-w-28 truncate text-2xs text-ink-muted">
                      {roleChips[0] ?? displayRole}
                    </span>
                  </span>
                  <DownOutlined className="text-2xs text-ink-muted" />
                </button>
              </Dropdown>
            </div>
          </Header>

          <Content className="min-w-0 flex-1 p-4 lg:p-6">
            {banner && <div className="mb-4">{banner}</div>}
            {children}
          </Content>
        </Layout>
      </Layout>
    </ConsoleThemeProvider>
  );
}
