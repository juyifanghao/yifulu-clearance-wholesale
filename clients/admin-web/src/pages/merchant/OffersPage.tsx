import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Key,
} from "react";
import type { InfiniteData } from "@tanstack/react-query";
import {
  AppstoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import {
  ANONYMOUS_ACCESS,
  canSeeSection,
  hasPermission,
  resolveMerchantActionPolicy,
  type AccessContext,
} from "../../domain/accessControl";
import { parseYuanToCents, formatMoneyYuan } from "../../domain/money";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { httpClient } from "../../services/httpClient";
import {
  flattenMerchantWholesalePages,
  formatMerchantClientError,
  merchantQueryKeys,
  useArchiveMerchantListingMutation,
  useBatchMerchantListingMutation,
  useMerchantMixedPoliciesQuery,
  useMerchantSceneCategoriesQuery,
  useMerchantStorefrontQuery,
  useMerchantSuppliersQuery,
  useMerchantWholesaleCatalogQuery,
  useResubmitMerchantListingMutation,
  useSuspendMerchantListingMutation,
  type MerchantWholesaleCatalogPage,
  type MerchantWholesaleDetail,
} from "../../queries/merchantQueries";
import type {
  Product,
  ProductStatus,
  SearchSeed,
  ToastMessage,
} from "../../types";
import { formatCategory, registerCategoryLabels } from "../../utils/format";
import { BulkListingImportDrawer } from "./BulkListingImportDrawer";
import { MixedBatchPolicyDrawer } from "./offers/MixedBatchPolicyDrawer";
import { QuoteEditor } from "./offers/QuoteEditor";
import { StockAdjustDrawer } from "./offers/StockAdjustDrawer";
import { WholesaleCreateDrawer } from "./offers/WholesaleCreateDrawer";
import {
  OFFERS_SEARCH_MAX_LENGTH,
  computeOfferStatusCounts,
  resolveOfferDisplayReason,
  type QuoteTab,
} from "./offers/offerHelpers";
import {
  ALL_CATEGORIES_FILTER,
  ALL_STOCK_SOURCES_FILTER,
  CLOSED_OFFERS_OVERLAY,
  INITIAL_OFFERS_FILTERS,
  OFFERS_PAGE_SIZE,
  STOCK_FILTER_DROPSHIP,
  STOCK_FILTER_OWN,
  applyOfferResubmitPatch,
  applyOfferStatusPatch,
  buildWholesaleCloneSeed,
  extractOfferCategories,
  filterWholesaleOffers,
  hasOfferInventoryAccess,
  isDropshipOffer,
  mergeWholesaleCatalogItems,
  resolveOfferDetail,
  retainUnresolvedSelectionKeys,
  selectBatchResubmitTargets,
  selectBatchSuspendTargets,
  type OffersFilterState,
  type OffersOverlayState,
} from "./offers/offersCatalogModel";

function formatWholesalePriceRange(product: Product): string {
  if (product.tiers && product.tiers.length > 1) {
    const prices = product.tiers.map((tier) => tier.unitPrice);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max
      ? formatMoneyYuan(min)
      : `${formatMoneyYuan(min)} ~ ${formatMoneyYuan(max)}`;
  }
  return formatMoneyYuan(product.price);
}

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
  const queryClient = useAppQueryClient();
  const [filters, setFilters] = useState<OffersFilterState>(
    INITIAL_OFFERS_FILTERS,
  );
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [overlay, setOverlay] = useState<OffersOverlayState>(
    CLOSED_OFFERS_OVERLAY,
  );
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [batchRepriceOpen, setBatchRepriceOpen] = useState(false);
  const [batchRepriceYuan, setBatchRepriceYuan] = useState("");
  const [batchRepriceBusy, setBatchRepriceBusy] = useState(false);
  const [batchRepriceError, setBatchRepriceError] = useState("");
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

  const suspendMutation = useSuspendMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const resubmitMutation = useResubmitMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const archiveMutation = useArchiveMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const batchMutation = useBatchMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const effectiveSelfOperated = Boolean(
    isSelfOperated || storefrontQuery.data?.sellerType === "SELF_OPERATED",
  );

  const handleArchiveOne = useCallback(
    async (product: Product) => {
      try {
        const outcome = await archiveMutation.submitAsync({
          listingId: product.listingId || product.id,
          reason: "商家归档清理",
        });
        if (!outcome.executed) return;
        await onRefreshProducts?.();
        onNotify("商品已归档清理，原货号（SKU）已释放可复用", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "归档失败，仅允许未出单的下架/驳回商品归档"),
          "warning",
        );
      }
    },
    [archiveMutation, onNotify, onRefreshProducts],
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

  const patchCachedCatalogStatuses = useCallback(
    (
      listingIds: ReadonlyArray<string>,
      action: "suspend" | "resubmit",
    ) => {
      if (listingIds.length === 0) return;
      const listingIdSet = new Set(listingIds);
      queryClient.setQueriesData<InfiniteData<MerchantWholesaleCatalogPage>>(
        {
          queryKey: merchantQueryKeys.wholesaleCatalogPrefix(
            liveUserId,
            effectiveMerchantId,
          ),
        },
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pages: prev.pages.map((page) => ({
              ...page,
              items: page.items.map((item) => {
                const key = item.listingId || item.id;
                if (!listingIdSet.has(key)) return item;
                return action === "suspend"
                  ? applyOfferStatusPatch(item, "SUSPENDED")
                  : applyOfferResubmitPatch(item);
              }),
            })),
          };
        },
      );
    },
    [effectiveMerchantId, liveUserId, queryClient],
  );

  const openCloneVariant = useCallback(
    (product: Product) => {
      setOverlay({
        kind: "creating",
        seed: buildWholesaleCloneSeed(product, resolveDetail(product)),
      });
    },
    [resolveDetail],
  );

  const handleSuspendOne = useCallback(
    async (product: Product, options?: { silent?: boolean }) => {
      if (!canSuspendEffective) {
        if (!options?.silent) {
          onNotify("当前岗位无商品下架权限", "warning");
        }
        return;
      }
      const listingId = product.listingId || product.id;
      try {
        const outcome = await suspendMutation.submitAsync({
          listingId,
          reason: "工作台下架",
        });
        if (!outcome.executed) return;
        patchCachedCatalogStatuses([listingId], "suspend");
        setSelectedRowKeys((prev) =>
          prev.filter((key) => String(key) !== product.id),
        );
        await onRefreshProducts?.();
        if (!options?.silent) {
          onNotify("商品已下架", "success");
        }
      } catch (cause) {
        if (!options?.silent) {
          onNotify(
            formatMerchantClientError(cause, "下架商品失败"),
            "warning",
          );
        }
      }
    },
    [
      canSuspendEffective,
      onNotify,
      onRefreshProducts,
      patchCachedCatalogStatuses,
      suspendMutation,
    ],
  );

  const handleResubmitOne = useCallback(
    async (product: Product) => {
      if (!canEdit) {
        onNotify("当前岗位无商品提审权限", "warning");
        return;
      }
      if (!isMerchantActive) {
        onNotify(inactiveShopReason, "warning");
        return;
      }
      const listingId = product.listingId || product.id;
      try {
        const outcome = await resubmitMutation.submitAsync({ listingId });
        if (!outcome.executed) return;
        patchCachedCatalogStatuses([listingId], "resubmit");
        setSelectedRowKeys((prev) =>
          prev.filter((key) => String(key) !== product.id),
        );
        await onRefreshProducts?.();
        onNotify("商品已重新提交平台审核", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "重新提审失败"),
          "warning",
        );
      }
    },
    [
      canEdit,
      inactiveShopReason,
      isMerchantActive,
      onNotify,
      onRefreshProducts,
      patchCachedCatalogStatuses,
      resubmitMutation,
    ],
  );

  const selectedIdSet = useMemo(
    () => new Set(selectedRowKeys.map(String)),
    [selectedRowKeys],
  );

  const batchSuspendTargets = useMemo(
    () => selectBatchSuspendTargets(wholesale, selectedIdSet),
    [selectedIdSet, wholesale],
  );

  const handleBatchAction = useCallback(
    async (action: "suspend" | "resubmit") => {
      if (action === "suspend") {
        if (!canSuspendEffective) {
          onNotify("当前岗位无批量操作权限", "warning");
          return;
        }
      } else {
        if (!canEdit) {
          onNotify("当前岗位无批量操作权限", "warning");
          return;
        }
        if (!isMerchantActive) {
          onNotify(inactiveShopReason, "warning");
          return;
        }
      }
      const targets =
        action === "suspend"
          ? selectBatchSuspendTargets(wholesale, selectedIdSet)
          : selectBatchResubmitTargets(wholesale, selectedIdSet);
      if (targets.length === 0) {
        onNotify(
          action === "suspend"
            ? "所选商品中没有可下架的在售商品"
            : "所选商品中没有可重新提审的已下架或驳回商品",
          "info",
        );
        return;
      }
      try {
        const outcome = await batchMutation.submitAsync({
          action,
          listingIds: targets.map((p) => p.listingId || p.id),
        });
        if (!outcome.executed) return;
        const {
          succeededCount,
          failedCount,
          succeededListingIds,
          failedItems,
        } = outcome.data;
        if (succeededCount > 0) {
          patchCachedCatalogStatuses(succeededListingIds, action);
          setSelectedRowKeys((prev) =>
            retainUnresolvedSelectionKeys(
              prev.map(String),
              targets,
              succeededListingIds,
            ),
          );
          await onRefreshProducts?.();
        }
        const firstReason = failedItems[0]?.reason;
        if (failedCount === 0) {
          onNotify(
            action === "suspend"
              ? `已批量下架 ${succeededCount} 款商品`
              : `已批量重新提审 ${succeededCount} 款商品`,
            "success",
          );
        } else if (succeededCount > 0) {
          onNotify(
            action === "suspend"
              ? `已下架 ${succeededCount} 项，失败 ${failedCount} 项${firstReason ? `（${firstReason}）` : ""}`
              : `已提交 ${succeededCount} 项，失败 ${failedCount} 项${firstReason ? `（${firstReason}）` : ""}`,
            "warning",
          );
        } else {
          onNotify(
            action === "suspend"
              ? `批量下架失败（${failedCount} 项）${firstReason ? `：${firstReason}` : "，请重试"}`
              : `批量重新提审失败（${failedCount} 项）${firstReason ? `：${firstReason}` : "，请重试"}`,
            "warning",
          );
        }
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "批量操作未完全完成，请重试"),
          "warning",
        );
      }
    },
    [
      batchMutation,
      canEdit,
      canSuspendEffective,
      inactiveShopReason,
      isMerchantActive,
      onNotify,
      onRefreshProducts,
      patchCachedCatalogStatuses,
      selectedIdSet,
      wholesale,
    ],
  );

  const columns = useMemo<NonNullable<TableProps<Product>["columns"]>>(
    () => [
      {
        title: "商品信息与货源",
        key: "product",
        width: 224,
        render: (_, product) => {
          const detail = resolveDetail(product);
          const dropship = isDropshipOffer(product, detail);
          const supplierName = detail?.supplierId
            ? (supplierNameMap.get(detail.supplierId) ?? "合作厂家")
            : "合作厂家";
          const catLabel =
            categoryLabelMap.get(product.category) ??
            formatCategory(product.category);
          return (
            <div className="flex min-w-0 items-center gap-3">
              <MerchantProductVisual product={product} />
              <div className="min-w-0 space-y-1">
                <button
                  type="button"
                  onClick={() =>
                    setOverlay({
                      kind: "editor",
                      product,
                      initialTab: "pricing",
                    })
                  }
                  className="block max-w-40 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-console font-semibold text-ink-primary hover:text-brand-merchant"
                >
                  {product.title}
                </button>
                <Space size={[4, 4]} wrap>
                  <span className="text-caption text-ink-muted">{catLabel}</span>
                  {dropship ? (
                    <Tag color="orange" variant="filled" className="m-0 text-2xs">
                      代发 · {supplierName}
                    </Tag>
                  ) : (
                    <Tag color="default" variant="filled" className="m-0 text-2xs">
                      自有仓
                    </Tag>
                  )}
                  {detail?.mixedGroupId && (
                    <Tag color="blue" variant="filled" className="m-0 text-2xs">
                      支持混批
                    </Tag>
                  )}
                </Space>
              </div>
            </div>
          );
        },
      },
      {
        title: "货号 / 规格",
        key: "sku",
        width: 128,
        render: (_, product) => {
          const catLabel =
            categoryLabelMap.get(product.category) ??
            formatCategory(product.category);
          return (
            <div className="space-y-0.5">
              <div className="text-console font-medium text-ink-primary">
                {product.skuCode || "标准款"}
              </div>
              <div className="max-w-28 truncate text-caption text-ink-muted">
                {product.specs || catLabel}
              </div>
            </div>
          );
        },
      },
      {
        title: "阶梯批发价",
        key: "price",
        width: 116,
        render: (_, product) => (
          <div className="space-y-0.5">
            <strong className="text-console font-semibold text-ink-primary">
              {formatWholesalePriceRange(product)}
            </strong>
            <div className="text-caption text-ink-muted">
              {(product.tiers?.length ?? 0) > 1
                ? `${product.tiers?.length} 档阶梯价`
                : "基准批发价"}
            </div>
          </div>
        ),
      },
      {
        title: "起批规则",
        key: "moq",
        width: 96,
        render: (_, product) => (
          <div className="space-y-0.5">
            <div className="text-console font-medium text-ink-primary">
              {product.minOrderQty ?? 1} {product.unit ?? "件"}起批
            </div>
            <div className="text-caption text-ink-muted">
              加购步长 {product.purchaseStep ?? 1}
            </div>
          </div>
        ),
      },
      {
        title: "可售库存",
        key: "stock",
        width: 96,
        render: (_, product) => {
          const showStock = hasOfferInventoryAccess(product, {
            canReadInventory,
            inventoryKnownIds,
          });
          if (!showStock) {
            return (
              <div className="space-y-0.5">
                <div className="text-console text-ink-muted">—</div>
                <div className="text-caption text-ink-muted">
                  {canReadInventory ? "库存待同步" : "无库存权限"}
                </div>
              </div>
            );
          }
          return (
            <div className="space-y-0.5">
              <strong className="text-console font-semibold text-ink-primary">
                {product.stock.toLocaleString()} {product.unit ?? "件"}
              </strong>
              <div className="text-caption text-ink-muted">
                已售 {(product.sold ?? 0).toLocaleString()}
              </div>
            </div>
          );
        },
      },
      {
        title: "状态",
        key: "status",
        width: 148,
        render: (_, product) => {
          const displayReason = resolveOfferDisplayReason(product);
          return (
            <div className="space-y-1">
              <ConsoleStatusTag domain="product" code={product.status} />
              {displayReason && (
                <div className="break-words leading-snug text-caption text-ink-muted">
                  {displayReason}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: "操作",
        key: "actions",
        align: "right",
        fixed: "right",
        width: 216,
        render: (_, product) => {
          const isArchived = product.status === "ARCHIVED";
          return (
          <Space size={4} wrap>
            <Button
              size="small"
              title={
                isArchived
                  ? "商品已归档，仅支持只读查看"
                  : !canEdit
                    ? "当前岗位无商品编辑权限，仅支持只读查看"
                    : !isMerchantActive
                      ? "当前店铺非营业状态，仅支持只读查看"
                      : undefined
              }
              onClick={() =>
                setOverlay({
                  kind: "editor",
                  product,
                  initialTab: "pricing",
                })
              }
            >
              {canEditEffective && !isArchived ? "编辑报价" : "查看报价"}
            </Button>
            {!isArchived && (
              <Button
                size="small"
                disabled={!canAdjustStockEffective}
                title={
                  !canAdjustStock
                    ? "当前岗位无库存调整权限"
                    : !isMerchantActive
                      ? inactiveShopReason
                      : undefined
                }
                onClick={() => setOverlay({ kind: "stock", product })}
              >
                调库存
              </Button>
            )}
            {canCreateEffective && !isArchived && (
              <Button
                size="small"
                onClick={() => openCloneVariant(product)}
              >
                发同款新规格
              </Button>
            )}
            {product.status === "PUBLISHED" && (
              <Popconfirm
                title="确认下架该商品？"
                description="下架后将从商城公开目录移除，后续可重新提审上架。"
                okText="确认下架"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                disabled={!canSuspendEffective || suspendMutation.isPending}
                onConfirm={() => void handleSuspendOne(product)}
              >
                <Button
                  size="small"
                  danger
                  disabled={!canSuspendEffective || suspendMutation.isPending}
                  title={
                    !canSuspendEffective ? "当前岗位无商品下架权限" : undefined
                  }
                >
                  下架
                </Button>
              </Popconfirm>
            )}
            {(product.status === "REJECTED" ||
              product.status === "SUSPENDED") && (
              <>
                <Button
                  size="small"
                  disabled={!canEditEffective || resubmitMutation.isPending}
                  title={
                    !canEdit
                      ? "当前岗位无商品提审权限"
                      : !isMerchantActive
                        ? inactiveShopReason
                        : undefined
                  }
                  onClick={() => void handleResubmitOne(product)}
                >
                  重新提审
                </Button>
                {(product.sold ?? 0) === 0 && (
                  <Popconfirm
                    title="确认归档清理该商品？"
                    description="归档后将从在售/草稿列表隐藏，并立即释放原货号（SKU）可供复用。"
                    okText="确认归档"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    disabled={!canEditEffective || archiveMutation.isPending}
                    onConfirm={() => void handleArchiveOne(product)}
                  >
                    <Button
                      size="small"
                      disabled={!canEditEffective || archiveMutation.isPending}
                    >
                      归档清理
                    </Button>
                  </Popconfirm>
                )}
              </>
            )}
          </Space>
          );
        },
      },
    ],
    [
      archiveMutation.isPending,
      canAdjustStock,
      canAdjustStockEffective,
      canCreateEffective,
      canEdit,
      canEditEffective,
      canReadInventory,
      canSuspendEffective,
      categoryLabelMap,
      handleArchiveOne,
      handleResubmitOne,
      handleSuspendOne,
      inactiveShopReason,
      inventoryKnownIds,
      isMerchantActive,
      openCloneVariant,
      resolveDetail,
      resubmitMutation.isPending,
      supplierNameMap,
      suspendMutation.isPending,
    ],
  );

  const hasActiveFilter = Boolean(
    filters.query ||
      filters.categoryFilter !== ALL_CATEGORIES_FILTER ||
      filters.stockFilter !== ALL_STOCK_SOURCES_FILTER,
  );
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
  const countSuffix = hasMore && !catalogQuery.isError ? "+" : "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / OFFERS_PAGE_SIZE));
  const currentPage = Math.min(filters.page, totalPages);

  const kpiCards: ReadonlyArray<{
    tab: QuoteTab;
    label: string;
    value: number | string;
  }> = [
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">商品与报价</h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            管理批发商品报价阶梯、同店混批规则、多规格矩阵发品与实时可售库存
          </p>
        </div>
        <Space size={8} wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={catalogQuery.isFetching}
            onClick={handleRefresh}
          >
            刷新
          </Button>
          <Button
            icon={<AppstoreOutlined />}
            title={
              !canCreate
                ? "当前岗位无新增混批规则权限，仅支持只读查看"
                : !isMerchantActive
                  ? "当前店铺非营业状态，混批规则仅支持只读查看"
                  : undefined
            }
            onClick={() => setOverlay({ kind: "mixed" })}
          >
            {canCreateEffective ? "混批规则设置" : "混批规则（只读）"}
            {mixedPolicies.length > 0 ? ` (${mixedPolicies.length})` : ""}
          </Button>
          <Button
            icon={<UploadOutlined />}
            disabled={!canCreateEffective}
            title={
              !canCreate
                ? "当前岗位无批量导入批发商品权限"
                : !isMerchantActive
                  ? "店铺审核通过并处于营业状态后即可批量导入商品"
                  : undefined
            }
            onClick={() => setBulkImportOpen(true)}
          >
            批量导入
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canCreateEffective}
            title={
              !canCreate
                ? "当前岗位无发布批发商品权限"
                : !isMerchantActive
                  ? "店铺审核通过并处于营业状态后即可发布商品"
                  : undefined
            }
            onClick={() => setOverlay({ kind: "creating" })}
          >
            发布批发商品
          </Button>
        </Space>
      </div>

      {!isMerchantActive && (
        <Alert
          type="warning"
          showIcon
          title="当前店铺非营业状态，商品发布、改价、调库存与重新提审已锁定；仍可对在售商品执行下架或只读查看。"
        />
      )}

      <Row gutter={[12, 12]}>
        {kpiCards.map((card) => {
          const active = filters.tab === card.tab;
          return (
            <Col xs={12} sm={8} lg={4} xl={4} key={card.tab}>
              <Card
                size="small"
                hoverable
                onClick={() => handleSelectTab(card.tab)}
                className={[
                  "cursor-pointer border transition",
                  active
                    ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                    : "border-line shadow-2xs",
                ].join(" ")}
              >
                <Statistic
                  title={
                    <span className="text-caption font-medium text-ink-muted">
                      {card.label}
                    </span>
                  }
                  value={card.value}
                  suffix={
                    hasMore && !catalogQuery.isError ? (
                      <span className="text-base font-semibold">+</span>
                    ) : undefined
                  }
                />
                {hasMore && !catalogQuery.isError && (
                  <div className="mt-0.5 text-2xs text-ink-muted">
                    仅统计已加载
                  </div>
                )}
              </Card>
            </Col>
          );
        })}
      </Row>

      {hasMore && !catalogQuery.isError && (
        <Alert
          type="info"
          showIcon
          title={`当前仅统计已加载的 ${counts.all}+ 款批发商品，仍有更多商品未加载。`}
          action={
            <Button
              size="small"
              loading={catalogQuery.isFetchingNextPage}
              onClick={() => void catalogQuery.fetchNextPage()}
            >
              点击加载更多
            </Button>
          }
        />
      )}

      <ConsoleTableCard<Product>
        header={
          <Tabs
            activeKey={filters.tab}
            onChange={(key) => handleSelectTab(key as QuoteTab)}
            className="-mb-px"
            items={[
              { key: "all", label: `全部 (${counts.all}${countSuffix})` },
              {
                key: "published",
                label: `在售 (${counts.published}${countSuffix})`,
              },
              {
                key: "suspended",
                label: `已下架 (${counts.suspended}${countSuffix})`,
              },
              {
                key: "pending",
                label: `待审核 (${counts.pending}${countSuffix})`,
              },
              {
                key: "abnormal",
                label: `需修改 (${counts.abnormal}${countSuffix})`,
              },
            ]}
          />
        }
        toolbar={
          <>
            <Input.Search
              allowClear
              maxLength={OFFERS_SEARCH_MAX_LENGTH}
              value={filters.query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="搜索商品名称 / 货号 / 规格 / 代发厂家"
              aria-label="搜索报价商品"
              className="w-72"
            />
            <Select
              value={filters.categoryFilter}
              aria-label="商品分类"
              className="w-40"
              onChange={handleCategoryChange}
              options={[
                {
                  value: ALL_CATEGORIES_FILTER,
                  label: ALL_CATEGORIES_FILTER,
                },
                ...categories.map((cat) => ({
                  value: cat,
                  label: categoryLabelMap.get(cat) ?? formatCategory(cat),
                })),
              ]}
            />
            <Select
              value={filters.stockFilter}
              aria-label="库存来源"
              className="w-36"
              onChange={handleStockFilterChange}
              options={[
                {
                  value: ALL_STOCK_SOURCES_FILTER,
                  label: "全部货源模式",
                },
                { value: STOCK_FILTER_OWN, label: "自有仓现货" },
                { value: STOCK_FILTER_DROPSHIP, label: "厂家代发" },
              ]}
            />
            {hasActiveFilter && (
              <Button onClick={handleResetFilters}>重置筛选</Button>
            )}
          </>
        }
        selectionBar={
          selectedRowKeys.length > 0 ? (
            <>
              <span className="font-medium text-ink-primary">
                已选择 <strong>{selectedRowKeys.length}</strong> 款批发商品
              </span>
              <Space size={8}>
                <Button
                  size="small"
                  disabled={!canEditEffective || batchRepriceBusy}
                  onClick={() => {
                    setBatchRepriceError("");
                    setBatchRepriceYuan("");
                    setBatchRepriceOpen(true);
                  }}
                >
                  批量调价
                </Button>
                <Button
                  size="small"
                  type="primary"
                  disabled={!canEditEffective}
                  title={
                    !canEdit
                      ? "当前岗位无批量操作权限"
                      : !isMerchantActive
                        ? inactiveShopReason
                        : undefined
                  }
                  loading={batchMutation.isPending}
                  onClick={() => void handleBatchAction("resubmit")}
                >
                  批量重新提审
                </Button>
                <Popconfirm
                  title="确认批量下架所选商品？"
                  description={
                    batchSuspendTargets.length > 0
                      ? `将下架已选中的 ${batchSuspendTargets.length} 款在售商品，下架后将从商城公开目录移除。`
                      : "所选商品中没有可下架的在售商品。"
                  }
                  okText="确认下架"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  disabled={!canSuspendEffective || batchMutation.isPending}
                  onConfirm={() => void handleBatchAction("suspend")}
                >
                  <Button
                    size="small"
                    danger
                    disabled={!canSuspendEffective}
                    title={
                      !canSuspendEffective
                        ? "当前岗位无批量操作权限"
                        : undefined
                    }
                    loading={batchMutation.isPending}
                  >
                    批量下架
                  </Button>
                </Popconfirm>
                <Button
                  size="small"
                  type="text"
                  onClick={() => setSelectedRowKeys([])}
                >
                  清空选择
                </Button>
              </Space>
            </>
          ) : undefined
        }
        banner={
          catalogQuery.isError ? (
            <Alert
              type="error"
              showIcon
              title="批发商品目录读取失败"
              description={formatMerchantClientError(
                catalogQuery.error,
                "请检查网络连接后重试",
              )}
              action={
                <Button size="small" onClick={handleRefresh}>
                  重新加载
                </Button>
              }
            />
          ) : autoSearchLimitReached ? (
            <Alert
              type="info"
              showIcon
              title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多商品可继续加载`}
              action={
                <Button
                  size="small"
                  loading={catalogQuery.isFetchingNextPage}
                  onClick={() => void catalogQuery.fetchNextPage()}
                >
                  继续加载
                </Button>
              }
            />
          ) : undefined
        }
        columns={columns}
        dataSource={filtered}
        rowKey="id"
        rowSelection={{
          selectedRowKeys,
          onChange: (keys) => setSelectedRowKeys(keys),
        }}
        loading={
          (catalogQuery.isPending && propProducts.length === 0) ||
          autoSearchingOffers
        }
        pagination={{
          current: currentPage,
          pageSize: OFFERS_PAGE_SIZE,
          total: filtered.length,
          showSizeChanger: false,
          showTotal: (total) =>
            hasMore ? `已加载 ${total} 条（还有更多）` : `共 ${total} 条`,
          onChange: (nextPage) =>
            setFilters((prev) => ({ ...prev, page: nextPage })),
        }}
        hasMore={hasMore}
        loadingMore={catalogQuery.isFetchingNextPage}
        onLoadMore={() => void catalogQuery.fetchNextPage()}
        loadedSummary={`当前已加载 ${wholesale.length} 款批发商品（筛选命中 ${filtered.length} 款），点击加载更多以查看全部`}
        loadMoreText="加载更多批发商品"
        emptyTitle="没有匹配的批发商品"
        emptyDescription="可点击右上角「发布批发商品」创建单规格或同款多规格商品，或切换筛选条件"
      />

      {overlay.kind === "creating" && (
        <WholesaleCreateDrawer
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          merchantName={
            merchantName || propProducts[0]?.merchantName || "当前商家"
          }
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          mixedPolicies={mixedPolicies}
          seed={overlay.seed}
          initialMode={overlay.initialMode}
          defaultMixedGroupId={overlay.defaultMixedGroupId}
          canCreate={canCreateEffective}
          isSelfOperated={effectiveSelfOperated}
          onOpenMixedSettings={() => setOverlay({ kind: "mixed" })}
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
          onBatchItemCreated={() => undefined}
          onCompleted={async (count, usedBatchMode) => {
            const hadSeed = Boolean(overlay.seed);
            setOverlay(CLOSED_OFFERS_OVERLAY);
            setSelectedRowKeys([]);
            setFilters((prev) => ({ ...prev, tab: "all", page: 1 }));
            await onRefreshProducts?.();
            onNotify(
              effectiveSelfOperated
                ? usedBatchMode
                  ? `已批量发布 ${count} 个自营规格并直接上架生效`
                  : "自营批发商品已直接上架生效"
                : usedBatchMode
                  ? `已批量发布 ${count} 个同款多规格商品并提交平台审核`
                  : hadSeed
                    ? "同款新规格已发布并提交审核"
                    : "批发商品已创建并提交平台审核",
              "success",
            );
          }}
        />
      )}

      {overlay.kind === "mixed" && (
        <MixedBatchPolicyDrawer
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          policies={mixedPolicies}
          offerDetails={offerDetails}
          hasMoreOffers={hasMore}
          canCreate={canCreateEffective}
          readOnlyReason={
            !canCreate
              ? "当前岗位无新增混批规则权限，仅支持只读查看"
              : !isMerchantActive
                ? "当前店铺非营业状态，混批规则仅支持只读查看"
                : undefined
          }
          onPolicyCreated={() => {
            onNotify("同店混批规则已创建生效", "success");
          }}
          onPublishWithPolicy={(policyId) =>
            setOverlay({
              kind: "creating",
              initialMode: "BATCH",
              defaultMixedGroupId: policyId,
            })
          }
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
        />
      )}

      {overlay.kind === "stock" && (
        <StockAdjustDrawer
          liveUserId={liveUserId}
          product={overlay.product}
          canAdjust={canAdjustStockEffective}
          readOnlyReason={
            !canAdjustStock
              ? "当前岗位无库存调整权限，仅支持只读查看"
              : !isMerchantActive
                ? "当前店铺非营业状态，库存仅支持只读查看"
                : undefined
          }
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
          onAdjusted={async () => {
            setOverlay(CLOSED_OFFERS_OVERLAY);
            await onRefreshProducts?.();
            onNotify("库存调整已生效", "success");
          }}
        />
      )}

      {overlay.kind === "editor" && (
        <QuoteEditor
          liveUserId={liveUserId}
          product={overlay.product}
          initialTab={overlay.initialTab}
          initialDetail={resolveDetail(overlay.product)}
          hasStockAccess={hasOfferInventoryAccess(overlay.product, {
            canReadInventory,
            inventoryKnownIds,
          })}
          canReadInventory={canReadInventory}
          suppliers={suppliers}
          categoryLabel={
            categoryLabelMap.get(overlay.product.category) ??
            formatCategory(overlay.product.category)
          }
          canEdit={canEditEffective}
          readOnlyReason={
            !canEdit
              ? "当前岗位无商品编辑权限，仅支持只读查看"
              : !isMerchantActive
                ? "当前店铺非营业状态，商品与报价仅支持只读查看"
                : undefined
          }
          canClone={canCreateEffective}
          isSelfOperated={effectiveSelfOperated}
          onCloneVariant={() => openCloneVariant(overlay.product)}
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
          onResubmit={
            overlay.product.status === "REJECTED" ||
            overlay.product.status === "SUSPENDED"
              ? async () => {
                  await handleResubmitOne(overlay.product);
                  setOverlay(CLOSED_OFFERS_OVERLAY);
                }
              : undefined
          }
          onSaved={() => {
            void onRefreshProducts?.();
            setOverlay(CLOSED_OFFERS_OVERLAY);
          }}
          onNotify={onNotify}
        />
      )}

      <Modal
        open={batchRepriceOpen}
        destroyOnHidden
        title={`批量统一调价（已选 ${selectedRowKeys.length} 款）`}
        mask={{ closable: !batchRepriceBusy }}
        closable={!batchRepriceBusy}
        onCancel={() => !batchRepriceBusy && setBatchRepriceOpen(false)}
        footer={
          <Space>
            <Button
              disabled={batchRepriceBusy}
              onClick={() => setBatchRepriceOpen(false)}
            >
              取消
            </Button>
            <Button
              type="primary"
              loading={batchRepriceBusy}
              onClick={async () => {
                const cents = parseYuanToCents(batchRepriceYuan);
                if (cents === null || cents <= 0) {
                  setBatchRepriceError("请输入大于 0 的统一批发单价（元）");
                  return;
                }
                const selectedSet = new Set(selectedRowKeys.map(String));
                const targets = wholesale.filter((item) =>
                  selectedSet.has(item.id),
                );
                if (targets.length === 0) {
                  setBatchRepriceError("请先勾选要调价的商品");
                  return;
                }
                setBatchRepriceBusy(true);
                setBatchRepriceError("");
                let okCount = 0;
                let failCount = 0;
                try {
                  for (const item of targets) {
                    const detail = resolveDetail(item);
                    const minOrderQty = Math.max(1, item.minOrderQty ?? 1);
                    const purchaseStep = Math.max(1, item.purchaseStep ?? 1);
                    try {
                      await httpClient.command(
                        "wholesale.reprice",
                        {
                          offerId: item.offerId || item.id,
                          expectedVersion:
                            detail?.version ?? item.offerVersion ?? 1,
                          minOrderQty,
                          purchaseStep,
                          tiers: [
                            { threshold: minOrderQty, unitPriceCents: cents },
                          ],
                        },
                        { surface: "merchant" },
                      );
                      okCount += 1;
                    } catch {
                      failCount += 1;
                    }
                  }
                  await queryClient.invalidateQueries({
                    queryKey: merchantQueryKeys.wholesaleCatalogPrefix(
                      liveUserId,
                      effectiveMerchantId,
                    ),
                  });
                  await onRefreshProducts?.();
                  setBatchRepriceOpen(false);
                  setSelectedRowKeys([]);
                  onNotify(
                    `批量调价完成：成功 ${okCount} 款${failCount > 0 ? `，失败 ${failCount} 款` : ""}${effectiveSelfOperated ? "（自营商品已实时生效）" : ""}`,
                    failCount > 0 ? "warning" : "success",
                  );
                } finally {
                  setBatchRepriceBusy(false);
                }
              }}
            >
              确认批量调价
            </Button>
          </Space>
        }
      >
        <div className="space-y-3 pt-1">
          <Alert
            type="info"
            showIcon
            title={
              effectiveSelfOperated
                ? "自营店铺调价将直接在线生效，不触发停售复审；买家刷新或提交订单时将自动按新价校验。"
                : "将把已选商品统一设为单档批发价（保留各商品原起批量与采购步长），调价后按规则提交复核。"
            }
          />
          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              统一批发单价（元）{" "}
              <em className="not-italic text-status-danger">*</em>
            </span>
            <Input
              prefix="¥"
              inputMode="decimal"
              value={batchRepriceYuan}
              onChange={(e) => setBatchRepriceYuan(e.target.value)}
              placeholder="例如：18.50"
              aria-label="批量统一批发单价"
            />
          </label>
          {batchRepriceError && (
            <Alert type="error" showIcon title={batchRepriceError} />
          )}
        </div>
      </Modal>

      <BulkListingImportDrawer
        open={bulkImportOpen}
        merchantId={effectiveMerchantId}
        initialScene="WHOLESALE"
        defaultCategory={approvedCategories[0] || "GENERAL"}
        canImport={canCreateEffective}
        onClose={() => setBulkImportOpen(false)}
        onImported={async (res) => {
          setBulkImportOpen(false);
          setFilters((prev) => ({ ...prev, tab: "all", page: 1 }));
          await handleRefresh();
          await onRefreshProducts?.();
          onNotify(
            `已批量导入 ${res.createdCount} 款批发商品并提交平台审核`,
            "success",
          );
        }}
      />
    </div>
  );
}
