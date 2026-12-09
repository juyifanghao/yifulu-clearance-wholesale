import { canReadWorkspaceResource, type AccessContext } from "../../domain/accessControl";
import { resolvePlatformFinanceQueueCount } from "../../domain/platformFinanceTodo";
import type {
  AfterSalesItem,
  DashboardSummary,
  LiveUser,
  Merchant,
  Order,
  PlatformPendingCounts,
  Product,
  Quote,
  ShopInfo,
  ToastMessage,
  Workspace,
} from "../../types";
import type { QueryErrorInfo } from "../../utils/useRequestEpoch";

/** 工作区支持游标翻页的资源键 */
export type PagedResourceKey =
  | "merchants"
  | "products"
  | "orders"
  | "quotes"
  | "afterSales";

export type NextCursorMap = Partial<Record<PagedResourceKey, string | null>>;

export interface WorkspaceDatasetsSnapshot {
  readonly merchantList: Merchant[];
  readonly products: Product[];
  readonly orderList: Order[];
  readonly quoteList: Quote[];
  readonly afterSalesList: AfterSalesItem[];
  readonly shopInfo: ShopInfo | null;
  readonly nextCursors: NextCursorMap;
  readonly loadError: QueryErrorInfo | null;
}

export const EMPTY_WORKSPACE_DATASETS: WorkspaceDatasetsSnapshot = Object.freeze({
  merchantList: [],
  products: [],
  orderList: [],
  quoteList: [],
  afterSalesList: [],
  shopInfo: null,
  nextCursors: {},
  loadError: null,
});

export const WORKSPACE_QUERY_ROOT_KEY = ["workspace"] as const;

export type WorkspaceDatasetsQueryKey = readonly [
  "workspace",
  "datasets",
  string,
  string,
];

export type WorkspaceDashboardQueryKey = readonly [
  "workspace",
  "dashboard",
  string,
  "7d" | "30d",
];

export interface WorkspaceDatasetContext {
  readonly workspace: Workspace;
  readonly liveUser: LiveUser | null;
  readonly sessionChecking: boolean;
  readonly currentMerchant: LiveUser["merchants"][number] | undefined;
  readonly access: AccessContext;
  readonly dashboardWindow: "7d" | "30d";
  readonly notify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export interface WorkspaceReadPermissions {
  readonly canReadMerchants: boolean;
  readonly canReadProducts: boolean;
  readonly canReadInventory: boolean;
  readonly canReadOrders: boolean;
  readonly canReadQuotes: boolean;
  readonly canReadAfterSales: boolean;
  readonly canReadDashboard: boolean;
  readonly canLoadShop: boolean;
}

/** 构造工作区作用域隔离键，用于在切账号/切店铺/切工作台时重置视图和隔离 Query 缓存 */
export function buildWorkspaceScopeKey(
  liveUserId: string | undefined,
  workspace: Workspace,
  merchantId: string | undefined,
): string {
  return `${liveUserId ?? "anon"}:${workspace}:${merchantId ?? "none"}`;
}

export function serializeWorkspacePermissions(perms: WorkspaceReadPermissions): string {
  return [
    perms.canReadMerchants,
    perms.canReadProducts,
    perms.canReadInventory,
    perms.canReadOrders,
    perms.canReadQuotes,
    perms.canReadAfterSales,
    perms.canLoadShop,
  ]
    .map((flag) => (flag ? "1" : "0"))
    .join("");
}

export function buildWorkspaceDatasetsQueryKey(
  workspaceScopeKey: string,
  perms: WorkspaceReadPermissions,
): WorkspaceDatasetsQueryKey {
  return [
    "workspace",
    "datasets",
    workspaceScopeKey,
    serializeWorkspacePermissions(perms),
  ] as const;
}

export function buildWorkspaceDashboardQueryKey(
  workspaceScopeKey: string,
  dashboardWindow: "7d" | "30d",
): WorkspaceDashboardQueryKey {
  return ["workspace", "dashboard", workspaceScopeKey, dashboardWindow] as const;
}

/** 按主键不可变替换列表中的单条记录，保持原有顺序与其他项引用不变 */
export function replaceById<T extends { id: string }>(items: T[], updated: T): T[] {
  return items.map((item) => (item.id === updated.id ? updated : item));
}

/** 替换指定商家的商品子集，保留其他商家的商品列表 */
export function replaceMerchantProductsInList(
  items: Product[],
  targetMerchantId: string,
  next: Product[],
): Product[] {
  return [...items.filter((item) => item.merchantId !== targetMerchantId), ...next];
}

/** 将商家档案更新同步回商品列表中的冗余商家名称与经营主体类型 */
export function applyMerchantSummaryToProducts(items: Product[], updated: Merchant): Product[] {
  return items.map((item) =>
    item.merchantId === updated.id
      ? {
          ...item,
          merchantName: updated.name || item.merchantName,
          sellerType: updated.sellerType ?? item.sellerType,
        }
      : item,
  );
}

/** 商家端加载店铺信息后，将最新店铺名覆盖回商家列表展示名 */
export function applyResolvedShopName(
  merchants: Merchant[],
  resolvedShop: ShopInfo | null,
  isPlatform: boolean,
): Merchant[] {
  if (isPlatform || !resolvedShop?.shopName) return merchants;
  return merchants.map((m) =>
    m.id === resolvedShop.merchantId ? { ...m, name: resolvedShop.shopName } : m,
  );
}

/** 从 PromiseSettledResult 安全提取下一页游标 */
export function extractNextCursor(
  res: PromiseSettledResult<{ nextCursor?: string | null }>,
): string | null {
  return res.status === "fulfilled" ? (res.value.nextCursor ?? null) : null;
}

export function isForbiddenWorkspaceError(reason: unknown): boolean {
  const candidate = reason as { code?: string; status?: number } | undefined;
  return candidate?.code === "FORBIDDEN" || candidate?.status === 403;
}

/** 查找工作区并行加载中的首个非 403/FORBIDDEN 异常失败项 */
export function findUnexpectedWorkspaceFailure(
  results: readonly PromiseSettledResult<unknown>[],
): PromiseRejectedResult | undefined {
  return results.find(
    (result): result is PromiseRejectedResult =>
      result.status === "rejected" && !isForbiddenWorkspaceError(result.reason),
  );
}

/** 汇总当前工作区允许读取的各类资源权限开关 */
export function resolveWorkspaceReadPermissions(
  access: AccessContext,
  isPlatform: boolean,
  merchantId: string | undefined,
  merchantState: string | undefined,
): WorkspaceReadPermissions {
  return {
    canReadMerchants: canReadWorkspaceResource(access, "merchants"),
    canReadProducts: canReadWorkspaceResource(access, "products"),
    canReadInventory: canReadWorkspaceResource(access, "inventory"),
    canReadOrders: canReadWorkspaceResource(access, "orders"),
    canReadQuotes: canReadWorkspaceResource(access, "quotes"),
    canReadAfterSales: canReadWorkspaceResource(access, "afterSales"),
    canReadDashboard: canReadWorkspaceResource(access, "dashboard"),
    canLoadShop: !isPlatform && Boolean(merchantId) && merchantState === "ACTIVE",
  };
}

/** 计算平台侧边栏各模块待办角标计数，优先采用服务端看板摘要，缺失时降级统计本地已加载数据 */
export function computePlatformPendingCounts({
  dashboardSummary,
  enrichedMerchants,
  products,
  pendingOrderCount,
  afterSalesList,
}: {
  dashboardSummary: DashboardSummary | null;
  enrichedMerchants: Merchant[];
  products: Product[];
  pendingOrderCount: number;
  afterSalesList: AfterSalesItem[];
}): PlatformPendingCounts {
  return {
    merchants:
      dashboardSummary?.pendingMerchantReviews != null
        ? Number(dashboardSummary.pendingMerchantReviews)
        : enrichedMerchants.filter((m) => m.status === "PENDING").length,
    clearance:
      dashboardSummary?.pendingClearanceReviews != null
        ? Number(dashboardSummary.pendingClearanceReviews)
        : products.filter((p) => p.mode === "clearance" && p.status === "PENDING_REVIEW").length,
    wholesale:
      dashboardSummary?.pendingWholesaleReviews != null
        ? Number(dashboardSummary.pendingWholesaleReviews)
        : products.filter((p) => p.mode === "wholesale" && p.status === "PENDING_REVIEW").length,
    orders: pendingOrderCount,
    aftersales:
      dashboardSummary?.disputedAfterSales != null
        ? Number(dashboardSummary.disputedAfterSales)
        : afterSalesList.filter((a) => a.status === "平台介入" || a.rawState === "DISPUTED").length,
    finance: resolvePlatformFinanceQueueCount(dashboardSummary) ?? 0,
  };
}
