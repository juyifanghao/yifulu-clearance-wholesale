import { useCallback, useEffect, useEffectEvent } from "react";
import { backofficeWorkspacesForUser, canReadWorkspaceResource } from "../../domain/accessControl";
import { mapLiveUserMerchants } from "../../domain/merchantStockAlert";
import { api } from "../../services/api";
import type { AfterSalesItem, Merchant, Order, Product, Quote, Workspace } from "../../types";
import { mergeById } from "../../utils/mergeById";
import { classifyQueryError } from "../../utils/useRequestEpoch";
import {
  applyResolvedShopName,
  extractNextCursor,
  findUnexpectedWorkspaceFailure,
  resolveWorkspaceReadPermissions,
  type NextCursorMap,
  type PagedResourceKey,
  type WorkspaceDatasetContext,
  type WorkspaceDatasetRefs,
  type WorkspaceDatasetSetters,
} from "./workspaceDatasetsModel";

export interface UseWorkspacePagedResourcesParams extends WorkspaceDatasetContext {
  readonly reloadSeq: number;
  readonly merchantList: Merchant[];
  readonly nextCursors: NextCursorMap;
  readonly loadingMoreKey: PagedResourceKey | null;
  readonly refs: WorkspaceDatasetRefs;
  readonly setters: WorkspaceDatasetSetters;
  readonly clearLiveDatasets: () => void;
  readonly onRedirect: (workspace: Workspace) => void;
}

/**
 * 负责工作区首屏并行拉取（演示模式与在线模式）以及各资源列表的游标翻页加载。
 * 通过请求代际（workspaceEpochRef）与 AbortController 双重防串户守卫，丢弃过期响应。
 */
export function useWorkspacePagedResources({
  workspace,
  liveUser,
  sessionChecking,
  currentMerchant,
  access,
  dashboardWindow,
  reloadSeq,
  merchantList,
  nextCursors,
  loadingMoreKey,
  refs,
  setters,
  clearLiveDatasets,
  notify,
  onRedirect,
}: UseWorkspacePagedResourcesParams) {
  const { workspaceEpochRef, dashboardRefreshSeqRef, productsRef } = refs;
  const {
    setMerchantList, setProducts, setDemoMerchantName, setOrderList, setQuoteList,
    setAfterSalesList, setDashboardSummary, setShopInfo, setNextCursors,
    setLoadingMoreKey, setWorkspaceLoadError, setLiveLoading,
  } = setters;

  useEffect(() => {
    if (api.isLive()) return;
    let cancelled = false;
    void import("../../mock").then((m) => {
      if (cancelled) return;
      setProducts(m.initialProducts);
      setMerchantList(m.merchants);
      setOrderList(m.orders);
      setQuoteList(m.quotes);
      if (m.merchants[0]?.name) setDemoMerchantName(m.merchants[0].name);
    });
    return () => {
      cancelled = true;
    };
  }, [setDemoMerchantName, setMerchantList, setOrderList, setProducts, setQuoteList]);

  const redirect = useEffectEvent(onRedirect);
  const notifyLoadError = useEffectEvent(notify);

  useEffect(() => {
    if (!api.isLive()) return;
    if (sessionChecking || !liveUser || workspace === "buyer") {
      clearLiveDatasets();
      setLiveLoading(false);
      return;
    }
    const allowedBackoffice = backofficeWorkspacesForUser(liveUser);
    const workspaceAllowed = allowedBackoffice.includes(workspace);
    if (!workspaceAllowed || workspace === "supplier" || access.kind !== "authenticated") {
      clearLiveDatasets();
      setLiveLoading(false);
      if (!workspaceAllowed && allowedBackoffice.length > 0) redirect(allowedBackoffice[0]);
      return;
    }

    const isPlatform = workspace === "platform";
    const merchantId = isPlatform ? undefined : currentMerchant?.id;
    const controller = new AbortController();

    workspaceEpochRef.current += 1;
    dashboardRefreshSeqRef.current += 1;
    const reqEpoch = workspaceEpochRef.current;
    const isStale = () => workspaceEpochRef.current !== reqEpoch || controller.signal.aborted;
    const perms = resolveWorkspaceReadPermissions(access, isPlatform, merchantId, currentMerchant?.state);

    const load = async () => {
      setLiveLoading(true);
      clearLiveDatasets();
      const scope = isPlatform ? "platform" : "merchant";

      let merchants: Merchant[] = [];
      let merchantsCursor: string | null = null;
      let merchantLoadFailed: PromiseRejectedResult | undefined;
      if (isPlatform) {
        if (perms.canReadMerchants) {
          const mRes = await Promise.allSettled([api.loadMerchantsPage("platform")]);
          if (isStale()) return;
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
        for (let pageIndex = 1; pageIndex < 10 && cursor && !isStale(); pageIndex += 1) {
          const nextPage = await api.loadOrdersPage(scope, merchantId, merchants, { cursor });
          if (isStale()) return { items: combined, nextCursor: null };
          combined = mergeById(combined, nextPage.items);
          cursor = nextPage.nextCursor ?? null;
        }
        return { items: combined, nextCursor: cursor };
      };
      const [productsRes, ordersRes, quotesRes, afterSalesRes, dashboardRes, shopRes] =
        await Promise.allSettled([
          perms.canReadProducts
            ? api.loadProductsPage(scope, merchantId, merchants, perms.canReadInventory)
            : emptyPage<Product>(),
          perms.canReadOrders
            ? loadOrdersForWorkspace()
            : emptyPage<Order>(),
          perms.canReadQuotes && merchantId
            ? api.loadQuotesPage("merchant", merchantId)
            : emptyPage<Quote>(),
          perms.canReadAfterSales
            ? api.loadAfterSalesPage(scope, merchantId)
            : emptyPage<AfterSalesItem>(),
          perms.canReadDashboard
            ? api.loadDashboard(scope, merchantId, dashboardWindow)
            : Promise.resolve(null),
          perms.canLoadShop && merchantId ? api.loadShop(merchantId) : Promise.resolve(null),
        ]);

      if (isStale()) return;

      const resolvedShop = shopRes.status === "fulfilled" ? shopRes.value : null;
      const loadedProducts = productsRes.status === "fulfilled" ? productsRes.value.items : [];
      productsRef.current = loadedProducts;
      setMerchantList(applyResolvedShopName(merchants, resolvedShop, isPlatform));
      setProducts(loadedProducts);
      setOrderList(ordersRes.status === "fulfilled" ? ordersRes.value.items : []);
      setQuoteList(quotesRes.status === "fulfilled" ? quotesRes.value.items : []);
      setAfterSalesList(afterSalesRes.status === "fulfilled" ? afterSalesRes.value.items : []);
      setNextCursors({
        merchants: merchantsCursor,
        products: extractNextCursor(productsRes),
        orders: extractNextCursor(ordersRes),
        quotes: extractNextCursor(quotesRes),
        afterSales: extractNextCursor(afterSalesRes),
      });
      setDashboardSummary(dashboardRes.status === "fulfilled" ? dashboardRes.value : null);
      setShopInfo(resolvedShop);

      const candidateFailures: PromiseSettledResult<unknown>[] = [
        ...(merchantLoadFailed ? [merchantLoadFailed] : []),
        productsRes, ordersRes, quotesRes, afterSalesRes, dashboardRes,
      ];
      const unexpectedFailure = findUnexpectedWorkspaceFailure(candidateFailures);
      if (unexpectedFailure) {
        const classified = classifyQueryError(
          unexpectedFailure.reason,
          "部分工作台数据读取失败，请检查网络或点击重新加载",
        );
        setWorkspaceLoadError(classified);
        notifyLoadError(classified.message, "warning");
      }
      setLiveLoading(false);
    };

    void load();
    return () => {
      controller.abort();
      workspaceEpochRef.current += 1;
    };
  }, [
    workspace, liveUser, sessionChecking, access, currentMerchant, dashboardWindow, reloadSeq,
    clearLiveDatasets, workspaceEpochRef, dashboardRefreshSeqRef, productsRef,
    setMerchantList, setProducts, setOrderList, setQuoteList, setAfterSalesList,
    setNextCursors, setDashboardSummary, setShopInfo, setWorkspaceLoadError, setLiveLoading,
  ]);

  const handleLoadMoreResource = useCallback(
    async (key: PagedResourceKey) => {
      const cursor = nextCursors[key];
      if (!cursor || loadingMoreKey || !api.isLive() || !liveUser) return;
      const reqEpoch = workspaceEpochRef.current;
      const isPlatform = workspace === "platform";
      const scope = isPlatform ? "platform" : "merchant";
      const merchantId = isPlatform ? undefined : currentMerchant?.id;
      if (!canReadWorkspaceResource(access, key)) return;
      const canReadInventory = canReadWorkspaceResource(access, "inventory");
      setLoadingMoreKey(key);
      try {
        const commitCursor = (next?: string | null) =>
          setNextCursors((prev) => ({ ...prev, [key]: next ?? null }));
        if (key === "merchants") {
          const page = await api.loadMerchantsPage("platform", undefined, { cursor });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setMerchantList((prev) => mergeById(prev, page.items));
          commitCursor(page.nextCursor);
        } else if (key === "products") {
          const page = await api.loadProductsPage(scope, merchantId, merchantList, canReadInventory, { cursor });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setProducts((prev) => {
            const merged = mergeById(prev, page.items);
            productsRef.current = merged;
            return merged;
          });
          commitCursor(page.nextCursor);
        } else if (key === "orders") {
          const page = await api.loadOrdersPage(scope, merchantId, merchantList, { cursor });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setOrderList((prev) => mergeById(prev, page.items));
          commitCursor(page.nextCursor);
        } else if (key === "quotes") {
          const page = await api.loadQuotesPage(scope, merchantId, { cursor });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setQuoteList((prev) => mergeById(prev, page.items));
          commitCursor(page.nextCursor);
        } else {
          const page = await api.loadAfterSalesPage(scope, merchantId, { cursor });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setAfterSalesList((prev) => mergeById(prev, page.items));
          commitCursor(page.nextCursor);
        }
      } catch (cause) {
        if (workspaceEpochRef.current === reqEpoch) {
          notify(cause instanceof Error ? cause.message : "加载更多数据失败", "warning");
        }
      } finally {
        if (workspaceEpochRef.current === reqEpoch) setLoadingMoreKey(null);
      }
    },
    [
      nextCursors, loadingMoreKey, liveUser, access, workspace, currentMerchant, merchantList, notify,
      workspaceEpochRef, productsRef, setLoadingMoreKey, setNextCursors, setMerchantList,
      setProducts, setOrderList, setQuoteList, setAfterSalesList,
    ],
  );

  return { handleLoadMoreResource };
}
