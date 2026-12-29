import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { InfiniteData } from "@tanstack/react-query";
import { isListingUnavailableError } from "../../../domain/listingAvailability";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import {
  EMPTY_BUYER_STATS,
  buildStorefrontCatalogQueryKey,
  flattenCatalogPages,
  useStorefrontBuyerStatsQuery,
  useStorefrontCapabilitiesQuery,
  useStorefrontCartQuery,
  useStorefrontCatalogQuery,
  useStorefrontCategoriesQuery,
} from "../../../queries/storefrontQueries";
import type { CatalogQueryParams } from "../../../services/buyerClient";
import type { PagedResponse } from "../../../services/httpClient";
import type { LiveUser, ToastMessage } from "../../../types";
import {
  planBatchCartAddMutations,
  planQuickAddToCart,
  type CartAddRuleMeta,
} from "../cart/cartAddAlignment";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { itemUnitLabel } from "../storefrontFormat";
import type { CartView, CatalogItem } from "../storefrontTypes";
import { resolveCatalogItemSellability } from "./storefrontCatalogRules";

export { EMPTY_BUYER_STATS };

export interface UseStorefrontCatalogAndBuyerDataParams {
  user: LiveUser | null;
  activeUserIdRef: MutableRefObject<string | null>;
  catalogParams?: Pick<
    CatalogQueryParams,
    | "scene"
    | "category"
    | "q"
    | "singleUnitOnly"
    | "sampleOnly"
    | "mixedBatchOnly"
    | "inspectionOnly"
  >;
  catalogEnabled?: boolean;
  requireLogin: (
    action: (loggedUser: LiveUser) => void,
    prompt?: string,
  ) => void;
  onOpenCartDrawer: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function useStorefrontCatalogAndBuyerData({
  user,
  activeUserIdRef,
  catalogParams,
  catalogEnabled = true,
  requireLogin,
  onOpenCartDrawer,
  onNotify,
}: UseStorefrontCatalogAndBuyerDataParams) {
  const queryClient = useAppQueryClient();
  const [buyerCenterRefreshKey, setBuyerCenterRefreshKey] = useState(0);

  const { capabilities, isLoading: capabilitiesLoading } =
    useStorefrontCapabilitiesQuery();
  const hasServerCapabilityFilter = Boolean(
    (catalogParams?.scene && catalogParams.scene !== "ALL") ||
      (catalogParams?.category && catalogParams.category !== "ALL") ||
      catalogParams?.q?.trim() ||
      catalogParams?.singleUnitOnly ||
      catalogParams?.sampleOnly ||
      catalogParams?.mixedBatchOnly ||
      catalogParams?.inspectionOnly,
  );
  const categoriesQuery = useStorefrontCategoriesQuery();
  const catalogQuery = useStorefrontCatalogQuery(catalogParams, catalogEnabled);
  const cartQuery = useStorefrontCartQuery(user?.id);
  const statsQuery = useStorefrontBuyerStatsQuery(user?.id, {
    clearanceEnabled: capabilities.clearanceEnabled,
    enabled: !capabilitiesLoading,
  });

  const latestCartRef = useRef<CartView | null>(null);
  const latestCatalogRef = useRef<CatalogItem[]>([]);

  const allItems = useMemo(
    () => flattenCatalogPages(catalogQuery.data),
    [catalogQuery.data],
  );
  // Reuse already-cached unfiltered catalog pages (zero extra HTTP request)
  // so favorites/footprints don't evaporate while a server capability filter is active.
  const cachedBaseCatalogData = useMemo(() => {
    if (!hasServerCapabilityFilter) return catalogQuery.data;
    return queryClient.getQueryData<InfiniteData<PagedResponse<CatalogItem>>>(
      buildStorefrontCatalogQueryKey({}),
    );
  }, [catalogQuery.data, hasServerCapabilityFilter, queryClient]);
  const baseCatalogItems = useMemo(() => {
    if (!hasServerCapabilityFilter || !cachedBaseCatalogData) return allItems;
    const merged = new Map<string, CatalogItem>();
    for (const item of flattenCatalogPages(cachedBaseCatalogData)) {
      merged.set(item.id, item);
    }
    for (const item of allItems) {
      merged.set(item.id, item);
    }
    return Array.from(merged.values());
  }, [allItems, cachedBaseCatalogData, hasServerCapabilityFilter]);
  const categories = useMemo(
    () => categoriesQuery.data ?? [],
    [categoriesQuery.data],
  );
  const categoriesLoaded = categoriesQuery.isSuccess;
  const cart = user ? (cartQuery.data ?? null) : null;
  const buyerStats = user
    ? (statsQuery.data ?? EMPTY_BUYER_STATS)
    : EMPTY_BUYER_STATS;

  useEffect(() => {
    latestCartRef.current = cart;
  }, [cart]);

  useEffect(() => {
    latestCatalogRef.current = allItems;
  }, [allItems]);

  const resetBuyerData = useCallback(() => {
    latestCartRef.current = null;
    void queryClient.cancelQueries({
      predicate: (q) => q.queryKey[0] === "buyer" && q.queryKey[1] !== "guest",
    });
    queryClient.removeQueries({
      predicate: (q) => q.queryKey[0] === "buyer" && q.queryKey[1] !== "guest",
    });
  }, [queryClient]);

  const bumpBuyerCenterRefresh = useCallback(() => {
    setBuyerCenterRefreshKey((n) => n + 1);
    if (user?.id) {
      for (const resource of [
        "orders",
        "quotes",
        "appointments",
        "aftersales",
        "invoices",
        "frequent-items",
        "stats",
      ]) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.buyer.resourcePrefix(user.id, resource),
        });
      }
    }
  }, [queryClient, user?.id]);

  const refreshCatalog = useCallback(
    async (_showSpinner = false) => {
      await Promise.all([
        categoriesQuery.refetch(),
        catalogEnabled
          ? catalogQuery.refetch()
          : queryClient.invalidateQueries({
              queryKey: buildStorefrontCatalogQueryKey(catalogParams),
            }),
      ]);
    },
    [catalogEnabled, catalogParams, catalogQuery, categoriesQuery, queryClient],
  );

  const loadMoreCatalog = useCallback(() => {
    if (!catalogQuery.hasNextPage || catalogQuery.isFetchingNextPage) return;
    void catalogQuery.fetchNextPage();
  }, [catalogQuery]);

  const refreshCart = useCallback(async () => {
    if (!user?.id) return;
    await cartQuery.refetch();
  }, [cartQuery, user?.id]);

  const refreshBuyerStats = useCallback(async () => {
    if (!user?.id) return;
    await statsQuery.refetch();
  }, [statsQuery, user?.id]);

  const commitCartCache = useCallback(
    (actorId: string, updated: CartView) => {
      if (activeUserIdRef.current !== actorId) return;
      latestCartRef.current = updated;
      queryClient.setQueryData(
        queryKeys.buyer.resource(actorId, "cart"),
        updated,
      );
    },
    [activeUserIdRef, queryClient],
  );

  const handleListingUnavailable = useCallback(
    (listingId?: string) => {
      if (listingId) {
        queryClient.setQueriesData<InfiniteData<PagedResponse<CatalogItem>>>(
          { queryKey: queryKeys.buyer.resourcePrefix(null, "catalog") },
          (prev) =>
            prev
              ? {
                  ...prev,
                  pages: prev.pages.map((page) => ({
                    ...page,
                    items: page.items.filter((item) => item.id !== listingId),
                  })),
                }
              : prev,
        );
      }
      void refreshCatalog(false);
      if (user) void refreshCart();
    },
    [queryClient, refreshCart, refreshCatalog, user],
  );

  const handleScopedCartUpdate = useCallback(
    (nextCart: CartView) => {
      if (!user?.id || activeUserIdRef.current !== user.id) return;
      commitCartCache(user.id, nextCart);
    },
    [activeUserIdRef, commitCartCache, user?.id],
  );

  const lookupCatalogRuleMeta = useCallback(
    (listingId: string): CartAddRuleMeta | undefined => {
      const found = latestCatalogRef.current.find(
        (item) => item.id === listingId,
      );
      if (!found) return undefined;
      return {
        minOrderQty: found.minOrderQty,
        purchaseStep: found.purchaseStep,
        available: found.available,
        waiveAllowed: Boolean(
          found.mixedPolicy?.enabled && found.mixedPolicy?.waiveSkuMinimum,
        ),
      };
    },
    [],
  );

  const ensureCartSnapshotForActor = useCallback(
    async (actorId: string): Promise<CartView | null> => {
      if (latestCartRef.current && latestCartRef.current.ownerId === actorId) {
        return latestCartRef.current;
      }
      const cached = queryClient.getQueryData<CartView>(
        queryKeys.buyer.resource(actorId, "cart"),
      );
      if (cached && cached.ownerId === actorId) {
        latestCartRef.current = cached;
        return cached;
      }
      try {
        const fetched = await queryClient.fetchQuery({
          queryKey: queryKeys.buyer.resource(actorId, "cart"),
          queryFn: ({ signal }) => storefrontApi.loadCart(signal),
        });
        if (activeUserIdRef.current === actorId) {
          latestCartRef.current = fetched;
        }
        return fetched;
      } catch {
        return latestCartRef.current;
      }
    },
    [activeUserIdRef, queryClient],
  );

  const handleAddBatchToCart = useCallback(
    async (
      entries: Array<{ listingId: string; quantity: number }>,
      idempotencyKey?: string,
    ) => {
      const actorId = activeUserIdRef.current ?? user?.id ?? null;
      if (!actorId) return;
      const currentCart = await ensureCartSnapshotForActor(actorId);
      if (activeUserIdRef.current !== actorId) return;
      const plan = planBatchCartAddMutations(
        currentCart,
        entries,
        lookupCatalogRuleMeta,
      );
      if (plan.mutations.length === 0) {
        if (plan.cappedCount > 0) {
          onNotify("进货单中商品已达当前可订现货上限", "warning");
        }
        return;
      }
      const updated = plan.needsExplicitQuantity
        ? await storefrontApi.changeCartBatch(
            plan.mutations,
            null,
            idempotencyKey,
          )
        : await storefrontApi.addItemsToCart(
            plan.mutations.map((m) => ({
              listingId: m.listingId,
              quantity: m.delta ?? 0,
            })),
            idempotencyKey,
          );
      if (activeUserIdRef.current !== actorId) return;
      commitCartCache(actorId, updated);
      onNotify(
        plan.mutations.length > 1
          ? `已将 ${plan.mutations.length} 款规格（共 ${plan.totalAdded} 件）加入进货单`
          : "已加入进货单",
        "success",
      );
    },
    [
      activeUserIdRef,
      commitCartCache,
      ensureCartSnapshotForActor,
      lookupCatalogRuleMeta,
      onNotify,
      user?.id,
    ],
  );

  const handleQuickAddToCart = useCallback(
    async (item: CatalogItem) => {
      const sellability = resolveCatalogItemSellability(item);
      const unit = itemUnitLabel(item);
      const qty = sellability.effectiveMinQty;
      if (sellability.unpurchasable || qty > item.available) {
        onNotify(
          sellability.insufficientForMoq
            ? `库存不足起批（仅剩 ${item.available}${unit}，起批 ${sellability.effectiveMinQty}${unit}）`
            : "该商品当前已售罄或暂不可采购",
          "warning",
        );
        return;
      }
      const runAdd = async (actorId: string) => {
        const currentCart = await ensureCartSnapshotForActor(actorId);
        if (activeUserIdRef.current !== actorId) return;
        const plan = planQuickAddToCart(
          currentCart,
          item,
          sellability,
        );
        if (plan.mode === "at_max_stock") {
          onNotify(
            `进货单中已有 ${plan.currentQty}${unit}，已达当前可订上限（剩余现货 ${plan.available}${unit}）`,
            "warning",
          );
          return;
        }
        try {
          const updated = plan.useBatchChange
            ? await storefrontApi.changeCartBatch([plan.mutation], null)
            : await storefrontApi.addItemsToCart([
                { listingId: item.id, quantity: plan.addedQty },
              ]);
          if (activeUserIdRef.current !== actorId) return;
          commitCartCache(actorId, updated);
          onNotify(`已将 ${plan.addedQty}${unit} 加入进货单`, "success");
        } catch (cause) {
          if (activeUserIdRef.current !== actorId) return;
          if (isListingUnavailableError(cause))
            handleListingUnavailable(item.id);
          onNotify(translateStorefrontError(cause, "加入进货单失败"), "warning");
        }
      };
      if (!user) {
        requireLogin((loggedUser) => {
          void runAdd(loggedUser.id);
        }, "登录后即可将货源加入进货单");
        return;
      }
      await runAdd(user.id);
    },
    [
      activeUserIdRef,
      commitCartCache,
      ensureCartSnapshotForActor,
      handleListingUnavailable,
      onNotify,
      requireLogin,
      user,
    ],
  );

  const handleReorder = useCallback(
    async (entries: Array<{ listingId: string; quantity: number }>) => {
      const actorId = activeUserIdRef.current ?? user?.id ?? null;
      if (!actorId) return;
      const currentCart = await ensureCartSnapshotForActor(actorId);
      if (activeUserIdRef.current !== actorId) return;
      const plan = planBatchCartAddMutations(
        currentCart,
        entries,
        lookupCatalogRuleMeta,
      );
      if (plan.mutations.length === 0) {
        onOpenCartDrawer();
        onNotify("进货单中商品已达当前可订现货上限", "warning");
        return;
      }
      const updated = plan.needsExplicitQuantity
        ? await storefrontApi.changeCartBatch(plan.mutations, null)
        : await storefrontApi.addItemsToCart(
            plan.mutations.map((m) => ({
              listingId: m.listingId,
              quantity: m.delta ?? 0,
            })),
          );
      if (activeUserIdRef.current !== actorId) return;
      commitCartCache(actorId, updated);
      onOpenCartDrawer();
      if (plan.cappedCount > 0) {
        onNotify(
          `已将 ${plan.mutations.length} 款商品加入进货单，另有 ${plan.cappedCount} 款已达现货上限`,
          "success",
        );
      } else if (plan.mutations.length > 1) {
        onNotify(`已将 ${plan.mutations.length} 款商品加入进货单`, "success");
      } else {
        onNotify("订单商品已重新加入进货单", "success");
      }
    },
    [
      activeUserIdRef,
      commitCartCache,
      ensureCartSnapshotForActor,
      lookupCatalogRuleMeta,
      onNotify,
      onOpenCartDrawer,
      user?.id,
    ],
  );

  const catalogError =
    catalogQuery.error && !catalogQuery.isFetchNextPageError
      ? translateStorefrontError(catalogQuery.error, "货源目录读取失败")
      : "";
  const catalogLoadMoreError = catalogQuery.isFetchNextPageError
    ? translateStorefrontError(catalogQuery.error, "更多货源加载失败")
    : "";
  const cartError =
    user && cartQuery.isError
      ? translateStorefrontError(cartQuery.error, "进货单加载失败，请稍后重试")
      : "";
  const buyerStatsError =
    user && statsQuery.isError
      ? translateStorefrontError(statsQuery.error, "采购统计读取失败")
      : "";

  const cartItemCount = cart ? cart.items.length : 0;

  return {
    categories,
    categoriesLoaded,
    allItems,
    baseCatalogItems,
    catalogLoading: catalogEnabled && catalogQuery.isPending,
    catalogError,
    catalogHasMore: Boolean(catalogQuery.hasNextPage),
    catalogLoadingMore: catalogQuery.isFetchingNextPage,
    catalogLoadMoreError,
    loadMoreCatalog,
    cart,
    cartLoading: Boolean(user?.id) && cartQuery.isPending,
    cartFetching: Boolean(user?.id) && cartQuery.isFetching,
    cartError,
    cartItemCount,
    buyerStats,
    buyerStatsError,
    capabilities,
    buyerCenterRefreshKey,
    resetBuyerData,
    bumpBuyerCenterRefresh,
    refreshCatalog,
    refreshCart,
    refreshBuyerStats,
    handleListingUnavailable,
    handleScopedCartUpdate,
    handleAddBatchToCart,
    handleQuickAddToCart,
    handleReorder,
  };
}
