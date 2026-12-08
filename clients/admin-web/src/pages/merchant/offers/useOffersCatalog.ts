import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../../services/api";
import type { Product, ToastMessage } from "../../../types";
import type { InventorySnapshot } from "../api/merchantListingApi";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "../merchantApi";
import {
  loadMerchantWholesaleCatalog,
  type MerchantWholesaleDetail,
} from "../api/merchantWholesaleApi";
import {
  appendUniqueOffers,
  hasOfferInventoryAccess,
  isDropshipOffer,
  mergeWholesaleCatalogItems,
  prependUniqueOffers,
  resolveOfferDetail,
} from "./offersCatalogModel";
import { useOffersReferenceData } from "./useOffersReferenceData";

export interface CatalogSnapshotState {
  liveItems: Product[];
  catalogLoaded: boolean;
  catalogLoading: boolean;
  nextCursor: string | null;
  loadError: QueryErrorInfo | null;
  offerDetails: Map<string, MerchantWholesaleDetail>;
  inventoryKnownIds: Set<string>;
}

const createInitialCatalogState = (): CatalogSnapshotState => ({
  liveItems: [],
  catalogLoaded: false,
  catalogLoading: api.isLive(),
  nextCursor: null,
  loadError: null,
  offerDetails: new Map(),
  inventoryKnownIds: new Set(),
});

export interface UseOffersCatalogParams {
  products: Product[];
  effectiveMerchantId: string;
  merchantName?: string;
  merchantState?: string;
  canReadInventory: boolean;
  onProductsChange: (products: Product[]) => void;
  onRefreshProducts?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 管理批发商品目录拉取、游标加载更多与本地商品快照同步。 */
export function useOffersCatalog({
  products,
  effectiveMerchantId,
  merchantName,
  merchantState,
  canReadInventory,
  onProductsChange,
  onRefreshProducts,
  onNotify,
}: UseOffersCatalogParams) {
  const [catalog, setCatalog] = useState<CatalogSnapshotState>(
    createInitialCatalogState,
  );
  const [loadingMore, setLoadingMore] = useState(false);

  const reference = useOffersReferenceData({
    effectiveMerchantId,
    merchantName,
    merchantState,
    onNotify,
  });

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } =
    useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setCatalog(createInitialCatalogState());
  }, [effectiveMerchantId]);

  const reloadCatalog = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) {
      setCatalog((prev) => ({ ...prev, catalogLoading: false }));
      return;
    }
    const { epoch, signal } = nextEpoch();
    setCatalog((prev) => ({ ...prev, catalogLoading: true, loadError: null }));
    try {
      const next = await loadMerchantWholesaleCatalog(effectiveMerchantId, {
        canReadInventory,
        fallbackMerchantName: merchantName,
        signal,
      });
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      setCatalog({
        liveItems: next.items,
        offerDetails: next.details,
        inventoryKnownIds: next.inventoryKnownIds,
        nextCursor: next.nextCursor,
        catalogLoaded: true,
        catalogLoading: false,
        loadError: null,
      });
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setCatalog((prev) => ({
        ...prev,
        liveItems: [],
        nextCursor: null,
        catalogLoaded: false,
        catalogLoading: false,
        loadError: classifyQueryError(
          cause,
          "加载批发商品与库存数据失败，请检查网络后重试",
        ),
      }));
    } finally {
      if (isCurrent(epoch)) {
        setCatalog((prev) =>
          prev.catalogLoading ? { ...prev, catalogLoading: false } : prev,
        );
      }
    }
  }, [
    effectiveMerchantId,
    canReadInventory,
    merchantName,
    nextEpoch,
    isCurrent,
    resetLoadMore,
  ]);

  useEffect(() => {
    void reloadCatalog();
  }, [reloadCatalog]);

  const handleLoadMore = useCallback(() => {
    if (!catalog.nextCursor || catalog.catalogLoading || !effectiveMerchantId) {
      return;
    }
    const activeMerchant = effectiveMerchantId;
    const cursor = catalog.nextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const more = await loadMerchantWholesaleCatalog(activeMerchant, {
          canReadInventory,
          cursor,
          fallbackMerchantName: merchantName,
          signal,
        });
        if (!isLoadMoreCurrent()) return;
        setCatalog((prev) => {
          const mergedDetails = new Map(prev.offerDetails);
          for (const [k, v] of more.details.entries()) mergedDetails.set(k, v);
          const mergedKnownIds = new Set(prev.inventoryKnownIds);
          for (const id of more.inventoryKnownIds) mergedKnownIds.add(id);
          return {
            ...prev,
            liveItems: appendUniqueOffers(prev.liveItems, more.items),
            offerDetails: mergedDetails,
            inventoryKnownIds: mergedKnownIds,
            nextCursor: more.nextCursor,
          };
        });
      },
      (cause) =>
        onNotify(formatMerchantError(cause, "加载更多批发商品失败"), "warning"),
    );
  }, [
    catalog.nextCursor,
    catalog.catalogLoading,
    effectiveMerchantId,
    runLoadMore,
    canReadInventory,
    merchantName,
    onNotify,
  ]);

  const wholesale = useMemo(
    () =>
      mergeWholesaleCatalogItems(products, catalog.liveItems, {
        isLive: api.isLive(),
        catalogLoaded: catalog.catalogLoaded,
      }),
    [products, catalog.catalogLoaded, catalog.liveItems],
  );

  const resolveDetail = useCallback(
    (product: Product): MerchantWholesaleDetail | undefined =>
      resolveOfferDetail(catalog.offerDetails, product),
    [catalog.offerDetails],
  );

  const hasProductInventoryAccess = useCallback(
    (product: Product): boolean =>
      hasOfferInventoryAccess(product, {
        canReadInventory,
        isLive: api.isLive(),
        inventoryKnownIds: catalog.inventoryKnownIds,
      }),
    [canReadInventory, catalog.inventoryKnownIds],
  );

  const isDropshipProduct = useCallback(
    (product: Product): boolean =>
      isDropshipOffer(product, resolveDetail(product)),
    [resolveDetail],
  );

  const mapLiveItems = useCallback(
    (mapper: (items: Product[]) => Product[]) => {
      setCatalog((prev) => ({ ...prev, liveItems: mapper(prev.liveItems) }));
    },
    [],
  );

  const updateProduct = useCallback(
    (updated: Product) => {
      mapLiveItems((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
      onProductsChange(
        products.map((product) =>
          product.id === updated.id ? updated : product,
        ),
      );
    },
    [mapLiveItems, products, onProductsChange],
  );

  const appendCreatedOffers = useCallback(
    (
      createdPairs: Array<{
        product: Product;
        detail: MerchantWholesaleDetail;
      }>,
    ) => {
      if (createdPairs.length === 0) return;
      const newProducts = createdPairs.map((pair) => pair.product);
      setCatalog((prev) => {
        const nextDetails = new Map(prev.offerDetails);
        for (const { detail } of createdPairs) {
          nextDetails.set(detail.id, detail);
        }
        const nextKnownIds = canReadInventory
          ? new Set(prev.inventoryKnownIds)
          : prev.inventoryKnownIds;
        if (canReadInventory) {
          for (const { product, detail } of createdPairs) {
            nextKnownIds.add(product.id);
            nextKnownIds.add(detail.id);
          }
        }
        return {
          ...prev,
          offerDetails: nextDetails,
          inventoryKnownIds: nextKnownIds,
          liveItems: prependUniqueOffers(prev.liveItems, newProducts),
        };
      });
      const existingIds = new Set(products.map((item) => item.id));
      const uniqueForParent = newProducts.filter(
        (item) => !existingIds.has(item.id),
      );
      if (uniqueForParent.length > 0) {
        onProductsChange([...uniqueForParent, ...products]);
      }
    },
    [canReadInventory, onProductsChange, products],
  );

  const recordInventoryAdjusted = useCallback(
    async (target: Product, snap: InventorySnapshot) => {
      setCatalog((prev) => ({
        ...prev,
        inventoryKnownIds: new Set(prev.inventoryKnownIds).add(target.id),
      }));
      updateProduct({
        ...target,
        stock: Math.max(0, snap.onHand - snap.reserved),
        sold: snap.sold,
        inventoryVersion: snap.version,
        updatedAt: "刚刚",
      });
      await onRefreshProducts?.();
      onNotify("批发商品库存已实时更新", "success");
    },
    [updateProduct, onRefreshProducts, onNotify],
  );

  const recordOfferSaved = useCallback(
    (updated: Product, updatedDetail?: MerchantWholesaleDetail) => {
      if (updatedDetail) {
        setCatalog((prev) => {
          const nextDetails = new Map(prev.offerDetails);
          nextDetails.set(updatedDetail.id, updatedDetail);
          return { ...prev, offerDetails: nextDetails };
        });
      }
      updateProduct(updated);
      void reloadCatalog();
      void onRefreshProducts?.();
    },
    [updateProduct, reloadCatalog, onRefreshProducts],
  );

  return {
    ...reference,
    wholesale,
    catalogLoading: catalog.catalogLoading,
    loadingMore,
    nextCursor: catalog.nextCursor,
    loadError: catalog.loadError,
    offerDetails: catalog.offerDetails,
    reloadCatalog,
    handleLoadMore,
    resolveDetail,
    hasProductInventoryAccess,
    isDropshipProduct,
    mapLiveItems,
    updateProduct,
    appendCreatedOffers,
    recordInventoryAdjusted,
    recordOfferSaved,
  };
}
