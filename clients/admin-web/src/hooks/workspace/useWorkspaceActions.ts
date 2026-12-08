import { useCallback } from "react";
import { canReadWorkspaceResource } from "../../domain/accessControl";
import {
  reconcileMerchantLowStockOnCreate,
  reconcileMerchantLowStockSummary,
  resolveDashboardRefreshTarget,
} from "../../domain/merchantStockAlert";
import { api } from "../../services/api";
import type { AfterSalesItem, Merchant, Order, Product, ProductStatus, Quote } from "../../types";
import {
  applyMerchantSummaryToProducts,
  replaceById,
  replaceMerchantProductsInList,
  type WorkspaceDatasetContext,
  type WorkspaceDatasetRefs,
  type WorkspaceDatasetSetters,
} from "./workspaceDatasetsModel";

export interface UseWorkspaceActionsParams extends WorkspaceDatasetContext {
  readonly workspaceScopeKey: string;
  readonly merchantList: Merchant[];
  readonly refs: WorkspaceDatasetRefs;
  readonly setters: WorkspaceDatasetSetters;
}

/**
 * 负责工作区写后局部状态同步、低库存看板乐观校准及跨页刷新回调。
 * 所有异步回写均受 workspaceEpochRef / dashboardRefreshSeqRef / workspaceScopeKeyRef 守卫。
 */
export function useWorkspaceActions({
  workspace,
  liveUser,
  sessionChecking,
  currentMerchant,
  access,
  dashboardWindow,
  workspaceScopeKey,
  merchantList,
  refs,
  setters,
  notify,
}: UseWorkspaceActionsParams) {
  const { workspaceEpochRef, dashboardRefreshSeqRef, workspaceScopeKeyRef, productsRef } = refs;
  const {
    setMerchantList, setProducts, setOrderList, setQuoteList,
    setAfterSalesList, setDashboardSummary, setNextCursors,
  } = setters;

  const refreshDashboardSummary = useCallback(() => {
    if (workspaceScopeKeyRef.current !== workspaceScopeKey) return;
    const target = resolveDashboardRefreshTarget({
      isLive: api.isLive(), hasLiveUser: Boolean(liveUser), sessionChecking,
      workspace, merchantId: currentMerchant?.id, access,
    });
    if (!target) return;
    const reqEpoch = workspaceEpochRef.current;
    const refreshSeq = ++dashboardRefreshSeqRef.current;
    void api
      .loadDashboard(target.scope, target.merchantId, dashboardWindow)
      .then((summary) => {
        if (workspaceEpochRef.current === reqEpoch && dashboardRefreshSeqRef.current === refreshSeq) {
          setDashboardSummary(summary);
        }
      })
      .catch(() => undefined);
  }, [
    workspaceScopeKey, liveUser, sessionChecking, workspace, currentMerchant?.id, access,
    dashboardWindow, workspaceScopeKeyRef, workspaceEpochRef, dashboardRefreshSeqRef, setDashboardSummary,
  ]);

  const saveProduct = useCallback(
    (product: Product) => {
      if (workspaceScopeKeyRef.current !== workspaceScopeKey) return;
      productsRef.current = [product, ...productsRef.current];
      setProducts((items) => [product, ...items]);
      if (api.isLive()) {
        dashboardRefreshSeqRef.current += 1;
        setDashboardSummary((cur) =>
          reconcileMerchantLowStockOnCreate({ summary: cur, createdProduct: product }),
        );
        refreshDashboardSummary();
      }
      notify(api.isLive() ? "商品已提交，等待平台审核" : "商品已保存，提交后等待平台审核", "success");
    },
    [
      workspaceScopeKey, workspaceScopeKeyRef, productsRef, dashboardRefreshSeqRef,
      setProducts, setDashboardSummary, notify, refreshDashboardSummary,
    ],
  );

  const updateStatus = useCallback(
    async (product: Product, status: ProductStatus): Promise<boolean> => {
      const reqEpoch = workspaceEpochRef.current;
      try {
        const updated = await api.updateProductStatus(product, status);
        if (workspaceEpochRef.current !== reqEpoch) return false;
        productsRef.current = replaceById(productsRef.current, updated);
        setProducts((items) => replaceById(items, updated));
        refreshDashboardSummary();
        notify(status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架", "success");
        return true;
      } catch (error) {
        if (workspaceEpochRef.current === reqEpoch) {
          notify(error instanceof Error ? error.message : "操作失败，请重试", "warning");
        }
        return false;
      }
    },
    [workspaceEpochRef, productsRef, setProducts, notify, refreshDashboardSummary],
  );

  const updateQuote = useCallback((quote: Quote) => {
    setQuoteList((items) => replaceById(items, quote));
  }, [setQuoteList]);

  const updateOrder = useCallback((order: Order) => {
    setOrderList((items) => replaceById(items, order));
  }, [setOrderList]);

  const updateMerchant = useCallback((updated: Merchant) => {
    setMerchantList((items) => replaceById(items, updated));
    setProducts((items) => applyMerchantSummaryToProducts(items, updated));
  }, [setMerchantList, setProducts]);

  const updateProduct = useCallback(
    (updated: Product) => {
      if (workspaceScopeKeyRef.current !== workspaceScopeKey) return;
      const previousProduct = productsRef.current.find((item) => item.id === updated.id);
      productsRef.current = replaceById(productsRef.current, updated);
      setProducts((items) => replaceById(items, updated));
      if (api.isLive()) {
        dashboardRefreshSeqRef.current += 1;
        setDashboardSummary((cur) =>
          reconcileMerchantLowStockSummary({ summary: cur, previousProduct, updatedProduct: updated }),
        );
        refreshDashboardSummary();
      }
    },
    [
      workspaceScopeKey, workspaceScopeKeyRef, productsRef, dashboardRefreshSeqRef,
      setProducts, setDashboardSummary, refreshDashboardSummary,
    ],
  );

  const replaceMerchantProducts = useCallback(
    (targetMerchantId: string, next: Product[]) => {
      if (workspaceScopeKeyRef.current !== workspaceScopeKey) return;
      setProducts((items) => {
        const merged = replaceMerchantProductsInList(items, targetMerchantId, next);
        productsRef.current = merged;
        return merged;
      });
      refreshDashboardSummary();
    },
    [workspaceScopeKey, workspaceScopeKeyRef, productsRef, setProducts, refreshDashboardSummary],
  );

  const updateAfterSales = useCallback((updated: AfterSalesItem) => {
    setAfterSalesList((items) => replaceById(items, updated));
  }, [setAfterSalesList]);

  const syncAfterFinanceAction = useCallback(() => {
    if (!api.isLive() || !liveUser) return;
    const reqEpoch = workspaceEpochRef.current;
    if (access.kind !== "authenticated" || access.scope !== "platform") return;
    if (canReadWorkspaceResource(access, "orders")) {
      void api.loadOrdersPage("platform", undefined, merchantList).then((page) => {
        if (workspaceEpochRef.current !== reqEpoch) return;
        setOrderList(page.items);
        setNextCursors((prev) => ({ ...prev, orders: page.nextCursor ?? null }));
      }).catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "afterSales")) {
      void api.loadAfterSalesPage("platform").then((page) => {
        if (workspaceEpochRef.current !== reqEpoch) return;
        setAfterSalesList(page.items);
        setNextCursors((prev) => ({ ...prev, afterSales: page.nextCursor ?? null }));
      }).catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "dashboard")) {
      const refreshSeq = ++dashboardRefreshSeqRef.current;
      void api.loadDashboard("platform", undefined, dashboardWindow).then((summary) => {
        if (workspaceEpochRef.current !== reqEpoch || dashboardRefreshSeqRef.current !== refreshSeq) return;
        setDashboardSummary(summary);
      }).catch(() => {
        if (workspaceEpochRef.current === reqEpoch && dashboardRefreshSeqRef.current === refreshSeq) {
          setDashboardSummary(null);
        }
      });
    }
  }, [
    access, liveUser, merchantList, dashboardWindow, workspaceEpochRef,
    dashboardRefreshSeqRef, setOrderList, setAfterSalesList, setNextCursors, setDashboardSummary,
  ]);

  const canReadMerchantInv = canReadWorkspaceResource(access, "inventory");

  const refreshMerchantProducts = useCallback(async () => {
    if (!api.isLive() || !currentMerchant?.id) return;
    const reqEpoch = workspaceEpochRef.current;
    try {
      const refreshed = await api.loadProductsPage("merchant", currentMerchant.id, merchantList, canReadMerchantInv);
      if (workspaceEpochRef.current !== reqEpoch) return;
      productsRef.current = refreshed.items;
      setProducts(refreshed.items);
      setNextCursors((prev) => ({ ...prev, products: refreshed.nextCursor ?? null }));
      refreshDashboardSummary();
    } catch {
      // 刷新遇到瞬时网络错误时保留当前已加载列表
    }
  }, [currentMerchant, merchantList, canReadMerchantInv, workspaceEpochRef, productsRef, setProducts, setNextCursors, refreshDashboardSummary]);

  const refreshMerchantAfterSales = useCallback(async () => {
    if (!api.isLive() || !currentMerchant?.id) return;
    const reqEpoch = workspaceEpochRef.current;
    try {
      const refreshed = await api.loadAfterSalesPage("merchant", currentMerchant.id);
      if (workspaceEpochRef.current !== reqEpoch) return;
      setAfterSalesList(refreshed.items);
      setNextCursors((prev) => ({ ...prev, afterSales: refreshed.nextCursor ?? null }));
    } catch {
      // 刷新遇到瞬时网络错误时保留当前售后列表
    }
  }, [currentMerchant, workspaceEpochRef, setAfterSalesList, setNextCursors]);

  return {
    saveProduct, updateStatus, updateQuote, updateOrder, updateMerchant, updateProduct,
    replaceMerchantProducts, updateAfterSales, syncAfterFinanceAction,
    refreshMerchantProducts, refreshMerchantAfterSales,
  };
}
