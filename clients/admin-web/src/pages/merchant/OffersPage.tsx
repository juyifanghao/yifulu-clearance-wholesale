import { centsToYuanInput, centsToCompactYuanInput } from "../../domain/money";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  hasPermission,
  canSeeSection,
} from "../../domain/accessControl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { EmptyState, Icon, QueryErrorBanner, formatCategory } from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  Product,
  ProductStatus,
  SupplierItem,
  ToastMessage,
} from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import type { GalleryImageItem } from "./ProductGalleryUploader";
import {
  formatMerchantError,
  isAbortError,
  loadMerchantMixedPolicies,
  loadMerchantStorefront,
  loadMerchantSuppliers,
  loadMerchantWholesaleCatalog,
  loadSceneCategories,
  resubmitMerchantListing,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "./merchantApi";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  price,
  priceRange,
} from "./shared";
import {
  type QuoteTab,
  type EditorTab,
  type PublishMode,
  type WholesaleCloneSeed,
  parseSpecsText,
  productTone,
} from "./offers/offerHelpers";
import { MixedBatchPolicyDrawer } from "./offers/MixedBatchPolicyDrawer";
import { WholesaleCreateDrawer } from "./offers/WholesaleCreateDrawer";
import { StockAdjustDrawer } from "./offers/StockAdjustDrawer";
import { QuoteEditor } from "./offers/QuoteEditor";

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
}: {
  products: Product[];
  merchantId?: string;
  merchantName?: string;
  merchantState?: string;
  access?: AccessContext;
  loading?: boolean;
  onProductsChange: (products: Product[]) => void;
  onRefreshProducts?: () => Promise<void> | void;
  onStatus: (product: Product, status: ProductStatus) => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<QuoteTab>("all");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("全部商品分类");
  const [stockFilter, setStockFilter] = useState("全部库存来源");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<{
    product: Product;
    initialTab: EditorTab;
  } | null>(null);
  const [creating, setCreating] = useState<{
    open: boolean;
    seed?: WholesaleCloneSeed;
    initialMode?: PublishMode;
    defaultMixedGroupId?: string;
  }>({ open: false });
  const [mixedDrawerOpen, setMixedDrawerOpen] = useState(false);
  const [stockTarget, setStockTarget] = useState<Product | null>(null);
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  const [approvedCategories, setApprovedCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [mixedPolicies, setMixedPolicies] = useState<MerchantMixedPolicy[]>([]);

  const [liveItems, setLiveItems] = useState<Product[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(() => api.isLive());
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [offerDetails, setOfferDetails] = useState<
    Map<string, MerchantWholesaleDetail>
  >(() => new Map());
  const [inventoryKnownIds, setInventoryKnownIds] = useState<Set<string>>(
    () => new Set(),
  );

  const [page, setPage] = useState(1);
  const pageSize = 8;

  const effectiveMerchantId =
    merchantId || products[0]?.merchantId || "m-001";
  const canCreate =
    hasPermission(access, "merchant.wholesale.create");
  const canEdit =
    hasPermission(access, "merchant.wholesale.edit");
  const canAdjustStock =
    hasPermission(access, "merchant.inventory.adjust");
  const canReadInventory =
    canSeeSection("merchant", "inventory", access);
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  const { nextEpoch, isCurrent } = useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setSelected(new Set());
    setEditor(null);
    setCreating({ open: false });
    setMixedDrawerOpen(false);
    setStockTarget(null);
    setLiveItems([]);
    setCatalogLoaded(false);
    setCatalogLoading(api.isLive());
    setNextCursor(null);
    setLoadError(null);
    setOfferDetails(new Map());
    setInventoryKnownIds(new Set());
    setApprovedCategories([]);
    setSuppliers([]);
    setMixedPolicies([]);
    setPage(1);
  }, [effectiveMerchantId]);

  const reloadCatalog = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) {
      setCatalogLoading(false);
      return;
    }
    const { epoch, signal } = nextEpoch();
    setCatalogLoading(true);
    setLoadError(null);
    try {
      const catalog = await loadMerchantWholesaleCatalog(effectiveMerchantId, {
        canReadInventory,
        fallbackMerchantName: merchantName,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setLiveItems(catalog.items);
      setOfferDetails(catalog.details);
      setInventoryKnownIds(catalog.inventoryKnownIds);
      setNextCursor(catalog.nextCursor);
      setCatalogLoaded(true);
      setLoadError(null);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setLiveItems([]);
      setNextCursor(null);
      setCatalogLoaded(false);
      setLoadError(
        classifyQueryError(cause, "加载批发商品与库存数据失败，请检查网络后重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setCatalogLoading(false);
      }
    }
  }, [
    effectiveMerchantId,
    canReadInventory,
    merchantName,
    nextEpoch,
    isCurrent,
  ]);

  useEffect(() => {
    void reloadCatalog();
  }, [reloadCatalog]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void Promise.all([
      loadSceneCategories("WHOLESALE", controller.signal).catch(
        () => [] as CategoryOption[],
      ),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId, undefined, merchantName, {
            merchantState,
            signal: controller.signal,
          }).catch(() => null)
        : Promise.resolve(null),
      loadMerchantSuppliers(effectiveMerchantId, controller.signal).catch(
        () => [] as SupplierItem[],
      ),
      loadMerchantMixedPolicies(effectiveMerchantId, controller.signal).catch(
        () => [] as MerchantMixedPolicy[],
      ),
    ]).then(([cats, shop, sups, policies]) => {
      if (cancelled) return;
      setCategoryOptions(cats);
      setApprovedCategories(shop?.categories?.length ? shop.categories : []);
      setSuppliers(sups);
      setMixedPolicies(policies);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveMerchantId, merchantName, merchantState]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore || !effectiveMerchantId) return;
    const activeMerchant = effectiveMerchantId;
    setLoadingMore(true);
    try {
      const more = await loadMerchantWholesaleCatalog(activeMerchant, {
        canReadInventory,
        cursor: nextCursor,
        fallbackMerchantName: merchantName,
      });
      if (activeMerchant !== effectiveMerchantId) return;
      setLiveItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...more.items.filter((item) => !seen.has(item.id))];
      });
      setOfferDetails((prev) => {
        const merged = new Map(prev);
        for (const [k, v] of more.details.entries()) {
          merged.set(k, v);
        }
        return merged;
      });
      setInventoryKnownIds((prev) => {
        const merged = new Set(prev);
        for (const id of more.inventoryKnownIds) {
          merged.add(id);
        }
        return merged;
      });
      setNextCursor(more.nextCursor);
    } catch (cause) {
      onNotify(formatMerchantError(cause, "加载更多批发商品失败"), "warning");
    } finally {
      setLoadingMore(false);
    }
  };

  const categoryLabelMap = useMemo(
    () => new Map(categoryOptions.map((item) => [item.code, item.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const wholesale = useMemo(() => {
    if (!api.isLive()) {
      return products.filter((product) => product.mode === "wholesale");
    }
    if (catalogLoaded) {
      const propById = new Map(
        products
          .filter((product) => product.mode === "wholesale")
          .map((p) => [p.id, p]),
      );
      return liveItems.map((item) => {
        const fromProp = propById.get(item.id);
        if (fromProp && fromProp.imageUrl && !item.imageUrl) {
          return { ...item, imageUrl: fromProp.imageUrl };
        }
        return item;
      });
    }
    return [];
  }, [products, catalogLoaded, liveItems]);

  const resolveDetail = useCallback(
    (product: Product): MerchantWholesaleDetail | undefined =>
      offerDetails.get(product.offerId || product.id) ??
      offerDetails.get(product.id),
    [offerDetails],
  );

  const hasProductInventoryAccess = useCallback(
    (product: Product): boolean => {
      if (!canReadInventory) return false;
      if (!api.isLive()) return true;
      return (
        inventoryKnownIds.has(product.id) ||
        Boolean(product.offerId && inventoryKnownIds.has(product.offerId))
      );
    },
    [canReadInventory, inventoryKnownIds],
  );

  const isDropshipProduct = useCallback(
    (product: Product): boolean => {
      const detail = resolveDetail(product);
      if (detail) return detail.fulfillmentMode === "SUPPLIER_DROPSHIP";
      return product.stockSource === "DROPSHIP";
    },
    [resolveDetail],
  );

  const counts = {
    all: wholesale.length,
    published: wholesale.filter((item) => item.status === "PUBLISHED").length,
    suspended: wholesale.filter((item) => item.status === "SUSPENDED").length,
    pending: wholesale.filter((item) => item.status === "PENDING_REVIEW")
      .length,
    abnormal: wholesale.filter(
      (item) =>
        item.quoteStatus === "ABNORMAL" || item.status === "REJECTED",
    ).length,
  };

  const categories = useMemo(
    () =>
      Array.from(
        new Set(wholesale.map((item) => item.category).filter(Boolean)),
      ),
    [wholesale],
  );

  const filtered = wholesale.filter((product) => {
    if (tab === "published" && product.status !== "PUBLISHED") return false;
    if (tab === "suspended" && product.status !== "SUSPENDED") return false;
    if (tab === "pending" && product.status !== "PENDING_REVIEW") return false;
    if (
      tab === "abnormal" &&
      product.quoteStatus !== "ABNORMAL" &&
      product.status !== "REJECTED"
    ) {
      return false;
    }
    if (
      categoryFilter !== "全部商品分类" &&
      product.category !== categoryFilter
    ) {
      return false;
    }
    const detail = resolveDetail(product);
    const supName = detail?.supplierId
      ? (supplierNameMap.get(detail.supplierId) ?? "")
      : "";
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.specs ?? ""}${
        product.category
      }${categoryLabelMap.get(product.category) ?? ""}${supName}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) {
      return false;
    }
    const dropship = isDropshipProduct(product);
    if (stockFilter === "自有库存" && dropship) return false;
    if (stockFilter === "厂家代发" && !dropship) return false;
    return true;
  });

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const pageRows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const visibleIds = pageRows.map((product) => product.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  const toggleAll = () => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  };
  const toggleOne = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const updateProduct = useCallback(
    (updated: Product) => {
      setLiveItems((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      onProductsChange(
        products.map((product) =>
          product.id === updated.id ? updated : product,
        ),
      );
    },
    [products, onProductsChange],
  );

  const appendCreatedOffers = useCallback(
    (createdPairs: Array<{ product: Product; detail: MerchantWholesaleDetail }>) => {
      if (createdPairs.length === 0) return;
      const newProducts = createdPairs.map((pair) => pair.product);
      setOfferDetails((prev) => {
        const next = new Map(prev);
        for (const { detail } of createdPairs) {
          next.set(detail.id, detail);
        }
        return next;
      });
      if (canReadInventory) {
        setInventoryKnownIds((prev) => {
          const next = new Set(prev);
          for (const { product, detail } of createdPairs) {
            next.add(product.id);
            next.add(detail.id);
          }
          return next;
        });
      }
      setLiveItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const uniqueNew = newProducts.filter((item) => !seen.has(item.id));
        return [...uniqueNew, ...prev];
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

  const buildCloneSeed = (product: Product): WholesaleCloneSeed => {
    const detail = resolveDetail(product);
    const imgs: GalleryImageItem[] = detail?.images?.length
      ? detail.images.map((id, i) => ({
          id,
          name: `主图 ${i + 1}`,
          previewUrl: i === 0 ? product.imageUrl : undefined,
        }))
      : product.evidenceId
        ? [
            {
              id: product.evidenceId,
              name: product.title,
              previewUrl: product.imageUrl,
            },
          ]
        : [];
    const parentSpecKeys =
      detail && Object.keys(detail.specs).length > 0
        ? Object.keys(detail.specs)
        : parseSpecsText(product.specs)
            .map((pair) => pair.key.trim())
            .filter(Boolean);
    return {
      spuId: detail?.spuId || product.offerId || product.id,
      title: product.title,
      category: product.category,
      unit: product.unit ?? detail?.unit ?? "件",
      minOrderQty: product.minOrderQty ?? detail?.minOrderQty ?? 1,
      purchaseStep: product.purchaseStep ?? detail?.purchaseStep ?? 1,
      tiers: product.tiers?.length
        ? product.tiers
        : [{ threshold: 1, unitPrice: product.price }],
      specKeys: parentSpecKeys,
      mixedGroupId: detail?.mixedGroupId ?? "",
      deliveryMethods: detail?.deliveryMethods ?? ["SHIP", "PICKUP"],
      deliveryFeeYuan:
        detail != null ? centsToCompactYuanInput(detail.deliveryFeeCents) : "0",
      description: detail?.description ?? "",
      images: imgs,
      fulfillmentMode: detail?.fulfillmentMode ?? "COMPANY_WAREHOUSE",
      supplierId: detail?.supplierId ?? "",
      supplierSkuCode: detail?.supplierSkuCode ?? "",
      supplierCostYuan:
        detail?.supplierCostCents != null
          ? centsToYuanInput(detail.supplierCostCents)
          : "",
    };
  };

  const handleStatusChange = async (
    product: Product,
    nextStatus: ProductStatus,
  ) => {
    await onStatus(product, nextStatus);
    setLiveItems((prev) =>
      prev.map((item) =>
        item.id === product.id
          ? {
              ...item,
              status: nextStatus,
              quoteStatus:
                nextStatus === "SUSPENDED" || nextStatus === "REJECTED"
                  ? "ABNORMAL"
                  : nextStatus === "PENDING_REVIEW"
                    ? "PENDING"
                    : "NORMAL",
              updatedAt: "刚刚",
            }
          : item,
      ),
    );
  };

  const handleResubmit = async (product: Product) => {
    if (!canEdit) {
      onNotify("当前账号没有商品提审权限", "warning");
      return;
    }
    const targetListingId = product.listingId || product.id;
    setResubmittingId(product.id);
    try {
      if (api.isLive()) {
        await resubmitMerchantListing(targetListingId);
      }
      updateProduct({
        ...product,
        status: "PENDING_REVIEW",
        quoteStatus: "PENDING",
        reason: undefined,
        updatedAt: "刚刚",
      });
      await onRefreshProducts?.();
      onNotify("商品已重新提交平台审核", "success");
    } catch (error) {
      onNotify(formatMerchantError(error, "重新提审失败"), "warning");
    } finally {
      setResubmittingId(null);
    }
  };

  const batchSuspend = async () => {
    const targets = wholesale.filter(
      (product) =>
        selected.has(product.id) && product.status === "PUBLISHED",
    );
    if (targets.length === 0) {
      onNotify("所选商品中没有可下架的在售商品", "warning");
      return;
    }
    if (!canEdit) {
      onNotify("当前账号没有商品下架权限", "warning");
      return;
    }
    setBatchBusy(true);
    try {
      for (const product of targets) {
        await handleStatusChange(product, "SUSPENDED");
      }
      setSelected(new Set());
      onNotify(`已完成 ${targets.length} 个商品下架`, "success");
    } finally {
      setBatchBusy(false);
    }
  };

  const batchResubmit = async () => {
    const targets = wholesale.filter(
      (product) =>
        selected.has(product.id) &&
        (product.status === "SUSPENDED" || product.status === "REJECTED"),
    );
    if (targets.length === 0) {
      onNotify("所选商品中没有已下架或已驳回的商品", "warning");
      return;
    }
    if (!canEdit) {
      onNotify("当前账号没有商品提审权限", "warning");
      return;
    }
    setBatchBusy(true);
    try {
      for (const product of targets) {
        if (api.isLive()) {
          await resubmitMerchantListing(product.listingId || product.id);
        }
      }
      const targetIds = new Set(targets.map((t) => t.id));
      const patch = (item: Product): Product =>
        targetIds.has(item.id)
          ? {
              ...item,
              status: "PENDING_REVIEW",
              quoteStatus: "PENDING",
              reason: undefined,
              updatedAt: "刚刚",
            }
          : item;
      setLiveItems((prev) => prev.map(patch));
      onProductsChange(products.map(patch));
      setSelected(new Set());
      await onRefreshProducts?.();
      onNotify(`已批量提交 ${targets.length} 个商品重新审核`, "success");
    } catch (error) {
      onNotify(formatMerchantError(error, "批量提审失败"), "warning");
    } finally {
      setBatchBusy(false);
    }
  };

  const isTableLoading = api.isLive() ? catalogLoading : loading;

  return (
    <div className="supplier-list-page offers-page">
      <SupplierPageHeading
        title="商品与报价"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={isTableLoading}
              onClick={() => void reloadCatalog()}
            >
              <Icon name="refresh" size={15} />
              刷新
            </button>
            <button
              type="button"
              className="supplier-outline-button"
              onClick={() => {
                setEditor(null);
                setStockTarget(null);
                setCreating({ open: false });
                setMixedDrawerOpen(true);
              }}
            >
              <Icon name="grid" size={15} />
              混批规则设置
              {mixedPolicies.length > 0 && ` (${mixedPolicies.length})`}
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canCreate || !isMerchantActive}
              title={
                !canCreate
                  ? "当前岗位无发布批发商品权限"
                  : !isMerchantActive
                    ? "店铺审核通过后即可发布商品"
                    : undefined
              }
              onClick={() => {
                setEditor(null);
                setStockTarget(null);
                setMixedDrawerOpen(false);
                setCreating({ open: true });
              }}
            >
              <Icon name="plus" size={16} />
              发布批发商品
            </button>
          </>
        }
      />
      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部商品",
            value: loadError ? "—" : counts.all,
            active: tab === "all",
            onClick: () => {
              setTab("all");
              setPage(1);
            },
          },
          {
            label: "在售中",
            value: loadError ? "—" : counts.published,
            dot: "green",
            active: tab === "published",
            onClick: () => {
              setTab("published");
              setPage(1);
            },
          },
          {
            label: "已下架",
            value: loadError ? "—" : counts.suspended,
            dot: "gray",
            active: tab === "suspended",
            onClick: () => {
              setTab("suspended");
              setPage(1);
            },
          },
          {
            label: "待审核",
            value: loadError ? "—" : counts.pending,
            dot: "orange",
            active: tab === "pending",
            onClick: () => {
              setTab("pending");
              setPage(1);
            },
          },
          {
            label: "驳回 / 需处理",
            value: loadError ? "—" : counts.abnormal,
            dot: "red",
            active: tab === "abnormal",
            onClick: () => {
              setTab("abnormal");
              setPage(1);
            },
          },
        ]}
      />
      <div className="supplier-filter-row offers-filter">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="搜索商品名称 / 货号 / 规格 / 代发厂家"
            aria-label="搜索报价商品"
          />
        </label>
        <select
          value={categoryFilter}
          onChange={(event) => {
            setCategoryFilter(event.target.value);
            setPage(1);
          }}
          aria-label="商品分类"
        >
          <option value="全部商品分类">全部商品分类</option>
          {categories.map((item) => (
            <option key={item} value={item}>
              {categoryLabelMap.get(item) ?? formatCategory(item)}
            </option>
          ))}
        </select>
        <select
          value={stockFilter}
          onChange={(event) => {
            setStockFilter(event.target.value);
            setPage(1);
          }}
          aria-label="库存来源"
        >
          <option value="全部库存来源">全部货源模式</option>
          <option value="自有库存">自有仓现货</option>
          <option value="厂家代发">厂家代发</option>
        </select>
        {(query ||
          categoryFilter !== "全部商品分类" ||
          stockFilter !== "全部库存来源") && (
          <button
            type="button"
            className="supplier-outline-button"
            onClick={() => {
              setQuery("");
              setCategoryFilter("全部商品分类");
              setStockFilter("全部库存来源");
              setPage(1);
            }}
          >
            重置筛选
          </button>
        )}
      </div>
      <section className="supplier-table-card offers-table-card">
        <SupplierTabs
          value={tab}
          onChange={(value) => {
            setTab(value);
            setPage(1);
          }}
          items={[
            { value: "all", label: "全部", count: counts.all },
            { value: "published", label: "在售", count: counts.published },
            { value: "suspended", label: "已下架", count: counts.suspended },
            { value: "pending", label: "待审核", count: counts.pending },
            { value: "abnormal", label: "需修改", count: counts.abnormal },
          ]}
        />
        {loadError && (
          <div className="supplier-card-error-pad">
            <QueryErrorBanner
              error={loadError}
              onRetry={() => void reloadCatalog()}
            />
          </div>
        )}
        {isTableLoading ? (
          <SupplierTableSkeleton rows={7} />
        ) : loadError ? null : (
          <>
            <div className="supplier-table offers-table">
              <div className="supplier-table-head">
                <label className="supplier-checkbox">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    aria-label="全选当前页"
                  />
                  <i />
                </label>
                <span>商品信息与货源</span>
                <span>货号 / 规格</span>
                <span>阶梯批发价</span>
                <span>起批规则</span>
                <span>可售库存</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {pageRows.map((product) => {
                const detail = resolveDetail(product);
                const dropship = isDropshipProduct(product);
                const showStock = hasProductInventoryAccess(product);
                const supplierName = detail?.supplierId
                  ? (supplierNameMap.get(detail.supplierId) ?? "合作厂家")
                  : "合作厂家";
                return (
                  <div className="supplier-table-row" key={product.id}>
                    <label className="supplier-checkbox">
                      <input
                        type="checkbox"
                        checked={selected.has(product.id)}
                        onChange={() => toggleOne(product.id)}
                        aria-label={`选择${product.title}`}
                      />
                      <i />
                    </label>
                    <button
                      type="button"
                      className="offer-product-cell"
                      onClick={() => {
                        setCreating({ open: false });
                        setMixedDrawerOpen(false);
                        setStockTarget(null);
                        setEditor({ product, initialTab: "pricing" });
                      }}
                    >
                      <MerchantProductVisual product={product} />
                      <span>
                        <b>{product.title}</b>
                        <small className="offer-meta-line">
                          <span>
                            {categoryLabelMap.get(product.category) ??
                              formatCategory(product.category)}
                          </span>
                          {dropship ? (
                            <i className="supplier-source-tag is-orange">
                              代发 · {supplierName}
                            </i>
                          ) : (
                            <i className="supplier-source-tag">自有仓</i>
                          )}
                          {detail?.mixedGroupId && (
                            <i className="supplier-source-tag is-blue">
                              支持混批
                            </i>
                          )}
                        </small>
                      </span>
                    </button>
                    <span className="offer-sku-cell">
                      <b>{product.skuCode || "标准款"}</b>
                      <small>
                        {product.specs ||
                          (categoryLabelMap.get(product.category) ??
                            formatCategory(product.category))}
                      </small>
                    </span>
                    <span className="offer-price-cell">
                      <b>{priceRange(product)}</b>
                      <small>
                        {(product.tiers?.length ?? 0) > 1
                          ? `${product.tiers?.length} 档阶梯价`
                          : "基准批发价"}
                      </small>
                      {product.originalPrice && (
                        <del>{price(product.originalPrice)}</del>
                      )}
                    </span>
                    <span className="offer-moq-cell">
                      <b>
                        {product.minOrderQty ?? 1} {product.unit ?? "件"}起批
                      </b>
                      <small>加购步长 {product.purchaseStep ?? 1}</small>
                    </span>
                    <span className="offer-stock-cell">
                      {showStock ? (
                        <>
                          <b>
                            {product.stock.toLocaleString()}{" "}
                            {product.unit ?? "件"}
                          </b>
                          <small>
                            已售 {(product.sold ?? 0).toLocaleString()}
                          </small>
                        </>
                      ) : (
                        <>
                          <b className="is-muted">—</b>
                          <small>
                            {canReadInventory ? "库存待同步" : "无库存权限"}
                          </small>
                        </>
                      )}
                    </span>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${productTone(
                          product,
                        )}`}
                      >
                        {product.status === "PUBLISHED"
                          ? "在售"
                          : product.status === "SUSPENDED"
                            ? "已下架"
                            : product.status === "PENDING_REVIEW"
                              ? "待审核"
                              : "已驳回"}
                      </i>
                      {product.reason && <small>{product.reason}</small>}
                    </span>
                    <span className="offer-actions">
                      <button
                        type="button"
                        onClick={() => {
                          setCreating({ open: false });
                          setMixedDrawerOpen(false);
                          setStockTarget(null);
                          setEditor({ product, initialTab: "pricing" });
                        }}
                      >
                        编辑报价
                      </button>
                      <button
                        type="button"
                        disabled={!canAdjustStock}
                        title={
                          canAdjustStock ? undefined : "当前岗位无库存调整权限"
                        }
                        onClick={() => {
                          setCreating({ open: false });
                          setMixedDrawerOpen(false);
                          setEditor(null);
                          setStockTarget(product);
                        }}
                      >
                        调库存
                      </button>
                      {canCreate && isMerchantActive && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditor(null);
                            setMixedDrawerOpen(false);
                            setStockTarget(null);
                            setCreating({
                              open: true,
                              seed: buildCloneSeed(product),
                            });
                          }}
                        >
                          发同款新规格
                        </button>
                      )}
                      {product.status === "PUBLISHED" && (
                        <button
                          type="button"
                          className="is-danger"
                          disabled={!canEdit}
                          onClick={() =>
                            void handleStatusChange(product, "SUSPENDED")
                          }
                        >
                          下架
                        </button>
                      )}
                      {(product.status === "REJECTED" ||
                        product.status === "SUSPENDED") && (
                        <button
                          type="button"
                          disabled={!canEdit || resubmittingId === product.id}
                          title={canEdit ? undefined : "当前岗位无商品提审权限"}
                          onClick={() => void handleResubmit(product)}
                        >
                          {resubmittingId === product.id
                            ? "提审中…"
                            : "重新提审"}
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {pageRows.length === 0 && (
                <EmptyState
                  title="没有匹配的批发商品"
                  desc="可点击右上角「发布批发商品」创建单规格或同款多规格商品，或切换筛选条件"
                />
              )}
            </div>
            <div className="supplier-table-footer">
              <div>
                <label className="supplier-checkbox compact">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    aria-label="底部全选"
                  />
                  <i />
                </label>
                <span>已选 {selected.size} 项</span>
                <button
                  type="button"
                  className={selected.size ? "is-primary" : ""}
                  disabled={!selected.size || !canEdit || batchBusy}
                  onClick={() => void batchResubmit()}
                >
                  批量重新提审
                </button>
                <button
                  type="button"
                  disabled={!selected.size || !canEdit || batchBusy}
                  onClick={() => void batchSuspend()}
                >
                  批量下架
                </button>
              </div>
              <div className="supplier-pagination">
                <span>共 {filtered.length} 条</span>
                {nextCursor && (
                  <button
                    type="button"
                    className="supplier-outline-button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                  >
                    {loadingMore ? "加载中…" : "加载更多"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                  aria-label="上一页"
                >
                  <Icon name="back" size={14} />
                </button>
                {Array.from({ length: pages }, (_, index) => index + 1)
                  .slice(0, 5)
                  .map((number) => (
                    <button
                      type="button"
                      key={number}
                      className={number === currentPage ? "is-active" : ""}
                      onClick={() => setPage(number)}
                    >
                      {number}
                    </button>
                  ))}
                <button
                  type="button"
                  disabled={currentPage >= pages}
                  onClick={() => setPage(currentPage + 1)}
                  aria-label="下一页"
                >
                  <Icon name="chevron" size={14} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {creating.open && (
        <WholesaleCreateDrawer
          merchantId={effectiveMerchantId}
          merchantName={
            merchantName || products[0]?.merchantName || "当前商家"
          }
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          mixedPolicies={mixedPolicies}
          seed={creating.seed}
          initialMode={creating.initialMode}
          defaultMixedGroupId={creating.defaultMixedGroupId}
          canCreate={canCreate && isMerchantActive}
          onOpenMixedSettings={() => {
            setCreating({ open: false });
            setMixedDrawerOpen(true);
          }}
          onClose={() => setCreating({ open: false })}
          onBatchItemCreated={(created, createdDetail) => {
            appendCreatedOffers([{ product: created, detail: createdDetail }]);
          }}
          onCompleted={async (count, usedBatchMode) => {
            setCreating({ open: false });
            setTab("all");
            await reloadCatalog();
            await onRefreshProducts?.();
            onNotify(
              usedBatchMode
                ? `已批量发布 ${count} 个同款多规格商品并提交平台审核`
                : creating.seed
                  ? "同款新规格已发布并提交审核"
                  : "批发商品已创建并提交平台审核",
              "success",
            );
          }}
        />
      )}

      {mixedDrawerOpen && (
        <MixedBatchPolicyDrawer
          merchantId={effectiveMerchantId}
          policies={mixedPolicies}
          offerDetails={offerDetails}
          canCreate={canCreate && isMerchantActive}
          onPolicyCreated={(createdPolicy) => {
            setMixedPolicies((prev) => [createdPolicy, ...prev]);
            onNotify("同店混批规则已创建生效", "success");
          }}
          onPublishWithPolicy={(policyId) => {
            setMixedDrawerOpen(false);
            setCreating({
              open: true,
              initialMode: "BATCH",
              defaultMixedGroupId: policyId,
            });
          }}
          onClose={() => setMixedDrawerOpen(false)}
        />
      )}

      {stockTarget && (
        <StockAdjustDrawer
          product={stockTarget}
          canAdjust={canAdjustStock}
          onClose={() => setStockTarget(null)}
          onAdjusted={async (snap) => {
            setInventoryKnownIds((prev) => new Set(prev).add(stockTarget.id));
            updateProduct({
              ...stockTarget,
              stock: Math.max(0, snap.onHand - snap.reserved),
              sold: snap.sold,
              inventoryVersion: snap.version,
              updatedAt: "刚刚",
            });
            setStockTarget(null);
            await onRefreshProducts?.();
            onNotify("批发商品库存已实时更新", "success");
          }}
        />
      )}

      {editor && (
        <QuoteEditor
          product={editor.product}
          initialTab={editor.initialTab}
          initialDetail={resolveDetail(editor.product)}
          hasStockAccess={hasProductInventoryAccess(editor.product)}
          canReadInventory={canReadInventory}
          suppliers={suppliers}
          categoryLabel={
            categoryLabelMap.get(editor.product.category) ??
            formatCategory(editor.product.category)
          }
          canEdit={canEdit}
          canClone={canCreate && isMerchantActive}
          onCloneVariant={() => {
            const target = editor.product;
            setEditor(null);
            setCreating({ open: true, seed: buildCloneSeed(target) });
          }}
          onClose={() => setEditor(null)}
          onResubmit={
            editor.product.status === "REJECTED" ||
            editor.product.status === "SUSPENDED"
              ? async () => {
                  await handleResubmit(editor.product);
                  setEditor(null);
                }
              : undefined
          }
          onSaved={(updated, updatedDetail) => {
            if (updatedDetail) {
              setOfferDetails((prev) => {
                const next = new Map(prev);
                next.set(updatedDetail.id, updatedDetail);
                return next;
              });
            }
            updateProduct(updated);
            setEditor(null);
            void reloadCatalog();
            void onRefreshProducts?.();
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
