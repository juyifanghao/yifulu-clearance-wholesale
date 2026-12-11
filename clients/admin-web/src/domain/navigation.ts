import type { MarketScene, PlatformSection, Section, Workspace } from "../types";

export interface NavMenuItem<S extends PlatformSection> {
  readonly section: S;
  readonly label: string;
  readonly icon: string;
}

export interface NavMenuGroup<S extends PlatformSection> {
  readonly group: string;
  readonly items: readonly NavMenuItem<S>[];
}

export interface SupplierNavItem extends NavMenuItem<Section> {
  readonly badge?: boolean;
}

export interface SupplierNavGroup {
  readonly label?: string;
  readonly items: readonly SupplierNavItem[];
}

export interface PageBreadcrumbMeta {
  readonly parent: string;
  readonly title: string;
}

function freezeGroups<G extends { readonly items: readonly object[] }>(groups: G[]): readonly G[] {
  for (const group of groups) {
    group.items.forEach(item => Object.freeze(item));
    Object.freeze(group.items);
    Object.freeze(group);
  }
  return Object.freeze(groups);
}

export const PLATFORM_MENU_GROUPS = freezeGroups<NavMenuGroup<PlatformSection>>([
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
]);

export const SHELL_MERCHANT_MENU_GROUPS = freezeGroups<NavMenuGroup<Section>>([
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
]);

export const SUPPLIER_NAV_GROUPS = freezeGroups<SupplierNavGroup>([
  {
    label: "交易管理",
    items: [
      { section: "dashboard", label: "工作台", icon: "grid" },
      { section: "products", label: "商品与报价", icon: "list" },
      { section: "clearance", label: "清仓批次", icon: "box" },
      { section: "quotes", label: "客户询盘", icon: "inquiry", badge: true },
      { section: "orders", label: "订单发货", icon: "package", badge: true },
    ],
  },
  {
    label: "仓储物流",
    items: [
      { section: "inventory", label: "库存与预警", icon: "warehouse" },
      { section: "suppliers", label: "代发与对账", icon: "package" },
      { section: "aftersales", label: "售后服务", icon: "shield", badge: true },
    ],
  },
  {
    label: "店铺设置",
    items: [
      { section: "permissions", label: "成员与权限", icon: "users" },
      { section: "settings", label: "店铺与门店", icon: "settings" },
    ],
  },
]);

const breadcrumbEntries = {
  dashboard: { parent: "商家工作台", title: "工作台总览" },
  merchants: { parent: "商家工作台", title: "企业资料" },
  products: { parent: "商品管理", title: "商品与报价" },
  clearance: { parent: "商品管理", title: "清仓批次" },
  wholesale: { parent: "商品管理", title: "商品与报价" },
  quotes: { parent: "交易管理", title: "客户询盘" },
  orders: { parent: "交易管理", title: "订单发货" },
  inventory: { parent: "仓储物流", title: "库存与预警" },
  suppliers: { parent: "仓储物流", title: "代发与对账" },
  aftersales: { parent: "仓储物流", title: "售后服务" },
  permissions: { parent: "店铺设置", title: "成员与权限" },
  settings: { parent: "店铺设置", title: "店铺与自提网点" },
} satisfies Record<Section, PageBreadcrumbMeta>;

for (const entry of Object.values(breadcrumbEntries)) Object.freeze(entry);
export const SUPPLIER_PAGE_META: Readonly<Record<Section, PageBreadcrumbMeta>> =
  Object.freeze(Object.assign(Object.create(null), breadcrumbEntries));

export function getSupplierPageMeta(section: Section): PageBreadcrumbMeta {
  return SUPPLIER_PAGE_META[section] ?? SUPPLIER_PAGE_META.dashboard;
}

const sections = new Set<PlatformSection>([
  "dashboard",
  "merchants",
  "products",
  "clearance",
  "wholesale",
  "orders",
  "aftersales",
  "quotes",
  "inventory",
  "suppliers",
  "permissions",
  "settings",
  "finance",
]);

// Freezing a native Set still permits add/delete/clear. Expose only its read operations.
export const VALID_SECTIONS: ReadonlySet<PlatformSection> = Object.freeze({
  size: sections.size,
  has: (section: PlatformSection) => sections.has(section),
  entries: () => sections.entries(),
  keys: () => sections.keys(),
  values: () => sections.values(),
  [Symbol.iterator]: () => sections.values(),
  forEach(callback: (value: PlatformSection, key: PlatformSection, set: ReadonlySet<PlatformSection>) => void, thisArg?: unknown) {
    for (const section of sections) callback.call(thisArg, section, section, VALID_SECTIONS);
  },
});

export const workspaceFromHash = (rawHash: string): Workspace => {
  if (rawHash === "#merchant" || rawHash.startsWith("#merchant/")) {
    return "merchant";
  }
  if (rawHash === "#supplier" || rawHash.startsWith("#supplier/")) {
    return "supplier";
  }
  if (rawHash === "#platform" || rawHash.startsWith("#platform/")) {
    return "platform";
  }
  return "buyer";
};

export const sectionFromHash = (rawHash: string): PlatformSection | null => {
  for (const prefix of ["#platform/", "#merchant/"]) {
    if (rawHash.startsWith(prefix)) {
      const candidate = rawHash.slice(prefix.length).split(/[/?#]/)[0];
      if (VALID_SECTIONS.has(candidate as PlatformSection)) {
        return candidate as PlatformSection;
      }
    }
  }
  return null;
};

export function resolveSyncedHash(targetWorkspace: Workspace, currentHash: string): string | null {
  const baseHash = targetWorkspace === "buyer" ? "#market" : `#${targetWorkspace}`;
  return currentHash === baseHash || currentHash.startsWith(`${baseHash}/`) ? null : baseHash;
}

/** 根据后端 /api/health 返回的 enabledScenes 判断清仓场景是否开启（未配置或为空时默认开启）。 */
export function isClearanceSceneEnabled(
  enabledScenes?: readonly MarketScene[] | null,
): boolean {
  if (!Array.isArray(enabledScenes) || enabledScenes.length === 0) {
    return true;
  }
  return enabledScenes.includes("CLEARANCE");
}

/** 根据后端 /api/health 返回的 enabledScenes 判断批发场景是否开启（未配置或为空时默认开启）。 */
export function isWholesaleSceneEnabled(
  enabledScenes?: readonly MarketScene[] | null,
): boolean {
  if (!Array.isArray(enabledScenes) || enabledScenes.length === 0) {
    return true;
  }
  return enabledScenes.includes("WHOLESALE");
}

/** 按系统启用场景判断管理后台导航模块是否应显示（#489）。 */
export function isSectionEnabledByScenes(
  surface: "platform" | "merchant",
  section: PlatformSection,
  enabledScenes?: readonly MarketScene[] | null,
): boolean {
  const clearanceEnabled = isClearanceSceneEnabled(enabledScenes);
  const wholesaleEnabled = isWholesaleSceneEnabled(enabledScenes);
  if (section === "clearance" || section === "quotes") {
    return clearanceEnabled;
  }
  if (section === "wholesale") {
    return wholesaleEnabled;
  }
  if (surface === "merchant" && section === "products") {
    return wholesaleEnabled;
  }
  return true;
}
