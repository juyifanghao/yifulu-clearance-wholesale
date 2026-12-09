import { useCallback, useEffect, useEffectEvent, useRef, type Dispatch, type SetStateAction } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { backofficeWorkspacesForUser, canReadWorkspaceResource } from "../../domain/accessControl";
import { mapLiveUserMerchants, resolveDashboardRefreshTarget } from "../../domain/merchantStockAlert";
import { api } from "../../services/api";
import type { AfterSalesItem, DashboardSummary, Merchant, Order, Product, Quote, Workspace } from "../../types";
import { mergeById } from "../../utils/mergeById";
import { classifyQueryError, type QueryErrorInfo } from "../../utils/useRequestEpoch";
import {
  EMPTY_WORKSPACE_DATASETS,
  applyResolvedShopName,
  extractNextCursor,
  findUnexpectedWorkspaceFailure,
  isForbiddenWorkspaceError,
  type PagedResourceKey,
  type WorkspaceDashboardQueryKey,
  type WorkspaceDatasetContext,
  type WorkspaceDatasetsQueryKey,
  type WorkspaceDatasetsSnapshot,
  type WorkspaceReadPermissions,
} from "./workspaceDatasetsModel";

export interface UseWorkspacePagedResourcesParams extends WorkspaceDatasetContext {
  readonly queryClient: QueryClient;
  readonly datasetsQueryKey: WorkspaceDatasetsQueryKey;
  readonly dashboardQueryKey: WorkspaceDashboardQueryKey;
  readonly perms: WorkspaceReadPermissions;
  readonly isWorkspaceEnabled: boolean;
  readonly loadingMoreKey: PagedResourceKey | null;
  readonly setLoadingMoreKey: Dispatch<SetStateAction<PagedResourceKey | null>>;
  readonly getMutationSignal: () => AbortSignal;
  readonly onRedirect: (workspace: Workspace) => void;
}

const DEFAULT_LOAD_ERROR_MESSAGE = "部分工作台数据读取失败，请检查网络或点击重新加载";

/**
 * 负责工作区首屏并行拉取、看板摘要独立缓存查询以及各资源列表的游标翻页加载。
 * 通过 TanStack Query 作用域键与 AbortSignal 自动隔离不同账号/店铺/工作台请求。
 */
export function useWorkspacePagedResources({
  workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow,
  queryClient, datasetsQueryKey, dashboardQueryKey, perms, isWorkspaceEnabled,
  loadingMoreKey, setLoadingMoreKey, getMutationSignal, notify, onRedirect,
}: UseWorkspacePagedResourcesParams) {
  const redirect = useEffectEvent(onRedirect);
  const notifyLoadError = useEffectEvent(notify);

  useEffect(() => {
    if (sessionChecking || !liveUser || workspace === "buyer") return;
    const allowedBackoffice = backofficeWorkspacesForUser(liveUser);
    if (!allowedBackoffice.includes(workspace) && allowedBackoffice.length > 0) {
      redirect(allowedBackoffice[0]);
    }
  }, [liveUser, sessionChecking, workspace]);

  const isPlatform = workspace === "platform";
  const scope = isPlatform ? "platform" : "merchant";
  const merchantId = isPlatform ? undefined : currentMerchant?.id;

  const datasetsQuery = useQuery<WorkspaceDatasetsSnapshot>({
    queryKey: datasetsQueryKey,
    enabled: isWorkspaceEnabled,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      if (!liveUser) return EMPTY_WORKSPACE_DATASETS;
      const throwIfAborted = () => {
        if (signal.aborted) throw new DOMException("Workspace datasets query aborted", "AbortError");
      };

      let merchants: Merchant[] = [];
      let merchantsCursor: string | null = null;
      let merchantLoadFailed: PromiseRejectedResult | undefined;
      if (isPlatform) {
        if (perms.canReadMerchants) {
          const mRes = await Promise.allSettled([api.loadMerchantsPage("platform")]);
          throwIfAborted();
          if (mRes[0].status === "fulfilled") {
            merchants = mRes[0].value.items;
            merchantsCursor = mRes[0].value.nextCursor ?? null;
          } else {
            merchantLoadFailed = mRes[0];
          }
        }
      } else {
        merchants = mapLiveUserMerchants(liveUser);
      }

      const emptyPage = <T,>() => Promise.resolve({ items: [] as T[], nextCursor: null });
      const loadOrdersForWorkspace = async () => {
        const firstPage = await api.loadOrdersPage(scope, merchantId, merchants);
        if (!isPlatform || !firstPage.nextCursor) return firstPage;
        // 平台订单红标与「订单监管」计数基于已加载全量订单汇总，初始拉取须沿游标补齐多页（上限 10 页 / 1000 单）
        let combined = firstPage.items;
        let cursor: string | null = firstPage.nextCursor ?? null;
        for (let pageIndex = 1; pageIndex < 10 && cursor && !signal.aborted; pageIndex += 1) {
          const nextPage = await api.loadOrdersPage(scope, merchantId, merchants, { cursor });
          if (signal.aborted) return { items: combined, nextCursor: null };
          combined = mergeById(combined, nextPage.items);
          cursor = nextPage.nextCursor ?? null;
        }
        return { items: combined, nextCursor: cursor };
      };

      const [productsRes, ordersRes, quotesRes, afterSalesRes, shopRes] = await Promise.allSettled([
        perms.canReadProducts
          ? api.loadProductsPage(scope, merchantId, merchants, perms.canReadInventory)
          : emptyPage<Product>(),
        perms.canReadOrders ? loadOrdersForWorkspace() : emptyPage<Order>(),
        perms.canReadQuotes && merchantId ? api.loadQuotesPage("merchant", merchantId) : emptyPage<Quote>(),
        perms.canReadAfterSales ? api.loadAfterSalesPage(scope, merchantId) : emptyPage<AfterSalesItem>(),
        perms.canLoadShop && merchantId ? api.loadShop(merchantId) : Promise.resolve(null),
      ]);
      throwIfAborted();

      const resolvedShop = shopRes.status === "fulfilled" ? shopRes.value : null;
      const unexpectedFailure = findUnexpectedWorkspaceFailure([
        ...(merchantLoadFailed ? [merchantLoadFailed] : []),
        productsRes, ordersRes, quotesRes, afterSalesRes,
      ]);

      return {
        merchantList: applyResolvedShopName(merchants, resolvedShop, isPlatform),
        products: productsRes.status === "fulfilled" ? productsRes.value.items : [],
        orderList: ordersRes.status === "fulfilled" ? ordersRes.value.items : [],
        quoteList: quotesRes.status === "fulfilled" ? quotesRes.value.items : [],
        afterSalesList: afterSalesRes.status === "fulfilled" ? afterSalesRes.value.items : [],
        shopInfo: resolvedShop,
        nextCursors: {
          merchants: merchantsCursor,
          products: extractNextCursor(productsRes),
          orders: extractNextCursor(ordersRes),
          quotes: extractNextCursor(quotesRes),
          afterSales: extractNextCursor(afterSalesRes),
        },
        loadError: unexpectedFailure
          ? classifyQueryError(unexpectedFailure.reason, DEFAULT_LOAD_ERROR_MESSAGE)
          : null,
      };
    },
  }, queryClient);

  const dashboardTarget = resolveDashboardRefreshTarget({
    hasLiveUser: Boolean(liveUser), sessionChecking, workspace, merchantId, access,
  });
  const isDashboardEnabled = isWorkspaceEnabled && dashboardTarget !== null;

  const dashboardQuery = useQuery<DashboardSummary | null>({
    queryKey: dashboardQueryKey,
    enabled: isDashboardEnabled,
    staleTime: Infinity,
    queryFn: async () => {
      if (!dashboardTarget) return null;
      try {
        return await api.loadDashboard(dashboardTarget.scope, dashboardTarget.merchantId, dashboardWindow);
      } catch (error) {
        if (isForbiddenWorkspaceError(error)) return null;
        throw error;
      }
    },
  }, queryClient);

  const initialDashboardError: QueryErrorInfo | null =
    isDashboardEnabled && dashboardQuery.data === undefined && dashboardQuery.error != null
      ? classifyQueryError(dashboardQuery.error, DEFAULT_LOAD_ERROR_MESSAGE)
      : null;
  const workspaceLoadError = isWorkspaceEnabled
    ? (datasetsQuery.data?.loadError ?? initialDashboardError)
    : null;
  const liveLoading =
    isWorkspaceEnabled && (datasetsQuery.isPending || (isDashboardEnabled && dashboardQuery.isPending));

  const lastNotifiedRef = useRef<QueryErrorInfo | null>(null);
  useEffect(() => {
    if (!isWorkspaceEnabled || liveLoading) return;
    if (!workspaceLoadError) {
      lastNotifiedRef.current = null;
      return;
    }
    if (lastNotifiedRef.current !== workspaceLoadError) {
      lastNotifiedRef.current = workspaceLoadError;
      notifyLoadError(workspaceLoadError.message, "warning");
    }
  }, [isWorkspaceEnabled, liveLoading, workspaceLoadError]);

  const handleLoadMoreResource = useCallback(async (key: PagedResourceKey) => {
    if (!isWorkspaceEnabled || loadingMoreKey || !liveUser) return;
    const currentSnapshot = queryClient.getQueryData<WorkspaceDatasetsSnapshot>(datasetsQueryKey);
    const cursor = currentSnapshot?.nextCursors[key];
    if (!cursor || !canReadWorkspaceResource(access, key)) return;
    const canReadInventory = canReadWorkspaceResource(access, "inventory");
    const signal = getMutationSignal();
    const targetKey = datasetsQueryKey;
    const currentMerchants = currentSnapshot?.merchantList ?? [];
    const commitPage = (
      nextCursor: string | null | undefined,
      patch: (base: WorkspaceDatasetsSnapshot) => Partial<WorkspaceDatasetsSnapshot>,
    ) => {
      if (signal.aborted) return;
      queryClient.setQueryData<WorkspaceDatasetsSnapshot>(targetKey, (prev) => {
        const base = prev ?? EMPTY_WORKSPACE_DATASETS;
        return { ...base, ...patch(base), nextCursors: { ...base.nextCursors, [key]: nextCursor ?? null } };
      });
    };

    setLoadingMoreKey(key);
    try {
      if (key === "merchants") {
        const page = await api.loadMerchantsPage("platform", undefined, { cursor });
        commitPage(page.nextCursor, (b) => ({ merchantList: mergeById(b.merchantList, page.items) }));
      } else if (key === "products") {
        const page = await api.loadProductsPage(scope, merchantId, currentMerchants, canReadInventory, { cursor });
        commitPage(page.nextCursor, (b) => ({ products: mergeById(b.products, page.items) }));
      } else if (key === "orders") {
        const page = await api.loadOrdersPage(scope, merchantId, currentMerchants, { cursor });
        commitPage(page.nextCursor, (b) => ({ orderList: mergeById(b.orderList, page.items) }));
      } else if (key === "quotes") {
        const page = await api.loadQuotesPage(scope, merchantId, { cursor });
        commitPage(page.nextCursor, (b) => ({ quoteList: mergeById(b.quoteList, page.items) }));
      } else {
        const page = await api.loadAfterSalesPage(scope, merchantId, { cursor });
        commitPage(page.nextCursor, (b) => ({ afterSalesList: mergeById(b.afterSalesList, page.items) }));
      }
    } catch (cause) {
      if (!signal.aborted) notify(cause instanceof Error ? cause.message : "加载更多数据失败", "warning");
    } finally {
      if (!signal.aborted) setLoadingMoreKey(null);
    }
  }, [
    access, datasetsQueryKey, getMutationSignal, isWorkspaceEnabled, liveUser,
    loadingMoreKey, merchantId, notify, queryClient, scope, setLoadingMoreKey,
  ]);

  const refetchDashboard = useCallback(() => dashboardQuery.refetch({ cancelRefetch: true }), [dashboardQuery]);
  const refetchDatasets = useCallback(() => datasetsQuery.refetch({ cancelRefetch: true }), [datasetsQuery]);

  return {
    snapshot: isWorkspaceEnabled ? (datasetsQuery.data ?? EMPTY_WORKSPACE_DATASETS) : EMPTY_WORKSPACE_DATASETS,
    dashboardSummary: isDashboardEnabled ? (dashboardQuery.data ?? null) : null,
    workspaceLoadError,
    liveLoading,
    handleLoadMoreResource,
    refetchDatasets,
    refetchDashboard,
  };
}
