import { canReadWorkspaceResource, type AccessContext } from "./accessControl";
import type { DashboardSummary, LiveUser, Merchant, Order, Product, Workspace } from "../types";

export const LIVE_LOW_STOCK_THRESHOLD = 5;
export const DEMO_LOW_STOCK_THRESHOLD = 1000;
export const MAX_DASHBOARD_STOCK_ALERTS = 5;

export type MerchantStockAlertAction = "load_more" | "navigate_inventory";

export type MerchantStockAlertState =
  | {
      readonly kind: "forbidden";
      readonly headerCount: number | string;
      readonly items: readonly Product[];
      readonly loadedLowStockCount: 0;
      readonly unloadedLowStockCount: 0;
      readonly title: string;
      readonly desc: string;
      readonly primaryAction: null;
    }
  | {
      readonly kind: "list";
      readonly headerCount: number | string;
      readonly items: readonly Product[];
      readonly loadedLowStockCount: number;
      readonly unloadedLowStockCount: number;
      readonly title: null;
      readonly desc: string | null;
      readonly primaryAction: MerchantStockAlertAction | null;
    }
  | {
      readonly kind: "unloaded_alerts" | "partial_clean" | "sufficient";
      readonly headerCount: number | string;
      readonly items: readonly Product[];
      readonly loadedLowStockCount: 0;
      readonly unloadedLowStockCount: number;
      readonly title: string;
      readonly desc: string;
      readonly primaryAction: MerchantStockAlertAction | null;
    };

export interface MerchantStockAlertInput {
  live: boolean;
  canInventory: boolean;
  products: readonly Product[];
  summaryLowStockItems?: number | null;
  lowStockThreshold?: number;
  hasMoreProducts?: boolean;
  canLoadMoreProducts?: boolean;
  maxVisibleItems?: number;
}

function normalizeSummaryCount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : null;
}

export function resolveMerchantStockAlertState({
  live,
  canInventory,
  products,
  summaryLowStockItems,
  lowStockThreshold,
  hasMoreProducts = false,
  canLoadMoreProducts,
  maxVisibleItems = MAX_DASHBOARD_STOCK_ALERTS,
}: MerchantStockAlertInput): MerchantStockAlertState {
  if (!canInventory) {
    return {
      kind: "forbidden",
      headerCount: live ? "—" : 0,
      items: [],
      loadedLowStockCount: 0,
      unloadedLowStockCount: 0,
      title: "无库存读取权限",
      desc: "当前岗位未授权读取库存信息",
      primaryAction: null,
    };
  }

  const threshold =
    lowStockThreshold ??
    (live ? LIVE_LOW_STOCK_THRESHOLD : DEMO_LOW_STOCK_THRESHOLD);
  const hasMore = Boolean(hasMoreProducts);
  const canLoadMore = hasMore && (canLoadMoreProducts ?? true);
  const summaryCount = normalizeSummaryCount(summaryLowStockItems);

  const matched = products
    .filter((product) => !product.stockRestricted && product.stock <= threshold)
    .sort((left, right) => left.stock - right.stock);
  const items = matched.slice(0, maxVisibleItems);
  const loadedLowStockCount = matched.length;
  const headerCount: number | string = live
    ? (summaryCount ?? "—")
    : items.length;

  if (items.length > 0) {
    const unloadedLowStockCount =
      live && summaryCount !== null && summaryCount > loadedLowStockCount
        ? summaryCount - loadedLowStockCount
        : 0;
    const showMoreHint = unloadedLowStockCount > 0 && hasMore;
    return {
      kind: "list",
      headerCount,
      items,
      loadedLowStockCount,
      unloadedLowStockCount,
      title: null,
      desc: showMoreHint
        ? `另有 ${unloadedLowStockCount} 款预警商品位于未加载分页`
        : null,
      primaryAction: showMoreHint
        ? canLoadMore
          ? "load_more"
          : "navigate_inventory"
        : null,
    };
  }

  if (live && (summaryCount ?? 0) > 0) {
    const count = summaryCount ?? 0;
    return {
      kind: "unloaded_alerts",
      headerCount,
      items: [],
      loadedLowStockCount: 0,
      unloadedLowStockCount: count,
      title: hasMore
        ? `仍有 ${count} 款预警商品位于未加载分页`
        : `存在 ${count} 款低库存预警记录`,
      desc: hasMore
        ? `当前仅扫描已加载的 ${products.length} 款商品，请加载更多商品或前往库存明细查看`
        : "请前往库存明细查看完整库存状态",
      primaryAction: canLoadMore ? "load_more" : "navigate_inventory",
    };
  }

  if (live && summaryCount === null && hasMore) {
    return {
      kind: "partial_clean",
      headerCount,
      items: [],
      loadedLowStockCount: 0,
      unloadedLowStockCount: 0,
      title: "已加载商品暂无低库存",
      desc: `当前仅扫描已加载的 ${products.length} 款商品，仍有更多商品未加载，请加载更多或前往库存明细查看`,
      primaryAction: canLoadMore ? "load_more" : "navigate_inventory",
    };
  }

  return {
    kind: "sufficient",
    headerCount,
    items: [],
    loadedLowStockCount: 0,
    unloadedLowStockCount: 0,
    title: "库存充足",
    desc: "当前没有低于预警线的商品",
    primaryAction: null,
  };
}

export function reconcileMerchantLowStockSummary({
  summary,
  previousProduct,
  updatedProduct,
  lowStockThreshold = LIVE_LOW_STOCK_THRESHOLD,
}: {
  summary: DashboardSummary | null;
  previousProduct: Product | undefined;
  updatedProduct: Product;
  lowStockThreshold?: number;
}): DashboardSummary | null {
  if (
    !summary ||
    summary.scope !== "merchant" ||
    summary.merchantId !== updatedProduct.merchantId ||
    typeof summary.lowStockItems !== "number" ||
    !Number.isFinite(summary.lowStockItems) ||
    !previousProduct ||
    previousProduct.merchantId !== updatedProduct.merchantId ||
    previousProduct.stockRestricted ||
    updatedProduct.stockRestricted
  ) {
    return summary;
  }
  const wasLow = previousProduct.stock <= lowStockThreshold ? 1 : 0;
  const isLow = updatedProduct.stock <= lowStockThreshold ? 1 : 0;
  const delta = isLow - wasLow;
  if (delta === 0) return summary;
  return {
    ...summary,
    lowStockItems: Math.max(0, summary.lowStockItems + delta),
  };
}

export function reconcileMerchantLowStockOnCreate({
  summary,
  createdProduct,
  lowStockThreshold = LIVE_LOW_STOCK_THRESHOLD,
}: {
  summary: DashboardSummary | null;
  createdProduct: Product;
  lowStockThreshold?: number;
}): DashboardSummary | null {
  if (
    !summary ||
    summary.scope !== "merchant" ||
    summary.merchantId !== createdProduct.merchantId ||
    typeof summary.lowStockItems !== "number" ||
    !Number.isFinite(summary.lowStockItems) ||
    createdProduct.stockRestricted ||
    createdProduct.stock > lowStockThreshold
  ) {
    return summary;
  }
  return {
    ...summary,
    lowStockItems: Math.max(0, summary.lowStockItems + 1),
  };
}

export type DashboardRefreshTarget =
  | { readonly scope: "platform"; readonly merchantId: undefined }
  | { readonly scope: "merchant"; readonly merchantId: string };

export function resolveDashboardRefreshTarget({
  isLive,
  hasLiveUser,
  sessionChecking,
  workspace,
  merchantId,
  access,
}: {
  isLive: boolean;
  hasLiveUser: boolean;
  sessionChecking: boolean;
  workspace: Workspace;
  merchantId: string | undefined;
  access: AccessContext;
}): DashboardRefreshTarget | null {
  if (
    !isLive ||
    !hasLiveUser ||
    sessionChecking ||
    access.kind !== "authenticated" ||
    !canReadWorkspaceResource(access, "dashboard")
  ) {
    return null;
  }
  if (workspace === "platform" && access.scope === "platform") {
    return { scope: "platform", merchantId: undefined };
  }
  if (
    workspace === "merchant" &&
    access.scope === "merchant" &&
    typeof merchantId === "string" &&
    merchantId.length > 0 &&
    access.merchantId === merchantId
  ) {
    return { scope: "merchant", merchantId };
  }
  return null;
}

export function mapLiveUserMerchants(liveUser: LiveUser): Merchant[] {
  return liveUser.merchants.map((item) => ({
    id: item.id,
    name: item.name,
    owner: item.owner ? liveUser.login : "成员",
    category: "已授权经营类目",
    status:
      item.state === "ACTIVE"
        ? "ACTIVE"
        : item.state === "SUSPENDED"
          ? "SUSPENDED"
          : "PENDING",
    sellerType: item.sellerType,
    products: 0,
    paidAmount: 0,
    joinedAt: "—",
    logo: item.name.slice(0, 1) || "商",
  }));
}

export function resolveDashboardOrderVisualProduct(
  order: Order,
  products: readonly Product[],
): Product {
  const firstLine = order.lines?.[0];
  const matched = products.find(
    (item) =>
      item.id === firstLine?.stockId ||
      item.id === firstLine?.listingId ||
      item.listingId === firstLine?.listingId,
  );
  if (matched) {
    return {
      ...matched,
      imageUrl: order.imageUrl ?? firstLine?.imageUrl ?? matched.imageUrl,
    };
  }
  return {
    id: firstLine?.listingId ?? firstLine?.stockId ?? order.id,
    title: firstLine?.title ?? order.item,
    mode: order.mode,
    category: "日用百货",
    merchantName: order.merchant,
    merchantId: order.merchantId ?? "m-001",
    price: order.amount,
    stock: 1,
    sold: 1,
    updatedAt: order.createdAt,
    cover: "品",
    accent: order.mode === "clearance" ? "orange" : "blue",
    status: "PUBLISHED",
    imageUrl: order.imageUrl ?? firstLine?.imageUrl,
  };
}
