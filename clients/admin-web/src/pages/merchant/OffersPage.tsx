import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  canSeeSection,
  hasPermission,
} from "../../domain/accessControl";
import { api } from "../../services/api";
import type { Product, ProductStatus, ToastMessage } from "../../types";
import { type QuoteTab, computeOfferStatusCounts } from "./offers/offerHelpers";
import {
  ALL_CATEGORIES_FILTER,
  ALL_STOCK_SOURCES_FILTER,
  CLOSED_OFFERS_OVERLAY,
  INITIAL_OFFERS_FILTERS,
  OFFERS_PAGE_SIZE,
  type OffersFilterState,
  type OffersOverlayState,
  buildWholesaleCloneSeed,
  extractOfferCategories,
  filterWholesaleOffers,
  paginateOffers,
} from "./offers/offersCatalogModel";
import { OffersDrawersHost } from "./offers/OffersDrawersHost";
import { OffersTableSection } from "./offers/OffersTableSection";
import { OffersToolbarSection } from "./offers/OffersToolbarSection";
import { useOffersActions } from "./offers/useOffersActions";
import { useOffersCatalog } from "./offers/useOffersCatalog";

export interface OffersPageProps {
  products: Product[];
  merchantId?: string;
  merchantName?: string;
  merchantState?: string;
  access?: AccessContext;
  loading?: boolean;
  onProductsChange: (products: Product[]) => void;
  onRefreshProducts?: () => Promise<void> | void;
  onStatus: (
    product: Product,
    status: ProductStatus,
  ) => Promise<boolean | void> | boolean | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 商家工作台“商品与报价”瘦入口协调组件。 */
export function OffersPage({
  products,
  merchantId,
  merchantName,
  merchantState,
  access = ANONYMOUS_ACCESS,
  loading = false,
  onProductsChange,
  onRefreshProducts,
  onStatus,
  onNotify,
}: OffersPageProps) {
  const [filters, setFilters] = useState<OffersFilterState>(
    INITIAL_OFFERS_FILTERS,
  );
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [overlay, setOverlay] = useState<OffersOverlayState>(
    CLOSED_OFFERS_OVERLAY,
  );

  const effectiveMerchantId =
    merchantId || products[0]?.merchantId || "m-001";
  const canCreate = hasPermission(access, "merchant.wholesale.create");
  const canEdit = hasPermission(access, "merchant.wholesale.edit");
  const canAdjustStock = hasPermission(access, "merchant.inventory.adjust");
  const canReadInventory = canSeeSection("merchant", "inventory", access);
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  useEffect(() => {
    setSelected(new Set());
    setOverlay(CLOSED_OFFERS_OVERLAY);
    setFilters((prev) => ({ ...prev, page: 1 }));
  }, [effectiveMerchantId]);

  const catalog = useOffersCatalog({
    products,
    effectiveMerchantId,
    merchantName,
    merchantState,
    canReadInventory,
    onProductsChange,
    onRefreshProducts,
    onNotify,
  });

  const actions = useOffersActions({
    products,
    wholesale: catalog.wholesale,
    canEdit,
    mapLiveItems: catalog.mapLiveItems,
    updateProduct: catalog.updateProduct,
    onProductsChange,
    onRefreshProducts,
    onStatus,
    onNotify,
  });

  const counts = useMemo(
    () => computeOfferStatusCounts(catalog.wholesale),
    [catalog.wholesale],
  );
  const categories = useMemo(
    () => extractOfferCategories(catalog.wholesale),
    [catalog.wholesale],
  );
  const filtered = useMemo(
    () =>
      filterWholesaleOffers(catalog.wholesale, filters, {
        offerDetails: catalog.offerDetails,
        categoryLabelMap: catalog.categoryLabelMap,
        supplierNameMap: catalog.supplierNameMap,
      }),
    [
      catalog.wholesale,
      filters,
      catalog.offerDetails,
      catalog.categoryLabelMap,
      catalog.supplierNameMap,
    ],
  );

  const { pages, currentPage, pageRows, visibleIds } = useMemo(
    () => paginateOffers(filtered, filters.page, OFFERS_PAGE_SIZE),
    [filtered, filters.page],
  );
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  const handleSelectTab = useCallback((tab: QuoteTab) => {
    setFilters((prev) => ({ ...prev, tab, page: 1 }));
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters((prev) => ({
      ...prev,
      query: "",
      categoryFilter: ALL_CATEGORIES_FILTER,
      stockFilter: ALL_STOCK_SOURCES_FILTER,
      page: 1,
    }));
  }, []);

  const toggleAll = useCallback(() => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  }, [allVisibleSelected, visibleIds]);

  const toggleOne = useCallback((id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearSelected = useCallback(() => setSelected(new Set()), []);
  const closeOverlay = useCallback(() => setOverlay(CLOSED_OFFERS_OVERLAY), []);

  const openCloneVariant = useCallback(
    (product: Product) => {
      setOverlay({
        kind: "creating",
        seed: buildWholesaleCloneSeed(product, catalog.resolveDetail(product)),
      });
    },
    [catalog],
  );

  const handleCreateCompleted = useCallback(
    async (count: number, usedBatchMode: boolean, hadSeed: boolean) => {
      setOverlay(CLOSED_OFFERS_OVERLAY);
      setFilters((prev) => ({ ...prev, tab: "all" }));
      await catalog.reloadCatalog();
      await onRefreshProducts?.();
      onNotify(
        usedBatchMode
          ? `已批量发布 ${count} 个同款多规格商品并提交平台审核`
          : hadSeed
            ? "同款新规格已发布并提交审核"
            : "批发商品已创建并提交平台审核",
        "success",
      );
    },
    [catalog, onRefreshProducts, onNotify],
  );

  const isTableLoading = api.isLive() ? catalog.catalogLoading : loading;

  return (
    <div className="supplier-list-page offers-page">
      <OffersToolbarSection
        tab={filters.tab}
        query={filters.query}
        categoryFilter={filters.categoryFilter}
        stockFilter={filters.stockFilter}
        categories={categories}
        categoryLabelMap={catalog.categoryLabelMap}
        counts={counts}
        loadError={catalog.loadError}
        isTableLoading={isTableLoading}
        mixedPoliciesCount={catalog.mixedPolicies.length}
        canCreate={canCreate}
        isMerchantActive={isMerchantActive}
        onRefresh={() => void catalog.reloadCatalog()}
        onOpenMixedDrawer={() => setOverlay({ kind: "mixed" })}
        onOpenCreateDrawer={() => setOverlay({ kind: "creating" })}
        onSelectTab={handleSelectTab}
        onQueryChange={(query) =>
          setFilters((prev) => ({ ...prev, query, page: 1 }))
        }
        onCategoryFilterChange={(categoryFilter) =>
          setFilters((prev) => ({ ...prev, categoryFilter, page: 1 }))
        }
        onStockFilterChange={(stockFilter) =>
          setFilters((prev) => ({ ...prev, stockFilter, page: 1 }))
        }
        onResetFilters={handleResetFilters}
      />

      <OffersTableSection
        tab={filters.tab}
        counts={counts}
        loadError={catalog.loadError}
        isTableLoading={isTableLoading}
        pageRows={pageRows}
        filteredCount={filtered.length}
        selected={selected}
        allVisibleSelected={allVisibleSelected}
        pages={pages}
        currentPage={currentPage}
        nextCursor={catalog.nextCursor}
        loadingMore={catalog.loadingMore}
        batchBusy={actions.batchBusy}
        resubmittingId={actions.resubmittingId}
        canCreate={canCreate}
        canEdit={canEdit}
        canAdjustStock={canAdjustStock}
        canReadInventory={canReadInventory}
        isMerchantActive={isMerchantActive}
        categoryLabelMap={catalog.categoryLabelMap}
        supplierNameMap={catalog.supplierNameMap}
        resolveDetail={catalog.resolveDetail}
        isDropshipProduct={catalog.isDropshipProduct}
        hasProductInventoryAccess={catalog.hasProductInventoryAccess}
        onSelectTab={handleSelectTab}
        onRetryLoad={() => void catalog.reloadCatalog()}
        onToggleAll={toggleAll}
        onToggleOne={toggleOne}
        onOpenEditor={(product) =>
          setOverlay({ kind: "editor", product, initialTab: "pricing" })
        }
        onOpenStockAdjust={(product) =>
          setOverlay({ kind: "stock", product })
        }
        onOpenCloneVariant={openCloneVariant}
        onSuspend={(product) =>
          void actions.handleStatusChange(product, "SUSPENDED")
        }
        onResubmit={(product) => void actions.handleResubmit(product)}
        onBatchResubmit={() => void actions.batchResubmit(selected, clearSelected)}
        onBatchSuspend={() => void actions.batchSuspend(selected, clearSelected)}
        onLoadMore={() => void catalog.handleLoadMore()}
        onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
      />

      <OffersDrawersHost
        overlay={overlay}
        effectiveMerchantId={effectiveMerchantId}
        merchantDisplayName={
          merchantName || products[0]?.merchantName || "当前商家"
        }
        categoryOptions={catalog.categoryOptions}
        approvedCategories={catalog.approvedCategories}
        suppliers={catalog.suppliers}
        mixedPolicies={catalog.mixedPolicies}
        offerDetails={catalog.offerDetails}
        categoryLabelMap={catalog.categoryLabelMap}
        canCreate={canCreate}
        canEdit={canEdit}
        canAdjustStock={canAdjustStock}
        canReadInventory={canReadInventory}
        isMerchantActive={isMerchantActive}
        resolveDetail={catalog.resolveDetail}
        hasProductInventoryAccess={catalog.hasProductInventoryAccess}
        onCloseOverlay={closeOverlay}
        onOpenMixedDrawer={() => setOverlay({ kind: "mixed" })}
        onOpenCreateWithPolicy={(policyId) =>
          setOverlay({
            kind: "creating",
            initialMode: "BATCH",
            defaultMixedGroupId: policyId,
          })
        }
        onOpenCloneVariant={openCloneVariant}
        onBatchItemCreated={(created, createdDetail) =>
          catalog.appendCreatedOffers([
            { product: created, detail: createdDetail },
          ])
        }
        onCreateCompleted={handleCreateCompleted}
        onPolicyCreated={catalog.recordMixedPolicyCreated}
        onStockAdjusted={catalog.recordInventoryAdjusted}
        onResubmit={actions.handleResubmit}
        onOfferSaved={catalog.recordOfferSaved}
        onNotify={onNotify}
      />
    </div>
  );
}
