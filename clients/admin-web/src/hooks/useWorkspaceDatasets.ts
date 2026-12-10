import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { backofficeWorkspacesForUser } from "../domain/accessControl";
import { queryKeys } from "../queries/queryKeys";
import type { Product, ShopInfo, Workspace } from "../types";
import { useAppQueryClient } from "./useAppQueryClient";
import { useWorkspaceActions } from "./workspace/useWorkspaceActions";
import { useWorkspacePagedResources } from "./workspace/useWorkspacePagedResources";
import {
  EMPTY_WORKSPACE_DATASETS,
  WORKSPACE_QUERY_ROOT_KEY,
  buildWorkspaceDashboardQueryKey,
  buildWorkspaceDatasetsQueryKey,
  buildWorkspaceScopeKey,
  computePlatformPendingCounts,
  replaceById,
  resolveWorkspaceReadPermissions,
  type PagedResourceKey,
  type WorkspaceDatasetContext,
  type WorkspaceDatasetsSnapshot,
} from "./workspace/workspaceDatasetsModel";

export { computePlatformPendingCounts, replaceById };
export type { PagedResourceKey };

export interface UseWorkspaceDatasetsParams extends WorkspaceDatasetContext {
  readonly onRedirect: (workspace: Workspace) => void;
}

/**
 * 工作区数据集总入口 Hook：基于 TanStack Query 管理多工作台缓存、分页合并与看板同步，保持全部对外返回契约不变。
 */
export function useWorkspaceDatasets({
  workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow, notify, onRedirect,
}: UseWorkspaceDatasetsParams) {
  const queryClient = useAppQueryClient();
  const [loadingMoreKey, setLoadingMoreKey] = useState<PagedResourceKey | null>(null);

  const workspaceScopeKey = buildWorkspaceScopeKey(liveUser?.id, workspace, currentMerchant?.id);
  const activeScopeKeyRef = useRef(workspaceScopeKey);
  const mutationAbortRef = useRef<AbortController>(new AbortController());

  const abortInFlightMutations = useCallback(() => {
    mutationAbortRef.current.abort();
    mutationAbortRef.current = new AbortController();
  }, []);
  const getMutationSignal = useCallback(() => mutationAbortRef.current.signal, []);

  const isPlatform = workspace === "platform";
  const merchantId = isPlatform ? undefined : currentMerchant?.id;
  const perms = useMemo(
    () => resolveWorkspaceReadPermissions(access, isPlatform, merchantId, currentMerchant?.state),
    [access, currentMerchant?.state, isPlatform, merchantId],
  );
  const isWorkspaceEnabled = useMemo(() => {
    if (
      sessionChecking ||
      !liveUser ||
      workspace === "buyer" ||
      workspace === "supplier" ||
      workspace === "platform"
    ) {
      return false;
    }
    return access.kind === "authenticated" && backofficeWorkspacesForUser(liveUser).includes(workspace);
  }, [access.kind, liveUser, sessionChecking, workspace]);

  const datasetsQueryKey = useMemo(() => buildWorkspaceDatasetsQueryKey(workspaceScopeKey, perms), [perms, workspaceScopeKey]);
  const dashboardQueryKey = useMemo(() => buildWorkspaceDashboardQueryKey(workspaceScopeKey, dashboardWindow), [dashboardWindow, workspaceScopeKey]);

  useEffect(() => {
    activeScopeKeyRef.current = workspaceScopeKey;
    setLoadingMoreKey(null);
    return () => abortInFlightMutations();
  }, [abortInFlightMutations, workspaceScopeKey]);

  const bumpWorkspaceEpoch = useCallback(() => {
    abortInFlightMutations();
    void queryClient.cancelQueries({ queryKey: WORKSPACE_QUERY_ROOT_KEY });
    void queryClient.cancelQueries({ queryKey: queryKeys.platform.all() });
    void queryClient.cancelQueries({ queryKey: queryKeys.merchant.all() });
    void queryClient.cancelQueries({ queryKey: queryKeys.supplier.all() });
    if (!isWorkspaceEnabled) return;
    if (queryClient.getQueryData(datasetsQueryKey) === undefined) {
      queryClient.setQueryData(datasetsQueryKey, EMPTY_WORKSPACE_DATASETS);
    }
    if (perms.canReadDashboard && queryClient.getQueryData(dashboardQueryKey) === undefined) {
      queryClient.setQueryData(dashboardQueryKey, null);
    }
  }, [abortInFlightMutations, dashboardQueryKey, datasetsQueryKey, isWorkspaceEnabled, perms.canReadDashboard, queryClient]);

  const clearLiveDatasets = useCallback(() => {
    abortInFlightMutations();
    setLoadingMoreKey(null);
    void queryClient.cancelQueries({ queryKey: WORKSPACE_QUERY_ROOT_KEY });
    void queryClient.cancelQueries({ queryKey: queryKeys.platform.all() });
    void queryClient.cancelQueries({ queryKey: queryKeys.merchant.all() });
    void queryClient.cancelQueries({ queryKey: queryKeys.supplier.all() });
    queryClient.removeQueries({ queryKey: WORKSPACE_QUERY_ROOT_KEY });
    queryClient.removeQueries({ queryKey: queryKeys.platform.all() });
    queryClient.removeQueries({ queryKey: queryKeys.merchant.all() });
    queryClient.removeQueries({ queryKey: queryKeys.supplier.all() });
  }, [abortInFlightMutations, queryClient]);

  const {
    snapshot, dashboardSummary, workspaceLoadError, liveLoading,
    handleLoadMoreResource, refetchDatasets, refetchDashboard,
  } = useWorkspacePagedResources({
    workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow,
    queryClient, datasetsQueryKey, dashboardQueryKey, perms, isWorkspaceEnabled,
    loadingMoreKey, setLoadingMoreKey, getMutationSignal, notify, onRedirect,
  });

  const retryWorkspaceLoad = useCallback(() => {
    if (!isWorkspaceEnabled) return;
    abortInFlightMutations();
    setLoadingMoreKey(null);
    void refetchDatasets();
    if (perms.canReadDashboard) void refetchDashboard();
  }, [abortInFlightMutations, isWorkspaceEnabled, perms.canReadDashboard, refetchDashboard, refetchDatasets]);

  const setProducts = useCallback((updater: SetStateAction<Product[]>) => {
    queryClient.setQueryData<WorkspaceDatasetsSnapshot>(datasetsQueryKey, (prev) => {
      const base = prev ?? EMPTY_WORKSPACE_DATASETS;
      return { ...base, products: typeof updater === "function" ? updater(base.products) : updater };
    });
  }, [datasetsQueryKey, queryClient]);

  const setShopInfo = useCallback((updater: SetStateAction<ShopInfo | null>) => {
    queryClient.setQueryData<WorkspaceDatasetsSnapshot>(datasetsQueryKey, (prev) => {
      const base = prev ?? EMPTY_WORKSPACE_DATASETS;
      return { ...base, shopInfo: typeof updater === "function" ? updater(base.shopInfo) : updater };
    });
  }, [datasetsQueryKey, queryClient]);

  const actions = useWorkspaceActions({
    workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow,
    workspaceScopeKey, activeScopeKeyRef, queryClient, datasetsQueryKey, dashboardQueryKey,
    getMutationSignal, refetchDashboard, notify,
  });

  return {
    merchantList: snapshot.merchantList, products: snapshot.products, orderList: snapshot.orderList,
    quoteList: snapshot.quoteList, afterSalesList: snapshot.afterSalesList, dashboardSummary,
    shopInfo: snapshot.shopInfo, setShopInfo, setProducts, nextCursors: snapshot.nextCursors,
    loadingMoreKey, workspaceLoadError, liveLoading, clearLiveDatasets, bumpWorkspaceEpoch,
    retryWorkspaceLoad, handleLoadMoreResource, ...actions, workspaceScopeKey,
  };
}
