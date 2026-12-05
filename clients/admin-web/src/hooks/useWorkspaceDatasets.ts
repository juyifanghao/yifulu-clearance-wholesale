import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { backofficeWorkspacesForUser, canReadWorkspaceResource, type AccessContext } from "../domain/accessControl";
import {
  mapLiveUserMerchants,
  reconcileMerchantLowStockOnCreate,
  reconcileMerchantLowStockSummary,
  resolveDashboardRefreshTarget,
} from "../domain/merchantStockAlert";
import { api } from "../services/api";
import type {
  AfterSalesItem, DashboardSummary, LiveUser, Merchant, Order, PlatformPendingCounts,
  Product, ProductStatus, Quote, ShopInfo, ToastMessage, Workspace,
} from "../types";
import { mergeById } from "../utils/mergeById";
import { classifyQueryError, type QueryErrorInfo } from "../utils/useRequestEpoch";

type PagedResourceKey = "merchants" | "products" | "orders" | "quotes" | "afterSales";

export function replaceById<T extends { id: string }>(items: T[], updated: T): T[] {
  return items.map((item) => item.id === updated.id ? updated : item);
}

export function computePlatformPendingCounts({
  dashboardSummary, enrichedMerchants, products, pendingOrderCount, afterSalesList, isLive,
}: {
  dashboardSummary: DashboardSummary | null;
  enrichedMerchants: Merchant[];
  products: Product[];
  pendingOrderCount: number;
  afterSalesList: AfterSalesItem[];
  isLive: boolean;
}): PlatformPendingCounts {
  return {
    merchants: dashboardSummary?.pendingMerchantReviews != null
      ? Number(dashboardSummary.pendingMerchantReviews)
      : enrichedMerchants.filter((m) => m.status === "PENDING").length,
    clearance: dashboardSummary?.pendingClearanceReviews != null
      ? Number(dashboardSummary.pendingClearanceReviews)
      : products.filter((p) => p.mode === "clearance" && p.status === "PENDING_REVIEW").length,
    wholesale: dashboardSummary?.pendingWholesaleReviews != null
      ? Number(dashboardSummary.pendingWholesaleReviews)
      : products.filter((p) => p.mode === "wholesale" && p.status === "PENDING_REVIEW").length,
    orders: pendingOrderCount,
    aftersales: dashboardSummary?.disputedAfterSales != null
      ? Number(dashboardSummary.disputedAfterSales)
      : afterSalesList.filter((a) => a.status === "平台介入" || a.rawState === "DISPUTED").length,
    finance: isLive
      ? (dashboardSummary?.pendingPayments ?? 0) + (dashboardSummary?.pendingRefunds ?? 0)
        + (dashboardSummary?.pendingInvoices ?? 0)
      : 2,
  };
}

export function useWorkspaceDatasets({
  workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow, notify, onRedirect,
}: {
  workspace: Workspace;
  liveUser: LiveUser | null;
  sessionChecking: boolean;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  access: AccessContext;
  dashboardWindow: "7d" | "30d";
  notify: (text: string, tone?: ToastMessage["tone"]) => void;
  onRedirect: (workspace: Workspace) => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [merchantList, setMerchantList] = useState<Merchant[]>([]);
  const [demoMerchantName, setDemoMerchantName] = useState("演示商家");
  const [orderList, setOrderList] = useState<Order[]>([]);
  const [quoteList, setQuoteList] = useState<Quote[]>([]);
  const [afterSalesList, setAfterSalesList] = useState<AfterSalesItem[]>([]);
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);
  const [shopInfo, setShopInfo] = useState<ShopInfo | null>(null);
  const [nextCursors, setNextCursors] = useState<Partial<Record<PagedResourceKey, string | null>>>({});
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

  const workspaceScopeKey = `${liveUser?.id ?? "anon"}:${workspace}:${currentMerchant?.id ?? "none"}`;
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

  useEffect(() => {
    if (!api.isLive()) {
      let cancelled = false;
      void import("../mock").then((m) => {
        if (cancelled) return;
        setProducts(m.initialProducts);
        setMerchantList(m.merchants);
        setOrderList(m.orders);
        setQuoteList(m.quotes);
        if (m.merchants[0]?.name) {
          setDemoMerchantName(m.merchants[0].name);
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, []);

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
      if (!workspaceAllowed && allowedBackoffice.length > 0) {
        redirect(allowedBackoffice[0]);
      }
      return;
    }
    const isPlatform = workspace === "platform";
    const merchantId = isPlatform ? undefined : currentMerchant?.id;

    workspaceEpochRef.current += 1;
    dashboardRefreshSeqRef.current += 1;
    const reqEpoch = workspaceEpochRef.current;

    const canReadMerchants = canReadWorkspaceResource(access, "merchants");
    const canReadProducts = canReadWorkspaceResource(access, "products");
    const canReadInventory = canReadWorkspaceResource(access, "inventory");
    const canReadOrders = canReadWorkspaceResource(access, "orders");
    const canReadQuotes = canReadWorkspaceResource(access, "quotes");
    const canReadAfterSales = canReadWorkspaceResource(access, "afterSales");
    const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
    const canLoadShop =
      !isPlatform && Boolean(merchantId) && currentMerchant?.state === "ACTIVE";

    const load = async () => {
      setLiveLoading(true);
      clearLiveDatasets();
      const scope = isPlatform ? "platform" : "merchant";

      let merchants: Merchant[] = [];
      let merchantsCursor: string | null = null;
      let merchantLoadFailed: PromiseRejectedResult | undefined;
      if (isPlatform) {
        if (canReadMerchants) {
          const mRes = await Promise.allSettled([
            api.loadMerchantsPage("platform"),
          ]);
          if (workspaceEpochRef.current !== reqEpoch) return;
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

      const emptyPage = <T,>() =>
        Promise.resolve({ items: [] as T[], nextCursor: null });

      const [
        productsRes,
        ordersRes,
        quotesRes,
        afterSalesRes,
        dashboardRes,
        shopRes,
      ] = await Promise.allSettled([
        canReadProducts
          ? api.loadProductsPage(scope, merchantId, merchants, canReadInventory)
          : emptyPage<Product>(),
        canReadOrders
          ? api.loadOrdersPage(scope, merchantId, merchants)
          : emptyPage<Order>(),
        canReadQuotes && merchantId
          ? api.loadQuotesPage("merchant", merchantId)
          : emptyPage<Quote>(),
        canReadAfterSales
          ? api.loadAfterSalesPage(scope, merchantId)
          : emptyPage<AfterSalesItem>(),
        canReadDashboard
          ? api.loadDashboard(scope, merchantId, dashboardWindow)
          : Promise.resolve(null),
        canLoadShop && merchantId
          ? api.loadShop(merchantId)
          : Promise.resolve(null),
      ]);

      if (workspaceEpochRef.current !== reqEpoch) return;

      const resolvedShop =
        shopRes.status === "fulfilled" ? shopRes.value : null;
      const effectiveMerchants =
        !isPlatform && resolvedShop?.shopName
          ? merchants.map((m) =>
              m.id === resolvedShop.merchantId
                ? { ...m, name: resolvedShop.shopName }
                : m,
            )
          : merchants;

      const nextCursorOf = (res: PromiseSettledResult<{ nextCursor?: string | null }>) =>
        res.status === "fulfilled" ? (res.value.nextCursor ?? null) : null;
      const loadedProducts = productsRes.status === "fulfilled" ? productsRes.value.items : [];
      productsRef.current = loadedProducts;
      setMerchantList(effectiveMerchants);
      setProducts(loadedProducts);
      setOrderList(ordersRes.status === "fulfilled" ? ordersRes.value.items : []);
      setQuoteList(quotesRes.status === "fulfilled" ? quotesRes.value.items : []);
      setAfterSalesList(afterSalesRes.status === "fulfilled" ? afterSalesRes.value.items : []);
      setNextCursors({
        merchants: merchantsCursor,
        products: nextCursorOf(productsRes),
        orders: nextCursorOf(ordersRes),
        quotes: nextCursorOf(quotesRes),
        afterSales: nextCursorOf(afterSalesRes),
      });
      setDashboardSummary(
        dashboardRes.status === "fulfilled" ? dashboardRes.value : null,
      );
      setShopInfo(resolvedShop);

      const candidateFailures = [
        ...(merchantLoadFailed ? [merchantLoadFailed] : []),
        productsRes,
        ordersRes,
        quotesRes,
        afterSalesRes,
        dashboardRes,
      ];
      const unexpectedFailure = candidateFailures.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected" &&
          (result.reason as { code?: string; status?: number } | undefined)
            ?.code !== "FORBIDDEN" &&
          (result.reason as { status?: number } | undefined)?.status !== 403,
      );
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
      workspaceEpochRef.current += 1;
    };
  }, [workspace, liveUser, sessionChecking, access, currentMerchant, dashboardWindow, reloadSeq, clearLiveDatasets]);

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
          notify(
            cause instanceof Error ? cause.message : "加载更多数据失败",
            "warning",
          );
        }
      } finally {
        if (workspaceEpochRef.current === reqEpoch) setLoadingMoreKey(null);
      }
    },
    [nextCursors, loadingMoreKey, liveUser, access, workspace, currentMerchant, merchantList, notify],
  );

  const refreshDashboardSummary = useCallback(() => {
    if (workspaceScopeKeyRef.current !== workspaceScopeKey) return;
    const target = resolveDashboardRefreshTarget({
      isLive: api.isLive(),
      hasLiveUser: Boolean(liveUser),
      sessionChecking,
      workspace,
      merchantId: currentMerchant?.id,
      access,
    });
    if (!target) return;
    const reqEpoch = workspaceEpochRef.current;
    const refreshSeq = ++dashboardRefreshSeqRef.current;
    void api
      .loadDashboard(target.scope, target.merchantId, dashboardWindow)
      .then((summary) => {
        if (
          workspaceEpochRef.current === reqEpoch &&
          dashboardRefreshSeqRef.current === refreshSeq
        ) {
          setDashboardSummary(summary);
        }
      })
      .catch(() => undefined);
  }, [workspaceScopeKey, liveUser, sessionChecking, workspace, currentMerchant?.id, access, dashboardWindow]);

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
      notify(
        api.isLive()
          ? "商品已提交，等待平台审核"
          : "商品已保存，提交后等待平台审核",
        "success",
      );
    },
    [workspaceScopeKey, notify, refreshDashboardSummary],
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
        notify(
          status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架",
          "success",
        );
        return true;
      } catch (error) {
        if (workspaceEpochRef.current === reqEpoch) {
          notify(
            error instanceof Error ? error.message : "操作失败，请重试",
            "warning",
          );
        }
        return false;
      }
    },
    [notify, refreshDashboardSummary],
  );
  const updateQuote = useCallback((quote: Quote) => {
    setQuoteList((items) => replaceById(items, quote));
  }, []);
  const updateOrder = useCallback((order: Order) => {
    setOrderList((items) => replaceById(items, order));
  }, []);
  const updateMerchant = useCallback((updated: Merchant) => {
    setMerchantList((items) => replaceById(items, updated));
    setProducts((items) =>
      items.map((item) =>
        item.merchantId === updated.id
          ? {
              ...item,
              merchantName: updated.name || item.merchantName,
              sellerType: updated.sellerType ?? item.sellerType,
            }
          : item,
      ),
    );
  }, []);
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
    [workspaceScopeKey, refreshDashboardSummary],
  );
  const replaceMerchantProducts = useCallback(
    (targetMerchantId: string, next: Product[]) => {
      if (workspaceScopeKeyRef.current !== workspaceScopeKey) return;
      setProducts((items) => {
        const merged = [...items.filter((item) => item.merchantId !== targetMerchantId), ...next];
        productsRef.current = merged;
        return merged;
      });
      refreshDashboardSummary();
    },
    [workspaceScopeKey, refreshDashboardSummary],
  );
  const updateAfterSales = useCallback((updated: AfterSalesItem) => {
    setAfterSalesList((items) => replaceById(items, updated));
  }, []);
  const syncAfterFinanceAction = useCallback(() => {
    if (!api.isLive() || !liveUser) return;
    const reqEpoch = workspaceEpochRef.current;
    if (access.kind !== "authenticated" || access.scope !== "platform") return;
    if (canReadWorkspaceResource(access, "orders")) {
      void api
        .loadOrdersPage("platform", undefined, merchantList)
        .then((page) => {
          if (workspaceEpochRef.current !== reqEpoch) return;
          setOrderList(page.items);
          setNextCursors((prev) => ({
            ...prev,
            orders: page.nextCursor ?? null,
          }));
        })
        .catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "afterSales")) {
      void api
        .loadAfterSalesPage("platform")
        .then((page) => {
          if (workspaceEpochRef.current !== reqEpoch) return;
          setAfterSalesList(page.items);
          setNextCursors((prev) => ({
            ...prev,
            afterSales: page.nextCursor ?? null,
          }));
        })
        .catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "dashboard")) {
      const refreshSeq = ++dashboardRefreshSeqRef.current;
      void api
        .loadDashboard("platform", undefined, dashboardWindow)
        .then((summary) => {
          if (workspaceEpochRef.current !== reqEpoch || dashboardRefreshSeqRef.current !== refreshSeq) return;
          setDashboardSummary(summary);
        })
        .catch(() => {
          if (workspaceEpochRef.current === reqEpoch && dashboardRefreshSeqRef.current === refreshSeq) {
            setDashboardSummary(null);
          }
        });
    }
  }, [access, liveUser, merchantList, dashboardWindow]);

  const canReadMerchantInv = canReadWorkspaceResource(access, "inventory");

  const refreshMerchantProducts = useCallback(async () => {
    if (!api.isLive() || !currentMerchant?.id) return;
    const reqEpoch = workspaceEpochRef.current;
    const targetMerchantId = currentMerchant.id;
    try {
      const refreshed = await api.loadProductsPage(
        "merchant",
        targetMerchantId,
        merchantList,
        canReadMerchantInv,
      );
      if (workspaceEpochRef.current !== reqEpoch) return;
      productsRef.current = refreshed.items;
      setProducts(refreshed.items);
      setNextCursors((prev) => ({
        ...prev,
        products: refreshed.nextCursor ?? null,
      }));
      refreshDashboardSummary();
    } catch {
      // Keep current list on transient refresh failure
    }
  }, [currentMerchant, merchantList, canReadMerchantInv, refreshDashboardSummary]);
  const refreshMerchantAfterSales = useCallback(async () => {
    if (!api.isLive() || !currentMerchant?.id) return;
    const reqEpoch = workspaceEpochRef.current;
    const targetMerchantId = currentMerchant.id;
    try {
      const refreshed = await api.loadAfterSalesPage(
        "merchant",
        targetMerchantId,
      );
      if (workspaceEpochRef.current !== reqEpoch) return;
      setAfterSalesList(refreshed.items);
      setNextCursors((prev) => ({
        ...prev,
        afterSales: refreshed.nextCursor ?? null,
      }));
    } catch {
      // Keep current list on transient refresh failure
    }
  }, [currentMerchant]);

  return {
    merchantList, products, orderList, quoteList, afterSalesList, dashboardSummary,
    shopInfo, setShopInfo, setProducts, demoMerchantName, nextCursors, loadingMoreKey,
    workspaceLoadError, liveLoading, clearLiveDatasets, bumpWorkspaceEpoch,
    retryWorkspaceLoad, handleLoadMoreResource, refreshMerchantProducts, refreshMerchantAfterSales,
    saveProduct, updateStatus, updateQuote, updateOrder, updateMerchant, updateProduct,
    replaceMerchantProducts, updateAfterSales, syncAfterFinanceAction, workspaceScopeKey,
  };
}
