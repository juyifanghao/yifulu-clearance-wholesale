import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AfterSalesItem,
  DashboardSummary,
  Merchant,
  Order,
  Product,
  Quote,
  ShopInfo,
  Workspace,
} from "../types";
import type { QueryErrorInfo } from "../utils/useRequestEpoch";
import { useWorkspaceActions } from "./workspace/useWorkspaceActions";
import { useWorkspacePagedResources } from "./workspace/useWorkspacePagedResources";
import {
  buildWorkspaceScopeKey,
  computePlatformPendingCounts,
  replaceById,
  type NextCursorMap,
  type PagedResourceKey,
  type WorkspaceDatasetContext,
  type WorkspaceDatasetRefs,
  type WorkspaceDatasetSetters,
} from "./workspace/workspaceDatasetsModel";

export { computePlatformPendingCounts, replaceById };
export type { PagedResourceKey };

export interface UseWorkspaceDatasetsParams extends WorkspaceDatasetContext {
  readonly onRedirect: (workspace: Workspace) => void;
}

/**
 * 工作区数据集总入口 Hook：聚合状态容器、分页拉取与写后刷新动作，保持全部对外返回契约不变。
 */
export function useWorkspaceDatasets({
  workspace,
  liveUser,
  sessionChecking,
  currentMerchant,
  access,
  dashboardWindow,
  notify,
  onRedirect,
}: UseWorkspaceDatasetsParams) {
  const [products, setProducts] = useState<Product[]>([]);
  const [merchantList, setMerchantList] = useState<Merchant[]>([]);
  const [demoMerchantName, setDemoMerchantName] = useState("演示商家");
  const [orderList, setOrderList] = useState<Order[]>([]);
  const [quoteList, setQuoteList] = useState<Quote[]>([]);
  const [afterSalesList, setAfterSalesList] = useState<AfterSalesItem[]>([]);
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);
  const [shopInfo, setShopInfo] = useState<ShopInfo | null>(null);
  const [nextCursors, setNextCursors] = useState<NextCursorMap>({});
  const [loadingMoreKey, setLoadingMoreKey] = useState<PagedResourceKey | null>(null);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<QueryErrorInfo | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [liveLoading, setLiveLoading] = useState(false);

  const workspaceEpochRef = useRef(0);
  const dashboardRefreshSeqRef = useRef(0);
  const productsRef = useRef<Product[]>([]);

  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  const workspaceScopeKey = buildWorkspaceScopeKey(liveUser?.id, workspace, currentMerchant?.id);
  const workspaceScopeKeyRef = useRef(workspaceScopeKey);

  const bumpWorkspaceEpoch = useCallback(() => {
    workspaceEpochRef.current += 1;
    dashboardRefreshSeqRef.current += 1;
  }, []);

  useEffect(() => {
    workspaceScopeKeyRef.current = workspaceScopeKey;
    bumpWorkspaceEpoch();
  }, [workspaceScopeKey, bumpWorkspaceEpoch]);

  const clearLiveDatasets = useCallback(() => {
    productsRef.current = [];
    setMerchantList([]);
    setProducts([]);
    setOrderList([]);
    setQuoteList([]);
    setAfterSalesList([]);
    setDashboardSummary(null);
    setShopInfo(null);
    setNextCursors({});
    setLoadingMoreKey(null);
    setWorkspaceLoadError(null);
  }, []);

  const retryWorkspaceLoad = useCallback(() => {
    setReloadSeq((n) => n + 1);
  }, []);

  const refs: WorkspaceDatasetRefs = useMemo(
    () => ({ workspaceEpochRef, dashboardRefreshSeqRef, workspaceScopeKeyRef, productsRef }),
    [],
  );
  const setters: WorkspaceDatasetSetters = useMemo(
    () => ({
      setMerchantList, setProducts, setDemoMerchantName, setOrderList, setQuoteList,
      setAfterSalesList, setDashboardSummary, setShopInfo, setNextCursors,
      setLoadingMoreKey, setWorkspaceLoadError, setLiveLoading,
    }),
    [],
  );

  const { handleLoadMoreResource } = useWorkspacePagedResources({
    workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow,
    reloadSeq, merchantList, nextCursors, loadingMoreKey, refs, setters,
    clearLiveDatasets, notify, onRedirect,
  });

  const actions = useWorkspaceActions({
    workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow,
    workspaceScopeKey, merchantList, refs, setters, notify,
  });

  return {
    merchantList, products, orderList, quoteList, afterSalesList, dashboardSummary,
    shopInfo, setShopInfo, setProducts, demoMerchantName, nextCursors, loadingMoreKey,
    workspaceLoadError, liveLoading, clearLiveDatasets, bumpWorkspaceEpoch,
    retryWorkspaceLoad, handleLoadMoreResource, ...actions, workspaceScopeKey,
  };
}
