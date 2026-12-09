import { useCallback, type RefObject } from "react";
import type { QueryClient, QueryObserverResult } from "@tanstack/react-query";
import { canReadWorkspaceResource } from "../../domain/accessControl";
import {
  reconcileMerchantLowStockOnCreate,
  reconcileMerchantLowStockSummary,
  resolveDashboardRefreshTarget,
} from "../../domain/merchantStockAlert";
import { api } from "../../services/api";
import type { AfterSalesItem, DashboardSummary, Merchant, Order, Product, ProductStatus, Quote } from "../../types";
import {
  EMPTY_WORKSPACE_DATASETS,
  applyMerchantSummaryToProducts,
  replaceById,
  replaceMerchantProductsInList,
  type WorkspaceDashboardQueryKey,
  type WorkspaceDatasetContext,
  type WorkspaceDatasetsQueryKey,
  type WorkspaceDatasetsSnapshot,
} from "./workspaceDatasetsModel";

export interface UseWorkspaceActionsParams extends WorkspaceDatasetContext {
  readonly queryClient: QueryClient;
  readonly workspaceScopeKey: string;
  readonly activeScopeKeyRef: RefObject<string>;
  readonly datasetsQueryKey: WorkspaceDatasetsQueryKey;
  readonly dashboardQueryKey: WorkspaceDashboardQueryKey;
  readonly getMutationSignal: () => AbortSignal;
  readonly refetchDashboard: () => Promise<QueryObserverResult<DashboardSummary | null, Error>>;
}

/**
 * 负责工作区写后 Query 缓存同步、低库存看板乐观校准及跨页刷新回调。
 * 通过 TanStack Query 作用域缓存键与取消重取（cancelRefetch）消除手动代际序号竞态。
 */
export function useWorkspaceActions({
  workspace, liveUser, sessionChecking, currentMerchant, access, workspaceScopeKey,
  activeScopeKeyRef, queryClient, datasetsQueryKey, dashboardQueryKey,
  getMutationSignal, refetchDashboard, notify,
}: UseWorkspaceActionsParams) {
  const updateSnapshot = useCallback(
    (targetKey: WorkspaceDatasetsQueryKey, updater: (base: WorkspaceDatasetsSnapshot) => WorkspaceDatasetsSnapshot) => {
      queryClient.setQueryData<WorkspaceDatasetsSnapshot>(targetKey, (prev) => updater(prev ?? EMPTY_WORKSPACE_DATASETS));
    },
    [queryClient],
  );

  const refreshDashboardSummary = useCallback(() => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    const target = resolveDashboardRefreshTarget({
      hasLiveUser: Boolean(liveUser), sessionChecking, workspace, merchantId: currentMerchant?.id, access,
    });
    if (target) void refetchDashboard();
  }, [access, activeScopeKeyRef, currentMerchant?.id, liveUser, refetchDashboard, sessionChecking, workspace, workspaceScopeKey]);

  const saveProduct = useCallback((product: Product) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    updateSnapshot(datasetsQueryKey, (base) => ({ ...base, products: [product, ...base.products] }));
    queryClient.setQueryData<DashboardSummary | null>(dashboardQueryKey, (cur) =>
      reconcileMerchantLowStockOnCreate({ summary: cur ?? null, createdProduct: product }),
    );
    refreshDashboardSummary();
    notify("商品已提交，等待平台审核", "success");
  }, [activeScopeKeyRef, dashboardQueryKey, datasetsQueryKey, notify, queryClient, refreshDashboardSummary, updateSnapshot, workspaceScopeKey]);

  const updateStatus = useCallback(async (product: Product, status: ProductStatus): Promise<boolean> => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return false;
    const signal = getMutationSignal();
    const targetDatasetsKey = datasetsQueryKey;
    try {
      const updated = await api.updateProductStatus(product, status);
      if (signal.aborted || activeScopeKeyRef.current !== workspaceScopeKey) return false;
      updateSnapshot(targetDatasetsKey, (base) => ({ ...base, products: replaceById(base.products, updated) }));
      refreshDashboardSummary();
      notify(status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架", "success");
      return true;
    } catch (error) {
      if (!signal.aborted && activeScopeKeyRef.current === workspaceScopeKey) {
        notify(error instanceof Error ? error.message : "操作失败，请重试", "warning");
      }
      return false;
    }
  }, [activeScopeKeyRef, datasetsQueryKey, getMutationSignal, notify, refreshDashboardSummary, updateSnapshot, workspaceScopeKey]);

  const updateQuote = useCallback((quote: Quote) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    updateSnapshot(datasetsQueryKey, (base) => ({ ...base, quoteList: replaceById(base.quoteList, quote) }));
  }, [activeScopeKeyRef, datasetsQueryKey, updateSnapshot, workspaceScopeKey]);

  const updateOrder = useCallback((order: Order) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    updateSnapshot(datasetsQueryKey, (base) => ({ ...base, orderList: replaceById(base.orderList, order) }));
  }, [activeScopeKeyRef, datasetsQueryKey, updateSnapshot, workspaceScopeKey]);

  const updateMerchant = useCallback((updated: Merchant) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    updateSnapshot(datasetsQueryKey, (base) => ({
      ...base,
      merchantList: replaceById(base.merchantList, updated),
      products: applyMerchantSummaryToProducts(base.products, updated),
    }));
  }, [activeScopeKeyRef, datasetsQueryKey, updateSnapshot, workspaceScopeKey]);

  const updateProduct = useCallback((updated: Product) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    const previousProduct = queryClient
      .getQueryData<WorkspaceDatasetsSnapshot>(datasetsQueryKey)
      ?.products.find((item) => item.id === updated.id);
    updateSnapshot(datasetsQueryKey, (base) => ({ ...base, products: replaceById(base.products, updated) }));
    queryClient.setQueryData<DashboardSummary | null>(dashboardQueryKey, (cur) =>
      reconcileMerchantLowStockSummary({ summary: cur ?? null, previousProduct, updatedProduct: updated }),
    );
    refreshDashboardSummary();
  }, [activeScopeKeyRef, dashboardQueryKey, datasetsQueryKey, queryClient, refreshDashboardSummary, updateSnapshot, workspaceScopeKey]);

  const replaceMerchantProducts = useCallback((targetMerchantId: string, next: Product[]) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    updateSnapshot(datasetsQueryKey, (base) => ({
      ...base,
      products: replaceMerchantProductsInList(base.products, targetMerchantId, next),
    }));
    refreshDashboardSummary();
  }, [activeScopeKeyRef, datasetsQueryKey, refreshDashboardSummary, updateSnapshot, workspaceScopeKey]);

  const updateAfterSales = useCallback((updated: AfterSalesItem) => {
    if (activeScopeKeyRef.current !== workspaceScopeKey) return;
    updateSnapshot(datasetsQueryKey, (base) => ({ ...base, afterSalesList: replaceById(base.afterSalesList, updated) }));
  }, [activeScopeKeyRef, datasetsQueryKey, updateSnapshot, workspaceScopeKey]);

  const syncAfterFinanceAction = useCallback(() => {
    if (!liveUser || activeScopeKeyRef.current !== workspaceScopeKey) return;
    if (access.kind !== "authenticated" || access.scope !== "platform") return;
    const signal = getMutationSignal();
    const targetDatasetsKey = datasetsQueryKey;
    const targetDashboardKey = dashboardQueryKey;
    const currentMerchants = queryClient.getQueryData<WorkspaceDatasetsSnapshot>(targetDatasetsKey)?.merchantList ?? [];

    if (canReadWorkspaceResource(access, "orders")) {
      void api.loadOrdersPage("platform", undefined, currentMerchants).then((page) => {
        if (signal.aborted) return;
        updateSnapshot(targetDatasetsKey, (base) => ({
          ...base, orderList: page.items, nextCursors: { ...base.nextCursors, orders: page.nextCursor ?? null },
        }));
      }).catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "afterSales")) {
      void api.loadAfterSalesPage("platform").then((page) => {
        if (signal.aborted) return;
        updateSnapshot(targetDatasetsKey, (base) => ({
          ...base, afterSalesList: page.items, nextCursors: { ...base.nextCursors, afterSales: page.nextCursor ?? null },
        }));
      }).catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "dashboard")) {
      void refetchDashboard().then((result) => {
        if (!signal.aborted && result.isError) queryClient.setQueryData<DashboardSummary | null>(targetDashboardKey, null);
      });
    }
  }, [
    access, activeScopeKeyRef, dashboardQueryKey, datasetsQueryKey, getMutationSignal,
    liveUser, queryClient, refetchDashboard, updateSnapshot, workspaceScopeKey,
  ]);

  const canReadMerchantInv = canReadWorkspaceResource(access, "inventory");

  const refreshMerchantProducts = useCallback(async () => {
    if (!currentMerchant?.id || activeScopeKeyRef.current !== workspaceScopeKey) return;
    const signal = getMutationSignal();
    const targetDatasetsKey = datasetsQueryKey;
    const currentMerchants = queryClient.getQueryData<WorkspaceDatasetsSnapshot>(targetDatasetsKey)?.merchantList ?? [];
    try {
      const refreshed = await api.loadProductsPage("merchant", currentMerchant.id, currentMerchants, canReadMerchantInv);
      if (signal.aborted || activeScopeKeyRef.current !== workspaceScopeKey) return;
      updateSnapshot(targetDatasetsKey, (base) => ({
        ...base, products: refreshed.items, nextCursors: { ...base.nextCursors, products: refreshed.nextCursor ?? null },
      }));
      refreshDashboardSummary();
    } catch {
      // 刷新遇到瞬时网络错误时保留当前已加载列表
    }
  }, [
    activeScopeKeyRef, canReadMerchantInv, currentMerchant?.id, datasetsQueryKey,
    getMutationSignal, queryClient, refreshDashboardSummary, updateSnapshot, workspaceScopeKey,
  ]);

  const refreshMerchantAfterSales = useCallback(async () => {
    if (!currentMerchant?.id || activeScopeKeyRef.current !== workspaceScopeKey) return;
    const signal = getMutationSignal();
    const targetDatasetsKey = datasetsQueryKey;
    try {
      const refreshed = await api.loadAfterSalesPage("merchant", currentMerchant.id);
      if (signal.aborted || activeScopeKeyRef.current !== workspaceScopeKey) return;
      updateSnapshot(targetDatasetsKey, (base) => ({
        ...base, afterSalesList: refreshed.items, nextCursors: { ...base.nextCursors, afterSales: refreshed.nextCursor ?? null },
      }));
    } catch {
      // 刷新遇到瞬时网络错误时保留当前售后列表
    }
  }, [activeScopeKeyRef, currentMerchant?.id, datasetsQueryKey, getMutationSignal, updateSnapshot, workspaceScopeKey]);

  return {
    saveProduct, updateStatus, updateQuote, updateOrder, updateMerchant, updateProduct,
    replaceMerchantProducts, updateAfterSales, syncAfterFinanceAction,
    refreshMerchantProducts, refreshMerchantAfterSales,
  };
}
