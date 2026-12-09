import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { CategoryOption, LiveUser, ToastMessage } from "../../../types";
import type {
  BuyerLiveStats,
  CartView,
  CatalogItem,
} from "../storefrontTypes";
import { summarizeBuyerOrderStats } from "../../../domain/buyerOrderView";
import { resolveQuoteValidity } from "../../../domain/clearanceValidity";
import { isListingUnavailableError } from "../../../domain/listingAvailability";
import { summarizeBuyerInquiryStats } from "../buyer-center/buyerCenterModels";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { itemUnitLabel } from "../storefrontFormat";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveCatalogItemSellability,
  type StorefrontCapabilities,
} from "./storefrontCatalogRules";
import {
  planBatchCartAddMutations,
  planQuickAddToCart,
  type CartAddRuleMeta,
} from "../cart/cartAddAlignment";
import { useRequestEpoch } from "../../../utils/useRequestEpoch";

export const EMPTY_BUYER_STATS: BuyerLiveStats = {
  pendingPay: 0,
  pendingReceive: 0,
  pendingPickup: 0,
  activeInquiries: 0,
};

interface StorefrontCatalogState {
  categories: CategoryOption[];
  allItems: CatalogItem[];
  loading: boolean;
  error: string;
}

interface StorefrontCartState {
  cart: CartView | null;
  loading: boolean;
}

export interface UseStorefrontCatalogAndBuyerDataParams {
  user: LiveUser | null;
  activeUserIdRef: MutableRefObject<string | null>;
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
  requireLogin,
  onOpenCartDrawer,
  onNotify,
}: UseStorefrontCatalogAndBuyerDataParams) {
  const [catalog, setCatalog] = useState<StorefrontCatalogState>({
    categories: [],
    allItems: [],
    loading: true,
    error: "",
  });
  const [cartState, setCartState] = useState<StorefrontCartState>({
    cart: null,
    loading: false,
  });
  const [buyerStats, setBuyerStats] =
    useState<BuyerLiveStats>(EMPTY_BUYER_STATS);
  const [capabilities, setCapabilities] = useState<StorefrontCapabilities>(
    DEFAULT_STOREFRONT_CAPABILITIES,
  );
  const [buyerCenterRefreshKey, setBuyerCenterRefreshKey] = useState(0);

  const prevDataUserIdRef = useRef<string | null>(user?.id ?? null);
  const latestCartRef = useRef<CartView | null>(null);
  const latestCatalogRef = useRef<CatalogItem[]>([]);
  const cartEpoch = useRequestEpoch(user?.id ?? "guest");
  const statsEpoch = useRequestEpoch(user?.id ?? "guest");
  const catalogEpoch = useRequestEpoch("catalog");

  useEffect(() => {
    latestCartRef.current = cartState.cart;
  }, [cartState.cart]);

  useEffect(() => {
    latestCatalogRef.current = catalog.allItems;
  }, [catalog.allItems]);

  const resetBuyerData = useCallback(() => {
    cartEpoch.nextEpoch();
    statsEpoch.nextEpoch();
    latestCartRef.current = null;
    setCartState({ cart: null, loading: false });
    setBuyerStats(EMPTY_BUYER_STATS);
  }, [cartEpoch, statsEpoch]);

  // Must run BEFORE refreshCart/refreshBuyerStats effects so direct userA -> userB switch
  // clears userA's cart/stats without aborting userB's freshly launched requests.
  useEffect(() => {
    const nextUserId = user?.id ?? null;
    const prevUserId = prevDataUserIdRef.current;
    prevDataUserIdRef.current = nextUserId;
    activeUserIdRef.current = nextUserId;
    if (prevUserId !== null && prevUserId !== nextUserId) {
      resetBuyerData();
    }
  }, [activeUserIdRef, resetBuyerData, user?.id]);

  const bumpBuyerCenterRefresh = useCallback(() => {
    setBuyerCenterRefreshKey((n) => n + 1);
  }, []);

  const refreshCatalog = useCallback(
    async (showSpinner = false) => {
      const { epoch } = catalogEpoch.nextEpoch();
      setCatalog((prev) => ({
        ...prev,
        loading: showSpinner ? true : prev.loading,
        error: "",
      }));
      try {
        const [cats, items] = await Promise.all([
          storefrontApi.loadCategories().catch(() => [] as CategoryOption[]),
          storefrontApi.loadCatalog(),
        ]);
        if (!catalogEpoch.isCurrent(epoch)) return;
        setCatalog((prev) => ({
          ...prev,
          categories: cats.length > 0 ? cats : prev.categories,
          allItems: items,
        }));
      } catch (cause) {
        if (catalogEpoch.isCurrent(epoch)) {
          setCatalog((prev) => ({
            ...prev,
            error: translateStorefrontError(cause, "货源目录读取失败"),
          }));
        }
      } finally {
        if (catalogEpoch.isCurrent(epoch)) {
          setCatalog((prev) => ({ ...prev, loading: false }));
        }
      }
    },
    [catalogEpoch],
  );

  useEffect(() => {
    void refreshCatalog(true);
  }, [refreshCatalog]);

  useEffect(() => {
    let cancelled = false;
    void storefrontApi.fetchStorefrontCapabilities().then((caps) => {
      if (!cancelled) setCapabilities(caps);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshCart = useCallback(async () => {
    const { epoch } = cartEpoch.nextEpoch();
    if (!user) {
      setCartState({ cart: null, loading: false });
      return;
    }
    setCartState((prev) => ({ ...prev, loading: true }));
    try {
      const loaded = await storefrontApi.loadCart();
      if (!cartEpoch.isCurrent(epoch)) return;
      latestCartRef.current = loaded;
      setCartState((prev) => ({ ...prev, cart: loaded }));
    } catch {
      // Keep previous cart state on transient failure
    } finally {
      if (cartEpoch.isCurrent(epoch)) {
        setCartState((prev) => ({ ...prev, loading: false }));
      }
    }
  }, [cartEpoch, user]);

  const refreshBuyerStats = useCallback(async () => {
    const { epoch } = statsEpoch.nextEpoch();
    if (!user) {
      setBuyerStats(EMPTY_BUYER_STATS);
      return;
    }
    try {
      const [ordRes, quoRes, aptRes] = await Promise.allSettled([
        storefrontApi.loadBuyerOrders(),
        storefrontApi.loadBuyerQuotes(),
        storefrontApi.loadBuyerAppointments(),
      ]);
      if (!statsEpoch.isCurrent(epoch)) return;
      const ords = ordRes.status === "fulfilled" ? ordRes.value : [];
      const quos = quoRes.status === "fulfilled" ? quoRes.value : [];
      const apts = aptRes.status === "fulfilled" ? aptRes.value : [];
      const { pendingPay, pendingReceive, pendingPickup } =
        summarizeBuyerOrderStats(ords);
      const { pendingQuoteCount, pendingAppointmentCount, activeInquiries } =
        summarizeBuyerInquiryStats(quos, apts, Date.now(), resolveQuoteValidity);
      setBuyerStats({
        pendingPay,
        pendingReceive,
        pendingPickup,
        activeInquiries,
        pendingQuoteCount,
        pendingAppointmentCount,
      });
    } catch {
      // Keep existing stats
    }
  }, [statsEpoch, user]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    void refreshBuyerStats();
  }, [refreshBuyerStats, buyerCenterRefreshKey]);

  const handleListingUnavailable = useCallback(
    (listingId?: string) => {
      if (listingId) {
        setCatalog((prev) => ({
          ...prev,
          allItems: prev.allItems.filter((item) => item.id !== listingId),
        }));
      }
      void refreshCatalog(false);
      if (user) void refreshCart();
    },
    [refreshCart, refreshCatalog, user],
  );

  const handleScopedCartUpdate = useCallback(
    (nextCart: CartView) => {
      if (!user?.id || activeUserIdRef.current !== user.id) return;
      cartEpoch.nextEpoch();
      latestCartRef.current = nextCart;
      setCartState((prev) => ({ ...prev, cart: nextCart }));
    },
    [activeUserIdRef, cartEpoch, user?.id],
  );

  const lookupCatalogRuleMeta = useCallback((listingId: string): CartAddRuleMeta | undefined => {
    const found = latestCatalogRef.current.find((item) => item.id === listingId);
    if (!found) return undefined;
    return {
      minOrderQty: found.minOrderQty,
      purchaseStep: found.purchaseStep,
      available: found.available,
      waiveAllowed: Boolean(
        found.mixedPolicy?.enabled && found.mixedPolicy?.waiveSkuMinimum,
      ),
    };
  }, []);

  const handleAddBatchToCart = useCallback(
    async (
      entries: Array<{ listingId: string; quantity: number }>,
      idempotencyKey?: string,
    ) => {
      const actorId = activeUserIdRef.current ?? user?.id ?? null;
      if (!actorId) return;
      const plan = planBatchCartAddMutations(
        latestCartRef.current,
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
        ? await storefrontApi.changeCartBatch(plan.mutations, null, idempotencyKey)
        : await storefrontApi.addItemsToCart(
            plan.mutations.map((m) => ({
              listingId: m.listingId,
              quantity: m.delta ?? 0,
            })),
            idempotencyKey,
          );
      if (activeUserIdRef.current !== actorId) return;
      cartEpoch.nextEpoch();
      latestCartRef.current = updated;
      setCartState((prev) => ({ ...prev, cart: updated }));
      onNotify(
        plan.mutations.length > 1
          ? `已将 ${plan.mutations.length} 款规格（共 ${plan.totalAdded} 件）加入进货单`
          : "已加入进货单",
        "success",
      );
    },
    [activeUserIdRef, cartEpoch, lookupCatalogRuleMeta, onNotify, user?.id],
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
        const plan = planQuickAddToCart(latestCartRef.current, item, sellability);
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
          cartEpoch.nextEpoch();
          latestCartRef.current = updated;
          setCartState((prev) => ({ ...prev, cart: updated }));
          onNotify(`已将 ${plan.addedQty}${unit} 加入进货单`, "success");
        } catch (cause) {
          if (activeUserIdRef.current !== actorId) return;
          if (isListingUnavailableError(cause)) handleListingUnavailable(item.id);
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
    [activeUserIdRef, cartEpoch, handleListingUnavailable, onNotify, requireLogin, user],
  );

  const handleReorder = useCallback(
    async (entries: Array<{ listingId: string; quantity: number }>) => {
      const actorId = activeUserIdRef.current ?? user?.id ?? null;
      if (!actorId) return;
      const plan = planBatchCartAddMutations(
        latestCartRef.current,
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
      cartEpoch.nextEpoch();
      latestCartRef.current = updated;
      setCartState((prev) => ({ ...prev, cart: updated }));
      onOpenCartDrawer();
      onNotify("订单商品已重新加入进货单", "success");
    },
    [activeUserIdRef, cartEpoch, lookupCatalogRuleMeta, onNotify, onOpenCartDrawer, user?.id],
  );

  const cartItemCount = useMemo(
    () => (cartState.cart ? cartState.cart.items.length : 0),
    [cartState.cart],
  );

  return {
    categories: catalog.categories,
    allItems: catalog.allItems,
    catalogLoading: catalog.loading,
    catalogError: catalog.error,
    cart: cartState.cart,
    cartLoading: cartState.loading,
    cartItemCount,
    buyerStats,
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
