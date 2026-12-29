import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Key,
} from "react";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import {
  ANONYMOUS_ACCESS,
  canSeeSection,
  hasPermission,
  resolveMerchantActionPolicy,
  type AccessContext,
} from "../../domain/accessControl";
import {
  flattenMerchantWholesalePages,
  formatMerchantClientError,
  useMerchantMixedPoliciesQuery,
  useMerchantSceneCategoriesQuery,
  useMerchantStorefrontQuery,
  useMerchantSuppliersQuery,
  useMerchantWholesaleCatalogQuery,
  type MerchantWholesaleDetail,
} from "../../queries/merchantQueries";
import type {
  Product,
  ProductStatus,
  SearchSeed,
  ToastMessage,
} from "../../types";
import { registerCategoryLabels } from "../../utils/format";
import { OffersActionModals } from "./offers/OffersActionModals";
import { OffersCatalogTable } from "./offers/OffersCatalogTable";
import {
  OffersToolbarAndKpi,
  type OffersKpiCardItem,
} from "./offers/OffersToolbarAndKpi";
import {
  OFFERS_SEARCH_MAX_LENGTH,
  computeOfferStatusCounts,
  type QuoteTab,
} from "./offers/offerHelpers";
import {
  ALL_CATEGORIES_FILTER,
  ALL_STOCK_SOURCES_FILTER,
  CLOSED_OFFERS_OVERLAY,
  INITIAL_OFFERS_FILTERS,
  buildWholesaleCloneSeed,
  extractOfferCategories,
  filterWholesaleOffers,
  mergeWholesaleCatalogItems,
  resolveOfferDetail,
  selectBatchSuspendTargets,
  type OffersFilterState,
  type OffersOverlayState,
} from "./offers/offersCatalogModel";
import { useOffersCatalogActions } from "./offers/useOffersCatalogActions";

export { formatWholesalePriceRange } from "./offers/OffersCatalogTable";

export interface OffersPageProps {
  liveUserId?: string;
  products?: Product[];
  merchantId?: string;
  merchantName?: string;
  merchantState?: string;
  isSelfOperated?: boolean;
  searchSeed?: SearchSeed | null;
  access?: AccessContext;
  onProductsChange?: (products: Product[]) => void;
  onRefreshProducts?: () => Promise<void> | void;
  onStatus?: (
    product: Product,
    status: ProductStatus,
    options?: { silent?: boolean },
  ) => Promise<boolean | void> | boolean | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家工作台“商品与报价”主页面（ConsoleTableCard + Ant Design v6 Table/Tabs/Drawer/Form.List + TanStack Query）：
 * 完整保留多档阶梯价、同店混批规则抽屉、同款多规格发布、快捷调库存、上下架与重新提审。
 */
export function OffersPage({
  liveUserId,
  products: propProducts = [],
  merchantId,
  merchantName,
  merchantState,
  isSelfOperated,
  searchSeed,
  access = ANONYMOUS_ACCESS,
  onRefreshProducts,
  onNotify,
}: OffersPageProps) {
  const [filters, setFilters] = useState<OffersFilterState>(
    INITIAL_OFFERS_FILTERS,
  );
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [overlay, setOverlay] = useState<OffersOverlayState>(
    CLOSED_OFFERS_OVERLAY,
  );
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [batchRepriceOpen, setBatchRepriceOpen] = useState(false);
  const [batchRepriceBusy, setBatchRepriceBusy] = useState(false);
  const lastSearchSeedSeqRef = useRef<number | null>(null);

  const effectiveMerchantId =
    merchantId || propProducts[0]?.merchantId || "";
  const policy = resolveMerchantActionPolicy(access, merchantState);
  const canCreate = hasPermission(access, "merchant.wholesale.create");
  const canEdit = hasPermission(access, "merchant.wholesale.edit");
  const canAdjustStock = hasPermission(access, "merchant.inventory.adjust");
  const canReadInventory = canSeeSection("merchant", "inventory", access);
  const isMerchantActive = policy.isMerchantActive;
  const canCreateEffective = policy.canCreateWholesale;
  const canEditEffective = policy.canEditWholesale;
  const canSuspendEffective = policy.canSuspendWholesale;
  const canAdjustStockEffective = policy.canAdjustInventory;
  const inactiveShopReason = "当前店铺非营业状态，暂不可执行写操作";

  useEffect(() => {
    setSelectedRowKeys([]);
    setOverlay(CLOSED_OFFERS_OVERLAY);
    setBulkImportOpen(false);
    setFilters((prev) => ({ ...prev, page: 1 }));
  }, [effectiveMerchantId]);

  useEffect(() => {
    if (!searchSeed) return;
    if (
      searchSeed.section !== "products" &&
      searchSeed.section !== "wholesale"
    ) {
      return;
    }
    if (lastSearchSeedSeqRef.current === searchSeed.seq) return;
    lastSearchSeedSeqRef.current = searchSeed.seq;
    setSelectedRowKeys([]);
    setFilters({
      tab: "all",
      query: searchSeed.keyword.slice(0, OFFERS_SEARCH_MAX_LENGTH),
      categoryFilter: ALL_CATEGORIES_FILTER,
      stockFilter: ALL_STOCK_SOURCES_FILTER,
      page: 1,
    });
  }, [searchSeed]);

  const catalogQuery = useMerchantWholesaleCatalogQuery(
    liveUserId,
    effectiveMerchantId,
    {
      canReadInventory,
      fallbackMerchantName: merchantName,
    },
  );
  const categoriesQuery = useMerchantSceneCategoriesQuery(
    liveUserId,
    effectiveMerchantId,
    "WHOLESALE",
  );
  useEffect(() => {
    if (categoriesQuery.data?.length) {
      registerCategoryLabels(categoriesQuery.data);
    }
  }, [categoriesQuery.data]);
  const storefrontQuery = useMerchantStorefrontQuery(
    liveUserId,
    effectiveMerchantId,
    {
      merchantState,
      fallbackName: merchantName,
    },
  );
  const suppliersQuery = useMerchantSuppliersQuery(
    liveUserId,
    effectiveMerchantId,
  );
  const mixedPoliciesQuery = useMerchantMixedPoliciesQuery(
    liveUserId,
    effectiveMerchantId,
  );

  const effectiveSelfOperated = Boolean(
    isSelfOperated || storefrontQuery.data?.sellerType === "SELF_OPERATED",
  );

  const {
    items: liveItems,
    details: offerDetails,
    inventoryKnownIds,
  } = useMemo(
    () => flattenMerchantWholesalePages(catalogQuery.data?.pages),
    [catalogQuery.data?.pages],
  );

  const wholesale = useMemo(
    () =>
      mergeWholesaleCatalogItems(propProducts, liveItems, {
        catalogLoaded: catalogQuery.isSuccess,
      }),
    [catalogQuery.isSuccess, liveItems, propProducts],
  );

  const categoryOptions = useMemo(
    () => categoriesQuery.data ?? [],
    [categoriesQuery.data],
  );
  const approvedCategories = useMemo(
    () => storefrontQuery.data?.categories ?? [],
    [storefrontQuery.data?.categories],
  );
  const suppliers = useMemo(
    () => suppliersQuery.data ?? [],
    [suppliersQuery.data],
  );
  const mixedPolicies = useMemo(
    () => mixedPoliciesQuery.data ?? [],
    [mixedPoliciesQuery.data],
  );

  const categoryLabelMap = useMemo(
    () => new Map(categoryOptions.map((item) => [item.code, item.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const resolveDetail = useCallback(
    (product: Product): MerchantWholesaleDetail | undefined =>
      resolveOfferDetail(offerDetails, product),
    [offerDetails],
  );

  const counts = useMemo(
    () => computeOfferStatusCounts(wholesale),
    [wholesale],
  );
  const categories = useMemo(
    () => extractOfferCategories(wholesale),
    [wholesale],
  );

  const filtered = useMemo(
    () =>
      filterWholesaleOffers(wholesale, filters, {
        offerDetails,
        categoryLabelMap,
        supplierNameMap,
      }),
    [categoryLabelMap, filters, offerDetails, supplierNameMap, wholesale],
  );

  const selectedIdSet = useMemo(
    () => new Set(selectedRowKeys.map(String)),
    [selectedRowKeys],
  );

  const batchSuspendTargets = useMemo(
    () => selectBatchSuspendTargets(wholesale, selectedIdSet),
    [selectedIdSet, wholesale],
  );

  const {
    handleArchiveOne,
    handleSuspendOne,
    handleResubmitOne,
    handleBatchAction,
    suspendPending,
    resubmitPending,
    archivePending,
    batchPending,
  } = useOffersCatalogActions({
    liveUserId,
    effectiveMerchantId,
    wholesale,
    selectedIdSet,
    canEdit,
    canSuspendEffective,
    isMerchantActive,
    inactiveShopReason,
    setSelectedRowKeys,
    onRefreshProducts,
    onNotify,
  });

  const handleRefresh = useCallback(() => {
    void catalogQuery.refetch();
    void mixedPoliciesQuery.refetch();
    void onRefreshProducts?.();
  }, [catalogQuery, mixedPoliciesQuery, onRefreshProducts]);

  const handleSelectTab = useCallback((tab: QuoteTab) => {
    setSelectedRowKeys([]);
    setFilters((prev) => ({ ...prev, tab, page: 1 }));
  }, []);

  const handleQueryChange = useCallback((query: string) => {
    setSelectedRowKeys([]);
    setFilters((prev) => ({
      ...prev,
      query,
      page: 1,
    }));
  }, []);

  const handleCategoryChange = useCallback((categoryFilter: string) => {
    setSelectedRowKeys([]);
    setFilters((prev) => ({
      ...prev,
      categoryFilter,
      page: 1,
    }));
  }, []);

  const handleStockFilterChange = useCallback((stockFilter: string) => {
    setSelectedRowKeys([]);
    setFilters((prev) => ({
      ...prev,
      stockFilter,
      page: 1,
    }));
  }, []);

  const handleResetFilters = useCallback(() => {
    setSelectedRowKeys([]);
    setFilters((prev) => ({
      ...prev,
      query: "",
      categoryFilter: ALL_CATEGORIES_FILTER,
      stockFilter: ALL_STOCK_SOURCES_FILTER,
      page: 1,
    }));
  }, []);

  const openCloneVariant = useCallback(
    (product: Product) => {
      setOverlay({
        kind: "creating",
        seed: buildWholesaleCloneSeed(product, resolveDetail(product)),
      });
    },
    [resolveDetail],
  );

  const openEditor = useCallback((product: Product) => {
    setOverlay({
      kind: "editor",
      product,
      initialTab: "pricing",
    });
  }, []);

  const openStock = useCallback((product: Product) => {
    setOverlay({ kind: "stock", product });
  }, []);

  const hasMore = Boolean(catalogQuery.hasNextPage);
  const matchingOffersSeed =
    searchSeed &&
    (searchSeed.section === "products" || searchSeed.section === "wholesale")
      ? {
          seq: searchSeed.seq,
          keyword: searchSeed.keyword.slice(0, OFFERS_SEARCH_MAX_LENGTH),
        }
      : null;
  const {
    loading: autoSearchingOffers,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed: matchingOffersSeed,
    currentQuery: filters.query,
    matchedCount: filtered.length,
    initialLoaded: !catalogQuery.isPending,
    hasNextPage: Boolean(catalogQuery.hasNextPage),
    isFetchingNextPage: catalogQuery.isFetchingNextPage,
    isError: catalogQuery.isError,
    fetchNextPage: catalogQuery.fetchNextPage,
  });

  const kpiCards: ReadonlyArray<OffersKpiCardItem> = [
    {
      tab: "all",
      label: "全部商品",
      value: catalogQuery.isError ? "—" : counts.all,
    },
    {
      tab: "published",
      label: "在售中",
      value: catalogQuery.isError ? "—" : counts.published,
    },
    {
      tab: "suspended",
      label: "已下架",
      value: catalogQuery.isError ? "—" : counts.suspended,
    },
    {
      tab: "pending",
      label: "待审核",
      value: catalogQuery.isError ? "—" : counts.pending,
    },
    {
      tab: "abnormal",
      label: "驳回 / 需处理",
      value: catalogQuery.isError ? "—" : counts.abnormal,
    },
  ];

  return (
    <div className="space-y-4">
      <OffersToolbarAndKpi
        isRefreshing={catalogQuery.isFetching}
        canCreate={canCreate}
        canCreateEffective={canCreateEffective}
        isMerchantActive={isMerchantActive}
        mixedPoliciesCount={mixedPolicies.length}
        kpiCards={kpiCards}
        activeTab={filters.tab}
        hasMore={hasMore}
        hasError={catalogQuery.isError}
        totalLoadedCount={counts.all}
        isFetchingNextPage={catalogQuery.isFetchingNextPage}
        onRefresh={handleRefresh}
        onOpenMixed={() => setOverlay({ kind: "mixed" })}
        onOpenBulkImport={() => setBulkImportOpen(true)}
        onOpenCreate={() => setOverlay({ kind: "creating" })}
        onSelectTab={handleSelectTab}
        onLoadMore={() => void catalogQuery.fetchNextPage()}
      />

      <OffersCatalogTable
        wholesale={wholesale}
        filtered={filtered}
        filters={filters}
        counts={counts}
        categories={categories}
        categoryLabelMap={categoryLabelMap}
        supplierNameMap={supplierNameMap}
        inventoryKnownIds={inventoryKnownIds}
        selectedRowKeys={selectedRowKeys}
        batchSuspendTargetsCount={batchSuspendTargets.length}
        canCreateEffective={canCreateEffective}
        canEdit={canEdit}
        canEditEffective={canEditEffective}
        canAdjustStock={canAdjustStock}
        canAdjustStockEffective={canAdjustStockEffective}
        canReadInventory={canReadInventory}
        canSuspendEffective={canSuspendEffective}
        isMerchantActive={isMerchantActive}
        inactiveShopReason={inactiveShopReason}
        suspendPending={suspendPending}
        resubmitPending={resubmitPending}
        archivePending={archivePending}
        batchPending={batchPending}
        batchRepriceBusy={batchRepriceBusy}
        hasMore={hasMore}
        isCatalogError={catalogQuery.isError}
        catalogErrorMessage={formatMerchantClientError(
          catalogQuery.error,
          "请检查网络连接后重试",
        )}
        isLoading={
          (catalogQuery.isPending && propProducts.length === 0) ||
          autoSearchingOffers
        }
        isFetchingNextPage={catalogQuery.isFetchingNextPage}
        autoSearchLimitReached={autoSearchLimitReached}
        autoSearchMaxPages={autoSearchMaxPages}
        resolveDetail={resolveDetail}
        onSelectTab={handleSelectTab}
        onQueryChange={handleQueryChange}
        onCategoryChange={handleCategoryChange}
        onStockFilterChange={handleStockFilterChange}
        onResetFilters={handleResetFilters}
        onSelectionChange={setSelectedRowKeys}
        onPageChange={(nextPage) =>
          setFilters((prev) => ({ ...prev, page: nextPage }))
        }
        onRefresh={handleRefresh}
        onLoadMore={() => void catalogQuery.fetchNextPage()}
        onOpenEditor={openEditor}
        onOpenStock={openStock}
        onCloneVariant={openCloneVariant}
        onSuspendOne={(product) => void handleSuspendOne(product)}
        onResubmitOne={(product) => void handleResubmitOne(product)}
        onArchiveOne={(product) => void handleArchiveOne(product)}
        onOpenBatchReprice={() => setBatchRepriceOpen(true)}
        onBatchAction={(action) => void handleBatchAction(action)}
      />

      <OffersActionModals
        liveUserId={liveUserId}
        merchantId={effectiveMerchantId}
        merchantName={merchantName}
        propFirstMerchantName={propProducts[0]?.merchantName}
        overlay={overlay}
        bulkImportOpen={bulkImportOpen}
        batchRepriceOpen={batchRepriceOpen}
        batchRepriceBusy={batchRepriceBusy}
        selectedRowKeys={selectedRowKeys}
        wholesale={wholesale}
        categoryOptions={categoryOptions}
        approvedCategories={approvedCategories}
        suppliers={suppliers}
        mixedPolicies={mixedPolicies}
        offerDetails={offerDetails}
        categoryLabelMap={categoryLabelMap}
        inventoryKnownIds={inventoryKnownIds}
        hasMore={hasMore}
        canCreate={canCreate}
        canCreateEffective={canCreateEffective}
        canEdit={canEdit}
        canEditEffective={canEditEffective}
        canAdjustStock={canAdjustStock}
        canAdjustStockEffective={canAdjustStockEffective}
        canReadInventory={canReadInventory}
        isMerchantActive={isMerchantActive}
        effectiveSelfOperated={effectiveSelfOperated}
        resolveDetail={resolveDetail}
        onSetOverlay={setOverlay}
        onCloseOverlay={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
        onCloseBulkImport={() => setBulkImportOpen(false)}
        onCloseBatchReprice={() => setBatchRepriceOpen(false)}
        onBatchRepriceBusyChange={setBatchRepriceBusy}
        onClearSelection={() => setSelectedRowKeys([])}
        onResetToAllFirstPage={() =>
          setFilters((prev) => ({ ...prev, tab: "all", page: 1 }))
        }
        onRefreshAll={async () => {
          handleRefresh();
        }}
        onRefreshProducts={onRefreshProducts}
        onCloneVariant={openCloneVariant}
        onResubmitOne={handleResubmitOne}
        onNotify={onNotify}
      />
    </div>
  );
}
