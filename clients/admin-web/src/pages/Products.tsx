import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppstoreOutlined,
  CheckOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { Alert, Button, Space } from "antd";
import { productStatusLabel } from "../constants/domainLabels";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  type AccessContext,
} from "../domain/accessControl";
import { resolveClearanceLotState } from "../domain/clearanceValidity";
import { useExpiryClock } from "../hooks/useExpiryClock";
import { useSearchSeedAutoPageLoad } from "../hooks/useSearchSeedAutoPageLoad";
import { isForbiddenQueryError } from "../queries/financeQueries";
import {
  useBatchModerateListingsMutation,
  useModerateListingMutation,
  usePlatformProductsQuery,
} from "../queries/platform/platformCatalogQueries";
import { flattenInfinitePages } from "../queries/supplierQueries";
import type {
  MarketScene,
  PlatformSection,
  Product,
  ProductMode,
  ProductStatus,
  SearchSeed,
  ToastMessage,
} from "../types";
import { formatCategory } from "../utils/format";
import { CategoryDictionaryModal } from "./products/CategoryDictionaryModal";
import { ProductEditor } from "./products/ProductEditor";
import { ProductInspectionDrawer } from "./products/ProductInspectionDrawer";
import {
  ProductBatchSuspendModal,
  ProductRejectModal,
  ProductSuspendModal,
  type ProductActionModalState,
} from "./products/ProductModerationModals";
import { ProductTable } from "./products/ProductTable";
import {
  buildProductStatusTabs,
  getProductPageTitle,
} from "./products/productHelpers";

export { ProductEditor };

export function ProductPage({
  mode,
  products: propProducts,
  isPlatform,
  liveUserId,
  access = ANONYMOUS_ACCESS,
  memberMerchantIds = [],
  searchSeed,
  hasMoreProducts: propHasMore,
  loadingMoreProducts: propLoadingMore,
  onLoadMoreProducts,
  onStatus,
  onProductUpdated,
  onNotify,
  onNavigate,
}: {
  mode: ProductMode | "all";
  products?: Product[];
  isPlatform: boolean;
  liveUserId?: string;
  merchantId?: string;
  access?: AccessContext;
  memberMerchantIds?: string[];
  searchSeed?: SearchSeed | null;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onSave?: (product: Product) => void;
  onStatus?: (product: Product, status: ProductStatus) => void | Promise<boolean>;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  onNavigate: (section: PlatformSection) => void;
}) {
  const isAutonomous = propProducts === undefined;
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReadInventory = canReadWorkspaceResource(access, "inventory");

  const requestedScene: MarketScene | undefined =
    mode === "clearance"
      ? "CLEARANCE"
      : mode === "wholesale"
        ? "WHOLESALE"
        : undefined;
  const productsQuery = usePlatformProductsQuery(liveUserId, {
    enabled: isAutonomous && canReadProducts,
    canReadInventory,
    scene: requestedScene,
  });

  const products = useMemo(
    () => propProducts ?? flattenInfinitePages(productsQuery.data?.pages),
    [propProducts, productsQuery.data?.pages],
  );

  const rawModeProducts = useMemo(
    () =>
      products.filter((product) => mode === "all" || product.mode === mode),
    [products, mode],
  );
  const clearanceExpiryTimestamps = useMemo(
    () =>
      rawModeProducts
        .filter(
          (product) =>
            product.mode === "clearance" &&
            (product.status === "PUBLISHED" ||
              product.status === "PENDING_REVIEW") &&
            !product.expired,
        )
        .map((product) => product.expiresAtIso ?? product.expiresAt),
    [rawModeProducts],
  );
  const [productNowMs] = useExpiryClock(clearanceExpiryTimestamps);
  const modeProducts = useMemo(
    () =>
      rawModeProducts.map((product) => {
        if (product.mode !== "clearance") return product;
        const validity = resolveClearanceLotState(
          {
            listingState: product.status,
            effectiveState: product.effectiveState,
            expired: product.expired,
            expiresAt: product.expiresAt,
            expiresAtIso: product.expiresAtIso,
          },
          productNowMs,
        );
        if (
          product.expired === validity.expired &&
          product.effectiveState === validity.effectiveState
        ) {
          return product;
        }
        return {
          ...product,
          expired: validity.expired,
          effectiveState: validity.effectiveState,
        };
      }),
    [rawModeProducts, productNowMs],
  );
  const pendingCountInMode = useMemo(
    () => modeProducts.filter((p) => p.status === "PENDING_REVIEW").length,
    [modeProducts],
  );

  const [filter, setFilter] = useState(() => ({
    query: "",
    status:
      isPlatform && mode !== "all" && pendingCountInMode > 0
        ? "待审核"
        : "全部状态",
    category: "全部类目",
  }));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [actionModal, setActionModal] =
    useState<ProductActionModalState>(null);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);

  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      setSelectedIds(new Set());
      setFilter((prev) => ({
        ...prev,
        status:
          isPlatform && mode !== "all" && pendingCountInMode > 0
            ? "待审核"
            : "全部状态",
      }));
    }
  }, [mode, isPlatform, pendingCountInMode]);

  const lastSearchSeedSeqRef = useRef<number | null>(null);

  useEffect(() => {
    if (!searchSeed) return;
    if (searchSeed.section !== "products" && searchSeed.section !== mode) {
      return;
    }
    if (lastSearchSeedSeqRef.current === searchSeed.seq) return;
    lastSearchSeedSeqRef.current = searchSeed.seq;
    setFilter((prev) => ({
      ...prev,
      query: searchSeed.keyword,
      category: "全部类目",
      status: "全部状态",
    }));
  }, [searchSeed, mode]);

  const detailProduct = useMemo(
    () => (detailId ? (products.find((p) => p.id === detailId) ?? null) : null),
    [detailId, products],
  );

  const canManageCatalog = hasPermission(access, "platform.catalog.manage");
  const categories = useMemo(
    () =>
      Array.from(
        new Set(modeProducts.map((product) => product.category).filter(Boolean)),
      ),
    [modeProducts],
  );

  const filtered = useMemo(
    () =>
      modeProducts.filter(
        (product) =>
          (!filter.query ||
            `${product.title}${product.merchantName}${product.category}${formatCategory(product.category)}${product.skuCode ?? ""}`
              .toLowerCase()
              .includes(filter.query.trim().toLowerCase())) &&
          (filter.category === "全部类目" ||
            product.category === filter.category) &&
          (filter.status === "全部状态" ||
            productStatusLabel[product.status] === filter.status),
      ),
    [modeProducts, filter],
  );

  const canReviewProduct = (product: Product) => {
    if (memberMerchantIds.includes(product.merchantId)) return false;
    const needed =
      product.mode === "clearance"
        ? "platform.clearance.review"
        : "platform.wholesale.review";
    return hasPermission(access, needed);
  };

  const canSuspendProduct = (product: Product) => {
    if (isPlatform) {
      return canManageCatalog && !memberMerchantIds.includes(product.merchantId);
    }
    return true;
  };

  const moderateMutation = useModerateListingMutation(liveUserId, {
    onSuccess: (updated, vars) => {
      onProductUpdated?.(updated);
      onNotify?.(
        vars.status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架",
        "success",
      );
    },
    onError: (cause) => {
      onNotify?.(
        cause instanceof Error ? cause.message : "操作失败，请重试",
        "warning",
      );
    },
  });

  const batchMutation = useBatchModerateListingsMutation(liveUserId, {
    onSuccess: (res, vars) => {
      for (const updated of res.updatedProducts) {
        onProductUpdated?.(updated);
      }
      setActionModal(null);
      setSelectedIds(new Set());
      if (vars.status === "PUBLISHED") {
        if (res.ok > 0) {
          onNotify?.(
            res.failed > 0
              ? `批量审核完成：通过 ${res.ok} 款，${res.failed} 款因状态冲突跳过`
              : `已批量审核通过 ${res.ok} 款商品并同步上架`,
            res.failed > 0 ? "info" : "success",
          );
        } else {
          onNotify?.("所选商品未能完成审核，请刷新列表重试", "warning");
        }
      } else if (res.ok > 0) {
        onNotify?.(
          res.failed > 0
            ? `已下架 ${res.ok} 款商品，${res.failed} 款操作失败`
            : `已批量下架 ${res.ok} 款商品`,
          "info",
        );
      } else {
        onNotify?.("批量下架未成功，请刷新后重试", "warning");
      }
    },
  });

  const handleSingleStatus = async (
    product: Product,
    nextStatus: Extract<ProductStatus, "PUBLISHED" | "SUSPENDED">,
  ): Promise<boolean> => {
    if (onStatus) {
      const result = await onStatus(product, nextStatus);
      return result !== false;
    }
    try {
      const outcome = await moderateMutation.submitAsync({
        product,
        status: nextStatus,
        surface: isPlatform ? "platform" : "merchant",
      });
      return outcome.executed;
    } catch {
      return false;
    }
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((item) => selectedIds.has(item.id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filtered.forEach((item) => next.delete(item.id));
      } else {
        filtered.forEach((item) => next.add(item.id));
      }
      return next;
    });
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedProducts = useMemo(
    () => modeProducts.filter((p) => selectedIds.has(p.id)),
    [modeProducts, selectedIds],
  );
  const batchApprovable = selectedProducts.filter(
    (p) =>
      isPlatform &&
      p.status === "PENDING_REVIEW" &&
      !(p.mode === "clearance" && p.expired) &&
      canReviewProduct(p),
  );
  const batchSuspendable = selectedProducts.filter(
    (p) => p.status === "PUBLISHED" && canSuspendProduct(p),
  );

  const handleBatchApprove = () => {
    if (batchApprovable.length === 0) return;
    batchMutation.submit({
      products: batchApprovable,
      status: "PUBLISHED",
      surface: "platform",
    });
  };

  const handleBatchSuspend = (reason: string) => {
    if (batchSuspendable.length === 0) return;
    batchMutation.submit({
      products: batchSuspendable,
      status: "SUSPENDED",
      reason: isPlatform ? reason : undefined,
      surface: isPlatform ? "platform" : "merchant",
    });
  };

  const hasMoreProducts = isAutonomous
    ? Boolean(productsQuery.hasNextPage)
    : Boolean(propHasMore);
  const loadingMoreProducts = isAutonomous
    ? productsQuery.isFetchingNextPage
    : Boolean(propLoadingMore);
  const handleLoadMore = isAutonomous
    ? () => void productsQuery.fetchNextPage()
    : onLoadMoreProducts;

  const matchingSearchSeed =
    isAutonomous &&
    searchSeed &&
    (searchSeed.section === "products" || searchSeed.section === mode)
      ? searchSeed
      : null;
  const {
    loading: autoSearchingProducts,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed: matchingSearchSeed,
    currentQuery: filter.query,
    matchedCount: filtered.length,
    initialLoaded: !productsQuery.isPending,
    hasNextPage: Boolean(productsQuery.hasNextPage),
    isFetchingNextPage: productsQuery.isFetchingNextPage,
    isError: productsQuery.isError,
    fetchNextPage: productsQuery.fetchNextPage,
  });

  const title = getProductPageTitle(isPlatform, mode);
  const statusTabs = buildProductStatusTabs(modeProducts);

  const loadError =
    isAutonomous &&
    productsQuery.error &&
    !isForbiddenQueryError(productsQuery.error)
      ? productsQuery.error
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">{title}</h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            统一管理双板块提审队列、实物成色披露核验、违规商品下架与平台类目字典
          </p>
        </div>

        <Space size={8} wrap>
          {!isPlatform && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled
              title="请在商家工作台的「清仓批次」或「商品与报价」发布商品"
            >
              {mode === "clearance" ? "发布清仓商品" : "发布批发商品"}
            </Button>
          )}
          {isPlatform && (
            <Button
              type="primary"
              icon={<AppstoreOutlined />}
              disabled={!canManageCatalog}
              title={canManageCatalog ? undefined : "当前角色无类目管理权限"}
              onClick={() => setCategoryModalOpen(true)}
            >
              类目管理
            </Button>
          )}
          {isPlatform && mode !== "all" && (
            <Button
              icon={<UnorderedListOutlined />}
              onClick={() => onNavigate("products")}
            >
              全部商品
            </Button>
          )}
        </Space>
      </div>

      {Boolean(loadError) && (
        <Alert
          type="error"
          showIcon
          title="商品列表读取失败"
          description={
            loadError instanceof Error ? loadError.message : "请稍后重试"
          }
          action={
            <Button size="small" onClick={() => void productsQuery.refetch()}>
              重新加载
            </Button>
          }
        />
      )}

      {autoSearchLimitReached && (
        <Alert
          type="info"
          showIcon
          title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多商品可继续加载`}
          action={
            <Button
              size="small"
              loading={loadingMoreProducts}
              onClick={() => void handleLoadMore?.()}
            >
              继续加载
            </Button>
          }
        />
      )}

      {selectedProducts.length > 0 && (
        <div
          role="region"
          aria-label="批量操作栏"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-platform-border bg-brand-platform-soft px-4 py-2.5"
        >
          <span className="text-console text-ink-primary">
            已勾选 <strong>{selectedProducts.length}</strong> 款商品
          </span>
          <Space size={8} wrap>
            {isPlatform && (
              <Button
                type="primary"
                size="small"
                icon={<CheckOutlined />}
                loading={batchMutation.isPending}
                disabled={batchApprovable.length === 0}
                title={
                  batchApprovable.length === 0
                    ? "勾选项中没有您可审核通过的待审商品"
                    : undefined
                }
                onClick={handleBatchApprove}
              >
                批量审核通过（{batchApprovable.length}）
              </Button>
            )}
            <Button
              size="small"
              danger
              loading={batchMutation.isPending}
              disabled={batchSuspendable.length === 0}
              title={
                batchSuspendable.length === 0
                  ? "勾选项中没有您可下架的在售商品"
                  : undefined
              }
              onClick={() => setActionModal({ kind: "batchSuspend" })}
            >
              批量下架（{batchSuspendable.length}）
            </Button>
            <Button
              type="link"
              size="small"
              disabled={batchMutation.isPending}
              onClick={() => setSelectedIds(new Set())}
            >
              取消选择
            </Button>
          </Space>
        </div>
      )}

      <ProductTable
        mode={mode}
        isPlatform={isPlatform}
        query={filter.query}
        category={filter.category}
        categories={categories}
        status={filter.status}
        statusTabs={statusTabs}
        filtered={filtered}
        selectedIds={selectedIds}
        allFilteredSelected={allFilteredSelected}
        canManageCatalog={canManageCatalog}
        memberMerchantIds={memberMerchantIds}
        loading={
          (isAutonomous && productsQuery.isPending) || autoSearchingProducts
        }
        statusBusy={moderateMutation.isPending}
        hasMoreProducts={hasMoreProducts}
        loadingMoreProducts={loadingMoreProducts}
        canReviewProduct={canReviewProduct}
        onQueryChange={(query) => setFilter((prev) => ({ ...prev, query }))}
        onCategoryChange={(category) =>
          setFilter((prev) => ({ ...prev, category }))
        }
        onStatusChange={(status) => setFilter((prev) => ({ ...prev, status }))}
        onToggleSelectAll={toggleSelectAll}
        onToggleSelectRow={toggleSelectRow}
        onOpenDetail={setDetailId}
        onStatus={handleSingleStatus}
        onOpenReject={(product) => setActionModal({ kind: "reject", product })}
        onOpenSuspend={(product) =>
          setActionModal({ kind: "suspend", product })
        }
        onLoadMoreProducts={handleLoadMore}
      />

      <ProductInspectionDrawer
        detailProduct={detailProduct}
        isPlatform={isPlatform}
        memberMerchantIds={memberMerchantIds}
        approving={moderateMutation.isPending}
        canReviewProduct={canReviewProduct}
        canSuspendProduct={canSuspendProduct}
        onClose={() => setDetailId(null)}
        onApprove={(product) => handleSingleStatus(product, "PUBLISHED")}
        onOpenReject={(product) => setActionModal({ kind: "reject", product })}
        onOpenSuspend={(product) =>
          setActionModal({ kind: "suspend", product })
        }
      />

      {actionModal?.kind === "reject" && (
        <ProductRejectModal
          key={actionModal.product.id}
          product={actionModal.product}
          liveUserId={liveUserId}
          onClose={() => setActionModal(null)}
          onProductUpdated={onProductUpdated}
          onNotify={onNotify}
        />
      )}

      {actionModal?.kind === "suspend" && (
        <ProductSuspendModal
          key={actionModal.product.id}
          product={actionModal.product}
          liveUserId={liveUserId}
          onClose={() => setActionModal(null)}
          onProductUpdated={onProductUpdated}
          onNotify={onNotify}
        />
      )}

      {actionModal?.kind === "batchSuspend" && (
        <ProductBatchSuspendModal
          isPlatform={isPlatform}
          count={batchSuspendable.length}
          busy={batchMutation.isPending}
          onSubmit={handleBatchSuspend}
          onClose={() => setActionModal(null)}
        />
      )}

      {categoryModalOpen && isPlatform && (
        <CategoryDictionaryModal
          liveUserId={liveUserId}
          onClose={() => setCategoryModalOpen(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
