import { useCallback, useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { EmptyState, Icon, formatCategory } from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
  PriceTier,
  Product,
  ProductStatus,
  SupplierItem,
  ToastMessage,
} from "../../types";
import { FulfillmentModeFields } from "./FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "./ProductGalleryUploader";
import {
  adjustMerchantStock,
  createWholesaleOffer,
  formatMerchantError,
  loadInventoryItem,
  loadMerchantOfferDetail,
  loadMerchantOffersMap,
  loadMerchantStorefront,
  loadMerchantSuppliers,
  loadSceneCategories,
  resubmitMerchantListing,
  reviseMerchantWholesale,
  suspendMerchantListing,
  uploadProductImage,
  type InventorySnapshot,
  type MerchantWholesaleDetail,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  price,
  priceRange,
} from "./shared";

type QuoteTab = "all" | "published" | "suspended" | "pending" | "abnormal";
type EditorTab = "pricing" | "profile";

interface WholesaleCloneSeed {
  spuId: string;
  title: string;
  category: string;
  unit: string;
  minOrderQty: number;
  purchaseStep: number;
  tiers: PriceTier[];
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  description: string;
  images: GalleryImageItem[];
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
}

const WHOLESALE_UNIT_PILLS = ["箱", "件", "包", "套", "卷", "个"];
const STOCK_DELTA_PILLS = [10, 50, 100, 500];
const STOCK_REASON_PILLS: Array<{ label: string; dir: "ADD" | "SUB"; text: string }> = [
  { label: "到货入库", dir: "ADD", text: "新批次到货入库" },
  { label: "日常补货", dir: "ADD", text: "仓库日常补货上架" },
  { label: "盘点核减", dir: "SUB", text: "仓库定期盘点核减" },
  { label: "破损损耗", dir: "SUB", text: "包装破损损耗核减" },
];

const formatDiscountTag = (basePrice: number, tierPrice: number): string => {
  if (!Number.isFinite(basePrice) || basePrice <= 0) return "";
  if (!Number.isFinite(tierPrice) || tierPrice <= 0 || tierPrice >= basePrice) {
    return "";
  }
  const fold = (tierPrice / basePrice) * 10;
  if (fold >= 9.95) return "";
  return `${fold.toFixed(1).replace(/\.0$/, "")}折`;
};

const parseSpecsText = (specs?: string): Array<{ key: string; value: string }> => {
  if (!specs) return [{ key: "", value: "" }];
  const pairs = specs
    .split("·")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const idx = chunk.indexOf("：");
      if (idx > 0) {
        return {
          key: chunk.slice(0, idx).trim(),
          value: chunk.slice(idx + 1).trim(),
        };
      }
      return { key: "规格", value: chunk };
    });
  return pairs.length > 0 ? pairs : [{ key: "", value: "" }];
};

const productTone = (product: Product) => {
  if (product.status === "PUBLISHED") return "green";
  if (product.status === "PENDING_REVIEW") return "orange";
  if (
    product.status === "SUSPENDED" ||
    product.status === "REJECTED" ||
    product.quoteStatus === "ABNORMAL"
  ) {
    return "red";
  }
  return "gray";
};

export function OffersPage({
  products,
  merchantId,
  merchantName,
  merchantState,
  permissions,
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
  permissions?: string[];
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
  }>({ open: false });
  const [stockTarget, setStockTarget] = useState<Product | null>(null);
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  const [approvedCategories, setApprovedCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [offerDetails, setOfferDetails] = useState<
    Map<string, MerchantWholesaleDetail>
  >(() => new Map());
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const effectiveMerchantId =
    merchantId || products[0]?.merchantId || "m-001";
  const canCreate =
    !permissions || permissions.includes("merchant.wholesale.create");
  const canEdit =
    !permissions || permissions.includes("merchant.wholesale.edit");
  const canAdjustStock =
    !permissions || permissions.includes("merchant.inventory.adjust");
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  const reloadMeta = useCallback(async () => {
    const [cats, shop, sups, detailsMap] = await Promise.all([
      loadSceneCategories("WHOLESALE").catch(() => [] as CategoryOption[]),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId).catch(() => null)
        : Promise.resolve(null),
      loadMerchantSuppliers(effectiveMerchantId).catch(() => [] as SupplierItem[]),
      loadMerchantOffersMap(effectiveMerchantId),
    ]);
    setCategoryOptions(cats);
    if (shop?.categories?.length) {
      setApprovedCategories(shop.categories);
    }
    setSuppliers(sups);
    if (detailsMap.size > 0) {
      setOfferDetails((prev) => {
        const merged = new Map(prev);
        for (const [k, v] of detailsMap.entries()) {
          merged.set(k, v);
        }
        return merged;
      });
    }
  }, [effectiveMerchantId]);

  useEffect(() => {
    void reloadMeta();
  }, [reloadMeta, products.length]);

  const categoryLabelMap = useMemo(
    () => new Map(categoryOptions.map((item) => [item.code, item.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const wholesale = useMemo(
    () => products.filter((product) => product.mode === "wholesale"),
    [products],
  );

  const resolveDetail = useCallback(
    (product: Product): MerchantWholesaleDetail | undefined =>
      offerDetails.get(product.offerId || product.id) ??
      offerDetails.get(product.id),
    [offerDetails],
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
  const updateProduct = (updated: Product) => {
    onProductsChange(
      products.map((product) =>
        product.id === updated.id ? updated : product,
      ),
    );
  };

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
    return {
      spuId: detail?.spuId || `SPU-${product.id.toUpperCase()}`,
      title: product.title,
      category: product.category,
      unit: product.unit ?? detail?.unit ?? "件",
      minOrderQty: product.minOrderQty ?? detail?.minOrderQty ?? 1,
      purchaseStep: product.purchaseStep ?? detail?.purchaseStep ?? 1,
      tiers: product.tiers?.length
        ? product.tiers
        : [{ threshold: 1, unitPrice: product.price }],
      deliveryMethods: detail?.deliveryMethods ?? ["SHIP", "PICKUP"],
      deliveryFeeYuan:
        detail != null ? String(detail.deliveryFeeCents / 100) : "0",
      description: detail?.description ?? "",
      images: imgs,
      fulfillmentMode: detail?.fulfillmentMode ?? "COMPANY_WAREHOUSE",
      supplierId: detail?.supplierId ?? "",
      supplierSkuCode: detail?.supplierSkuCode ?? "",
      supplierCostYuan:
        detail?.supplierCostCents != null
          ? (detail.supplierCostCents / 100).toFixed(2)
          : "",
    };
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
      for (const product of targets) await onStatus(product, "SUSPENDED");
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
      onProductsChange(
        products.map((item) =>
          targetIds.has(item.id)
            ? {
                ...item,
                status: "PENDING_REVIEW",
                quoteStatus: "PENDING",
                reason: undefined,
                updatedAt: "刚刚",
              }
            : item,
        ),
      );
      setSelected(new Set());
      await onRefreshProducts?.();
      onNotify(`已批量提交 ${targets.length} 个商品重新审核`, "success");
    } catch (error) {
      onNotify(formatMerchantError(error, "批量提审失败"), "warning");
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="supplier-list-page offers-page">
      <SupplierPageHeading
        title="商品与报价"
        action={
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
              setCreating({ open: true });
            }}
          >
            <Icon name="plus" size={16} />
            发布批发商品
          </button>
        }
      />
      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部商品",
            value: counts.all,
            active: tab === "all",
            onClick: () => {
              setTab("all");
              setPage(1);
            },
          },
          {
            label: "在售中",
            value: counts.published,
            dot: "green",
            active: tab === "published",
            onClick: () => {
              setTab("published");
              setPage(1);
            },
          },
          {
            label: "已下架",
            value: counts.suspended,
            dot: "gray",
            active: tab === "suspended",
            onClick: () => {
              setTab("suspended");
              setPage(1);
            },
          },
          {
            label: "待审核",
            value: counts.pending,
            dot: "orange",
            active: tab === "pending",
            onClick: () => {
              setTab("pending");
              setPage(1);
            },
          },
          {
            label: "驳回 / 需处理",
            value: counts.abnormal,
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
        {loading ? (
          <SupplierTableSkeleton rows={7} />
        ) : (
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
                    <b>
                      {product.stock.toLocaleString()} {product.unit ?? "件"}
                    </b>
                    <small>已售 {(product.sold ?? 0).toLocaleString()}</small>
                  </span>
                  <span>
                    <i
                      className={`supplier-status-pill tone-${productTone(product)}`}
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
                        onClick={() => void onStatus(product, "SUSPENDED")}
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
                        {resubmittingId === product.id ? "提审中…" : "重新提审"}
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
            {pageRows.length === 0 && (
              <EmptyState
                title="没有匹配的批发商品"
                desc="可点击右上角「发布批发商品」创建新商品，或切换筛选条件"
              />
            )}
          </div>
        )}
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
      </section>

      {creating.open && (
        <WholesaleCreateDrawer
          merchantId={effectiveMerchantId}
          merchantName={merchantName || products[0]?.merchantName || "当前商家"}
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          seed={creating.seed}
          canCreate={canCreate && isMerchantActive}
          onClose={() => setCreating({ open: false })}
          onCreated={async (created, createdDetail) => {
            setOfferDetails((prev) => {
              const next = new Map(prev);
              next.set(createdDetail.id, createdDetail);
              return next;
            });
            onProductsChange([created, ...products]);
            setCreating({ open: false });
            setTab("all");
            await onRefreshProducts?.();
            onNotify(
              creating.seed
                ? "同款新规格已发布并提交审核"
                : "批发商品已创建并提交平台审核",
              "success",
            );
          }}
        />
      )}

      {stockTarget && (
        <StockAdjustDrawer
          product={stockTarget}
          canAdjust={canAdjustStock}
          onClose={() => setStockTarget(null)}
          onAdjusted={async (snap) => {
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
            void onRefreshProducts?.();
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

function WholesaleCreateDrawer({
  merchantId,
  merchantName,
  categoryOptions,
  approvedCategories,
  suppliers,
  seed,
  canCreate,
  onClose,
  onCreated,
}: {
  merchantId: string;
  merchantName: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  seed?: WholesaleCloneSeed;
  canCreate: boolean;
  onClose: () => void;
  onCreated: (
    product: Product,
    detail: MerchantWholesaleDetail,
  ) => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const [category, setCategory] = useState(
    () => seed?.category || selectableCategories[0]?.code || "GENERAL",
  );
  const [title, setTitle] = useState(() => seed?.title ?? "");
  const [spuId, setSpuId] = useState(
    () => seed?.spuId || `SPU-${Date.now().toString(36).toUpperCase()}`,
  );
  const [skuCode, setSkuCode] = useState(
    () => `SKU-${Date.now().toString(36).toUpperCase()}`,
  );
  const [showCustomCodes, setShowCustomCodes] = useState(() => Boolean(seed));
  const [unit, setUnit] = useState(() => seed?.unit ?? "箱");
  const [minOrderQty, setMinOrderQty] = useState(() =>
    String(seed?.minOrderQty ?? 10),
  );
  const [purchaseStep, setPurchaseStep] = useState(() =>
    String(seed?.purchaseStep ?? 5),
  );
  const [tiers, setTiers] = useState<
    Array<{ threshold: string; unitPrice: string }>
  >(() =>
    seed?.tiers?.length
      ? seed.tiers.map((t, idx) => ({
          threshold: idx === 0 ? "1" : String(t.threshold),
          unitPrice: String(t.unitPrice),
        }))
      : [
          { threshold: "1", unitPrice: "32.00" },
          { threshold: "50", unitPrice: "28.50" },
        ],
  );
  const [specs, setSpecs] = useState<Array<{ key: string; value: string }>>([
    { key: seed ? "规格" : "", value: "" },
  ]);
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>(
    () => seed?.fulfillmentMode ?? "COMPANY_WAREHOUSE",
  );
  const [supplierId, setSupplierId] = useState(
    () =>
      seed?.supplierId ||
      suppliers.find((s) => s.state === "ACTIVE")?.id ||
      "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState(
    () => seed?.supplierSkuCode ?? "",
  );
  const [supplierCostYuan, setSupplierCostYuan] = useState(
    () => seed?.supplierCostYuan ?? "",
  );
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => {
      if (seed?.fulfillmentMode === "SUPPLIER_DROPSHIP") {
        return new Set(["SHIP"]);
      }
      return new Set(seed?.deliveryMethods ?? ["SHIP", "PICKUP"]);
    },
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState(
    () => seed?.deliveryFeeYuan ?? "15",
  );
  const [initialStock, setInitialStock] = useState("200");
  const [description, setDescription] = useState(() => seed?.description ?? "");
  const [images, setImages] = useState<GalleryImageItem[]>(
    () => seed?.images ?? [],
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (
      !seed &&
      selectableCategories.length > 0 &&
      !selectableCategories.some((item) => item.code === category)
    ) {
      setCategory(selectableCategories[0].code);
    }
  }, [selectableCategories, category, seed]);

  const handleFulfillmentModeChange = (nextMode: FulfillmentMode) => {
    setFulfillmentMode(nextMode);
    if (nextMode === "SUPPLIER_DROPSHIP") {
      setDeliveryMethods(new Set(["SHIP"]));
      if (!supplierId) {
        const firstActive = suppliers.find((s) => s.state === "ACTIVE");
        if (firstActive) setSupplierId(firstActive.id);
      }
    }
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张商品实拍图");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const uploaded: GalleryImageItem[] = [];
      for (const file of files) {
        const evidenceId = api.isLive()
          ? await uploadProductImage(file)
          : `mock_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        uploaded.push({
          id: evidenceId,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      setImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      setError(formatMerchantError(cause, "商品图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const setPrimaryImage = (id: string) => {
    setImages((prev) => {
      const hit = prev.find((img) => img.id === id);
      if (!hit) return prev;
      return [hit, ...prev.filter((img) => img.id !== id)];
    });
  };

  const removeImage = (id: string) => {
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  const toggleDelivery = (method: DeliveryMethod) => {
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && method === "PICKUP") return;
    setDeliveryMethods((prev) => {
      const next = new Set(prev);
      if (next.has(method)) next.delete(method);
      else next.add(method);
      return next;
    });
  };

  const addTier = () => {
    setTiers((prev) => {
      const last = prev[prev.length - 1];
      const nextThreshold = Math.max(10, (Number(last?.threshold) || 1) * 2);
      const nextPrice = Math.max(
        0.01,
        Number(((Number(last?.unitPrice) || 10) * 0.95).toFixed(2)),
      );
      return [
        ...prev,
        { threshold: String(nextThreshold), unitPrice: nextPrice.toFixed(2) },
      ];
    });
  };

  const basePriceNum = Number.parseFloat(tiers[0]?.unitPrice ?? "0");

  const submit = async () => {
    if (!canCreate) {
      setError("当前账号无权发布批发商品或商家未处于营业状态");
      return;
    }
    if (!category || /[\u4e00-\u9fa5]/.test(category)) {
      setError("请选择有效的商品分类");
      return;
    }
    if (!title.trim()) {
      setError("请填写批发商品标题");
      return;
    }
    if (!spuId.trim()) {
      setError("请填写同款款号");
      return;
    }
    if (!skuCode.trim()) {
      setError("请填写唯一的规格货号");
      return;
    }
    if (!unit.trim()) {
      setError("请填写计价单位（如：件、箱、包）");
      return;
    }
    const moq = Number(minOrderQty);
    const step = Number(purchaseStep);
    const stock = Number(initialStock);
    const feeYuan = Number(deliveryFeeYuan);
    if (!Number.isInteger(moq) || moq < 1) {
      setError("最小起批量必须为大于等于 1 的整数");
      return;
    }
    if (!Number.isInteger(step) || step < 1) {
      setError("加购步长必须为大于等于 1 的整数");
      return;
    }
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) {
      setError("初始库存必须为 0 - 1,000,000 之间的整数");
      return;
    }
    if (!Number.isFinite(feeYuan) || feeYuan < 0) {
      setError("运费金额不能为负数");
      return;
    }
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && !supplierId.trim()) {
      setError("请选择合作代发供应商");
      return;
    }
    const resolvedCostCents =
      fulfillmentMode === "SUPPLIER_DROPSHIP" && supplierCostYuan.trim()
        ? Math.round(Number.parseFloat(supplierCostYuan) * 100)
        : null;
    if (
      resolvedCostCents !== null &&
      (!Number.isFinite(resolvedCostCents) || resolvedCostCents < 0)
    ) {
      setError("请填写有效的代发结算底价");
      return;
    }
    const activeMethods: DeliveryMethod[] =
      fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(deliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少选择一种交付方式（快递发货 / 到店自提）");
      return;
    }
    if (images.length === 0) {
      setError("请至少上传 1 张商品实拍图");
      return;
    }

    const parsedTiers: Array<{
      threshold: number;
      unitPriceCents: number;
      unitPrice: number;
    }> = [];
    for (let i = 0; i < tiers.length; i += 1) {
      const th = i === 0 ? 1 : Number(tiers[i].threshold);
      const up = Number.parseFloat(tiers[i].unitPrice);
      const cents = Math.round(up * 100);
      if (!Number.isInteger(th) || th < 1) {
        setError(`第 ${i + 1} 档起订数量必须为正整数`);
        return;
      }
      if (!Number.isFinite(up) || cents <= 0) {
        setError(`第 ${i + 1} 档单价必须大于 0`);
        return;
      }
      if (i > 0 && th <= parsedTiers[i - 1].threshold) {
        setError("阶梯起订数量必须严格递增");
        return;
      }
      if (i > 0 && cents > parsedTiers[i - 1].unitPriceCents) {
        setError("阶梯单价不能高于前一档");
        return;
      }
      parsedTiers.push({
        threshold: th,
        unitPriceCents: cents,
        unitPrice: cents / 100,
      });
    }

    const specsRecord: Record<string, string> = {};
    for (const pair of specs) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (!k && !v) continue;
      if (!k || !v) {
        setError("商品规格项需同时填写规格名与规格值，或清空整行");
        return;
      }
      specsRecord[k] = v;
    }

    const effectiveSpuId = spuId.trim();
    const effectiveSkuCode = skuCode.trim();
    const effectiveDesc =
      description.trim() || `${title.trim()}，${moq}${unit.trim()}起批，品质直供`;

    setError("");
    setSubmitting(true);
    try {
      let createdId = `off_${Date.now()}`;
      if (api.isLive()) {
        const res = await createWholesaleOffer({
          merchantId,
          spuId: effectiveSpuId,
          skuCode: effectiveSkuCode,
          title: title.trim(),
          category,
          unit: unit.trim(),
          minOrderQty: moq,
          purchaseStep: step,
          tiers: parsedTiers.map((t) => ({
            threshold: t.threshold,
            unitPriceCents: t.unitPriceCents,
          })),
          mixedGroupId: "",
          specs: specsRecord,
          deliveryMethods: activeMethods,
          deliveryFeeCents: Math.round(feeYuan * 100),
          stock,
          description: effectiveDesc,
          images: images.map((img) => img.id),
          fulfillmentMode,
          supplierId:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
          supplierSkuCode:
            fulfillmentMode === "SUPPLIER_DROPSHIP"
              ? supplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        });
        if (res && typeof (res as { id?: string }).id === "string") {
          createdId = (res as { id: string }).id;
        }
      }
      const specsText = Object.entries(specsRecord)
        .map(([k, v]) => `${k}：${v}`)
        .join(" · ");
      const createdDetail: MerchantWholesaleDetail = {
        id: createdId,
        version: 0,
        merchantId,
        spuId: effectiveSpuId,
        skuCode: effectiveSkuCode,
        title: title.trim(),
        category,
        unit: unit.trim(),
        minOrderQty: moq,
        purchaseStep: step,
        tiers: parsedTiers.map((t) => ({
          threshold: t.threshold,
          unitPriceCents: t.unitPriceCents,
        })),
        mixedGroupId: "",
        deliveryMethods: activeMethods,
        deliveryFeeCents: Math.round(feeYuan * 100),
        description: effectiveDesc,
        images: images.map((img) => img.id),
        specs: specsRecord,
        fulfillmentMode,
        supplierId:
          fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
        supplierSkuCode:
          fulfillmentMode === "SUPPLIER_DROPSHIP"
            ? supplierSkuCode.trim()
            : "",
        supplierCostCents: resolvedCostCents,
      };
      await onCreated(
        {
          id: createdId,
          listingId: createdId,
          stockId: createdId,
          offerId: createdId,
          offerVersion: 0,
          listingVersion: 0,
          contentVersion: 0,
          inventoryVersion: 0,
          title: title.trim(),
          mode: "wholesale",
          status: "PENDING_REVIEW",
          merchantId,
          merchantName,
          category,
          price:
            parsedTiers[parsedTiers.length - 1]?.unitPrice ??
            parsedTiers[0].unitPrice,
          stock,
          sold: 0,
          updatedAt: "刚刚",
          cover: title.trim().slice(0, 1) || "品",
          accent: "mint",
          minOrderQty: moq,
          purchaseStep: step,
          skuCount: 1,
          skuCode: effectiveSkuCode,
          specs: specsText,
          unit: unit.trim(),
          tiers: parsedTiers.map((t) => ({
            threshold: t.threshold,
            unitPrice: t.unitPrice,
          })),
          quoteStatus: "PENDING",
          stockSource:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
          evidenceId: images[0]?.id,
          imageUrl: images[0]?.previewUrl,
        },
        createdDetail,
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "发布批发商品失败"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SupplierDrawer
      title={seed ? "发布同款新规格" : "发布批发商品"}
      subtitle={
        seed
          ? `复用同款款号 ${spuId}，补充新规格与价格即可上架`
          : "支持自有仓现货或合作厂家一件代发，提交审核通过即可开售"
      }
      onClose={onClose}
      className="quote-editor-drawer wholesale-create-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
            onModeChange={handleFulfillmentModeChange}
            onSupplierIdChange={setSupplierId}
            onSupplierSkuCodeChange={setSupplierSkuCode}
            onSupplierCostYuanChange={setSupplierCostYuan}
          />
        </div>

        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              商品标题 <em>*</em>
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：加厚五层瓦楞快递打包纸箱 60×40×50cm"
              aria-label="批发商品标题"
            />
          </label>
          <label className="supplier-form-field">
            <span>
              商品分类 <em>*</em>
            </span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="批发商品分类"
            >
              {selectableCategories.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name || formatCategory(item.code)}
                </option>
              ))}
            </select>
          </label>
          <div className="supplier-form-field">
            <span>
              计价单位 <em>*</em>
            </span>
            <input
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="如：箱、件、包"
              aria-label="计价单位"
            />
            <div className="quick-pill-bar">
              {WHOLESALE_UNIT_PILLS.map((pill) => (
                <button
                  type="button"
                  key={pill}
                  className={`quick-pill ${unit === pill ? "is-active" : ""}`}
                  onClick={() => setUnit(pill)}
                >
                  {pill}
                </button>
              ))}
            </div>
          </div>
          <label className="supplier-form-field">
            <span>
              最小起批量 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={minOrderQty}
                inputMode="numeric"
                onChange={(e) => setMinOrderQty(e.target.value)}
                aria-label="最小起订量"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          <label className="supplier-form-field">
            <span>
              加购步长 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={purchaseStep}
                inputMode="numeric"
                onChange={(e) => setPurchaseStep(e.target.value)}
                aria-label="加购步长"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          <label className="supplier-form-field">
            <span>
              初始可售库存 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={initialStock}
                inputMode="numeric"
                onChange={(e) => setInitialStock(e.target.value)}
                aria-label="初始库存"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          <label className="supplier-form-field">
            <span>
              单笔运费（元） <em>*</em>
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={deliveryFeeYuan}
                inputMode="decimal"
                onChange={(e) => setDeliveryFeeYuan(e.target.value)}
                aria-label="单笔运费"
              />
            </div>
          </label>

          <div className="supplier-field-span-2">
            <button
              type="button"
              className="optional-toggle-btn"
              onClick={() => setShowCustomCodes((prev) => !prev)}
            >
              <span>款号与店内货号（自动生成 {skuCode}）</span>
              <Icon name="chevron" size={14} />
            </button>
            {showCustomCodes && (
              <div className="quote-field-grid mt-10">
                <label className="supplier-form-field">
                  <span>同款款号</span>
                  <input
                    value={spuId}
                    onChange={(e) => setSpuId(e.target.value)}
                    placeholder="同款多规格共用款号"
                    aria-label="SPU编码"
                  />
                </label>
                <label className="supplier-form-field">
                  <span>店内规格货号</span>
                  <input
                    value={skuCode}
                    onChange={(e) => setSkuCode(e.target.value)}
                    placeholder="店内唯一的规格货号"
                    aria-label="SKU编码"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>阶梯批发价设置</b>
            <small>设置多档批发折扣，鼓励采购商整箱大批量拿货</small>
          </div>
          <div className="quote-tier-editor">
            <div className="quote-tier-row is-head">
              <span>起批档位（{unit || "件"}）</span>
              <span>含税单价（元/{unit || "件"}）</span>
              <span />
            </div>
            {tiers.map((tier, index) => {
              const disc =
                index > 0
                  ? formatDiscountTag(
                      basePriceNum,
                      Number.parseFloat(tier.unitPrice),
                    )
                  : "";
              return (
                <div className="quote-tier-row" key={index}>
                  {index === 0 ? (
                    <span className="quote-tier-base-badge">基准批发价</span>
                  ) : (
                    <label className="quote-tier-input">
                      <small>满</small>
                      <input
                        value={tier.threshold}
                        inputMode="numeric"
                        aria-label={`新建第${index + 1}档数量`}
                        onChange={(e) =>
                          setTiers((prev) =>
                            prev.map((row, idx) =>
                              idx === index
                                ? { ...row, threshold: e.target.value }
                                : row,
                            ),
                          )
                        }
                      />
                    </label>
                  )}
                  <label className="quote-tier-input">
                    <small>¥</small>
                    <input
                      value={tier.unitPrice}
                      inputMode="decimal"
                      aria-label={`新建第${index + 1}档单价`}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((row, idx) =>
                            idx === index
                              ? { ...row, unitPrice: e.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                    {disc && <em className="tier-discount-tag">{disc}</em>}
                  </label>
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={index === 0}
                    aria-label={`移除第${index + 1}档`}
                    onClick={() =>
                      setTiers((prev) => prev.filter((_, idx) => idx !== index))
                    }
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="quote-add-tier"
            disabled={tiers.length >= 30}
            onClick={addTier}
          >
            <Icon name="plus" size={15} />
            添加阶梯价档位
          </button>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>规格参数（选填，最多 10 项）</b>
            <small>同款不同规格在买家端详情页自动聚合展示</small>
          </div>
          <div className="merchant-kv-list">
            {specs.map((pair, idx) => (
              <div className="merchant-kv-row" key={idx}>
                <input
                  value={pair.key}
                  onChange={(e) =>
                    setSpecs((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, key: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="规格名（如：容量 / 尺码）"
                  aria-label={`规格名${idx + 1}`}
                />
                <input
                  value={pair.value}
                  onChange={(e) =>
                    setSpecs((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="规格值（如：500ml / 特硬五层）"
                  aria-label={`规格值${idx + 1}`}
                />
                <button
                  type="button"
                  className="quote-tier-delete"
                  onClick={() =>
                    setSpecs((prev) =>
                      prev.length === 1
                        ? [{ key: "", value: "" }]
                        : prev.filter((_, i) => i !== idx),
                    )
                  }
                  aria-label={`删除规格${idx + 1}`}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </div>
          {specs.length < 10 && (
            <button
              type="button"
              className="quote-add-tier"
              onClick={() =>
                setSpecs((prev) => [...prev, { key: "", value: "" }])
              }
            >
              <Icon name="plus" size={15} />
              添加规格属性
            </button>
          )}
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>交付方式与商品实拍图</b>
            <small>第 1 张默认设为主图，支持拖拽上传与一键设为主图</small>
          </div>
          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>快递物流发货</span>
            </label>
            <label
              className={`merchant-check-chip ${
                fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
              }`}
            >
              <input
                type="checkbox"
                disabled={fulfillmentMode === "SUPPLIER_DROPSHIP"}
                checked={
                  fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                  deliveryMethods.has("PICKUP")
                }
                onChange={() => toggleDelivery("PICKUP")}
              />
              <span>支持到店自提</span>
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={setPrimaryImage}
            onRemove={removeImage}
          />

          <label className="supplier-form-field">
            <span>采购说明（选填）</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="如整箱装箱数、发货截单时效与开票说明"
              aria-label="商品详情描述"
            />
          </label>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={!canCreate || uploading || submitting}
          onClick={() => void submit()}
        >
          {submitting ? "提交中…" : "确认发布并送审"}
        </button>
      </div>
    </SupplierDrawer>
  );
}

function StockAdjustDrawer({
  product,
  canAdjust,
  onClose,
  onAdjusted,
}: {
  product: Product;
  canAdjust: boolean;
  onClose: () => void;
  onAdjusted: (snapshot: InventorySnapshot) => Promise<void> | void;
}) {
  const stockId = product.stockId || product.offerId || product.id;
  const [snapshot, setSnapshot] = useState<InventorySnapshot>(() => ({
    id: stockId,
    version: product.inventoryVersion ?? 0,
    merchantId: product.merchantId,
    onHand: product.stock,
    reserved: 0,
    sold: product.sold ?? 0,
    replenishable: true,
  }));
  const [loadingSnap, setLoadingSnap] = useState(() => api.isLive());
  const [direction, setDirection] = useState<"ADD" | "SUB">("ADD");
  const [quantity, setQuantity] = useState("50");
  const [reason, setReason] = useState("新批次到货入库");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    setLoadingSnap(true);
    loadInventoryItem(stockId)
      .then((item) => {
        if (!cancelled) setSnapshot(item);
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(formatMerchantError(cause, "读取实时库存失败"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSnap(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stockId]);

  const submit = async () => {
    if (!canAdjust) {
      setError("当前账号没有库存调整权限");
      return;
    }
    const num = Number(quantity);
    if (!Number.isInteger(num) || num <= 0) {
      setError("调整数量必须为正整数");
      return;
    }
    const delta = direction === "ADD" ? num : -num;
    if (direction === "ADD" && !snapshot.replenishable) {
      setError("该库存项不支持补货增加");
      return;
    }
    if (snapshot.onHand + delta < snapshot.reserved) {
      setError(
        `扣减后实物在库（${snapshot.onHand + delta}）不能低于买家已锁定的待发库存（${snapshot.reserved}）`,
      );
      return;
    }
    if (!reason.trim()) {
      setError("请选择或填写库存变动原因");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const updated = api.isLive()
        ? await adjustMerchantStock({
            stockId: snapshot.id,
            expectedVersion: snapshot.version,
            delta,
            reason: reason.trim(),
          })
        : {
            ...snapshot,
            version: snapshot.version + 1,
            onHand: snapshot.onHand + delta,
          };
      await onAdjusted(updated);
    } catch (cause) {
      setError(formatMerchantError(cause, "库存调整失败"));
    } finally {
      setBusy(false);
    }
  };

  const available = Math.max(0, snapshot.onHand - snapshot.reserved);
  const nextAvailable =
    Number.isInteger(Number(quantity)) && Number(quantity) > 0
      ? Math.max(
          0,
          snapshot.onHand +
            (direction === "ADD" ? Number(quantity) : -Number(quantity)) -
            snapshot.reserved,
        )
      : null;

  return (
    <SupplierDrawer
      title="快捷调整库存"
      subtitle={product.title}
      onClose={onClose}
      className="quote-editor-drawer stock-adjust-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="merchant-stat-boxes">
          <div>
            <span>实物在库</span>
            <b>{loadingSnap ? "…" : snapshot.onHand.toLocaleString()}</b>
          </div>
          <div>
            <span>锁定待发</span>
            <b>{loadingSnap ? "…" : snapshot.reserved.toLocaleString()}</b>
          </div>
          <div>
            <span>当前可售</span>
            <b className="is-accent">
              {loadingSnap ? "…" : available.toLocaleString()}
            </b>
          </div>
          <div>
            <span>调整后可售</span>
            <b className="is-accent">
              {nextAvailable != null
                ? `${nextAvailable.toLocaleString()} ${product.unit ?? "件"}`
                : "—"}
            </b>
          </div>
        </div>

        <div className="quote-editor-section">
          <h3>一键选择变动原因</h3>
          <div className="quick-pill-bar mb-10">
            {STOCK_REASON_PILLS.map((item) => (
              <button
                type="button"
                key={item.label}
                className={`quick-pill ${
                  reason === item.text && direction === item.dir
                    ? "is-active"
                    : ""
                }`}
                onClick={() => {
                  setDirection(item.dir);
                  setReason(item.text);
                }}
              >
                {item.dir === "ADD" ? `+ ${item.label}` : `- ${item.label}`}
              </button>
            ))}
          </div>

          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={direction === "ADD"}
                onChange={() => setDirection("ADD")}
              />
              <i />
              <span>增加入库（+）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={direction === "SUB"}
                onChange={() => setDirection("SUB")}
              />
              <i />
              <span>盘亏核减（-）</span>
            </label>
          </div>

          <div className="quote-field-grid">
            <div className="supplier-form-field supplier-field-span-2">
              <span>
                本次{direction === "ADD" ? "入库补货" : "盘亏核减"}数量 <em>*</em>
              </span>
              <div className="supplier-suffix-input">
                <input
                  value={quantity}
                  inputMode="numeric"
                  onChange={(e) => setQuantity(e.target.value)}
                  aria-label="本次调整数量"
                />
                <i>{product.unit ?? "件"}</i>
              </div>
              <div className="quick-pill-bar">
                {STOCK_DELTA_PILLS.map((deltaVal) => (
                  <button
                    type="button"
                    key={deltaVal}
                    className={`quick-pill ${
                      Number(quantity) === deltaVal ? "is-active" : ""
                    }`}
                    onClick={() => setQuantity(String(deltaVal))}
                  >
                    {direction === "ADD" ? `+${deltaVal}` : `-${deltaVal}`}
                  </button>
                ))}
              </div>
            </div>

            <label className="supplier-form-field supplier-field-span-2">
              <span>
                变动备注 <em>*</em>
              </span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="例如：新批次到货入库 / 仓库盘点核减"
                aria-label="库存调整原因"
              />
            </label>
          </div>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={!canAdjust || loadingSnap || busy}
          onClick={() => void submit()}
        >
          {busy ? "提交中…" : "确认更新库存"}
        </button>
      </div>
    </SupplierDrawer>
  );
}

function QuoteEditor({
  product,
  initialTab = "pricing",
  initialDetail,
  suppliers,
  categoryLabel,
  canEdit,
  canClone,
  onCloneVariant,
  onClose,
  onResubmit,
  onSaved,
  onNotify,
}: {
  product: Product;
  initialTab?: EditorTab;
  initialDetail?: MerchantWholesaleDetail;
  suppliers: SupplierItem[];
  categoryLabel: string;
  canEdit: boolean;
  canClone: boolean;
  onCloneVariant: () => void;
  onClose: () => void;
  onResubmit?: () => Promise<void> | void;
  onSaved: (product: Product, detail?: MerchantWholesaleDetail) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [activeTab, setActiveTab] = useState<EditorTab>(initialTab);

  // Tab 1: Pricing & MOQ
  const seedTiers = product.tiers?.length
    ? product.tiers
    : [{ threshold: 1, unitPrice: product.price }];
  const [mode, setMode] = useState<"SINGLE" | "TIER">(
    seedTiers.length > 1 ? "TIER" : "SINGLE",
  );
  const [tierDrafts, setTierDrafts] = useState<
    Array<{ threshold: string; unitPrice: string }>
  >(() =>
    seedTiers.map((t, idx) => ({
      threshold: idx === 0 ? "1" : String(t.threshold),
      unitPrice: String(t.unitPrice),
    })),
  );
  const [minOrderQty, setMinOrderQty] = useState(
    String(product.minOrderQty ?? 1),
  );
  const [purchaseStep, setPurchaseStep] = useState(
    String(product.purchaseStep ?? 1),
  );

  // Tab 2: Profile & Dropship (`wholesale.revise`)
  const [offerVersion, setOfferVersion] = useState<number>(
    initialDetail?.version ?? product.offerVersion ?? product.contentVersion ?? 0,
  );
  const [spuId, setSpuId] = useState(
    initialDetail?.spuId || `SPU-${product.id.toUpperCase()}`,
  );
  const [revTitle, setRevTitle] = useState(
    initialDetail?.title || product.title,
  );
  const [revDesc, setRevDesc] = useState(initialDetail?.description ?? "");
  const [revSpecs, setRevSpecs] = useState<
    Array<{ key: string; value: string }>
  >(() =>
    initialDetail && Object.keys(initialDetail.specs).length > 0
      ? Object.entries(initialDetail.specs).map(([key, value]) => ({
          key,
          value,
        }))
      : parseSpecsText(product.specs),
  );
  const [revImages, setRevImages] = useState<GalleryImageItem[]>(() => {
    if (initialDetail?.images?.length) {
      return initialDetail.images.map((id, i) => ({
        id,
        name: `实拍图 ${i + 1}`,
        previewUrl: i === 0 ? product.imageUrl : undefined,
      }));
    }
    if (product.evidenceId) {
      return [
        {
          id: product.evidenceId,
          name: product.title,
          previewUrl: product.imageUrl,
        },
      ];
    }
    return !api.isLive()
      ? [
          {
            id: `mock_img_${product.id}`,
            name: product.title,
            previewUrl: product.imageUrl,
          },
        ]
      : [];
  });
  const [revDeliveryMethods, setRevDeliveryMethods] = useState<
    Set<DeliveryMethod>
  >(() => new Set(initialDetail?.deliveryMethods ?? ["SHIP", "PICKUP"]));
  const [revDeliveryFeeYuan, setRevDeliveryFeeYuan] = useState(() =>
    initialDetail != null ? String(initialDetail.deliveryFeeCents / 100) : "0",
  );
  const [revFulfillmentMode, setRevFulfillmentMode] = useState<FulfillmentMode>(
    () =>
      initialDetail?.fulfillmentMode ??
      (product.stockSource === "DROPSHIP"
        ? "SUPPLIER_DROPSHIP"
        : "COMPANY_WAREHOUSE"),
  );
  const [revSupplierId, setRevSupplierId] = useState(
    () =>
      initialDetail?.supplierId ||
      suppliers.find((s) => s.state === "ACTIVE")?.id ||
      "",
  );
  const [revSupplierSkuCode, setRevSupplierSkuCode] = useState(
    () => initialDetail?.supplierSkuCode ?? "",
  );
  const [revSupplierCostYuan, setRevSupplierCostYuan] = useState(() =>
    initialDetail?.supplierCostCents != null
      ? (initialDetail.supplierCostCents / 100).toFixed(2)
      : "",
  );
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const offerId = product.offerId || product.id;
    if (!api.isLive() || !offerId) return;
    let cancelled = false;
    setLoadingDetail(true);
    loadMerchantOfferDetail(offerId)
      .then((fresh) => {
        if (cancelled || !fresh) return;
        setOfferVersion(fresh.version);
        setSpuId(fresh.spuId);
        setRevTitle(fresh.title);
        setRevDesc(fresh.description);
        setRevSpecs(
          Object.keys(fresh.specs).length > 0
            ? Object.entries(fresh.specs).map(([key, value]) => ({
                key,
                value,
              }))
            : [{ key: "", value: "" }],
        );
        setRevImages(
          fresh.images.map((id, i) => ({
            id,
            name: `实拍图 ${i + 1}`,
            previewUrl: i === 0 ? product.imageUrl : undefined,
          })),
        );
        setRevDeliveryMethods(new Set(fresh.deliveryMethods));
        setRevDeliveryFeeYuan(String(fresh.deliveryFeeCents / 100));
        setRevFulfillmentMode(fresh.fulfillmentMode);
        setRevSupplierId(
          fresh.supplierId ||
            suppliers.find((s) => s.state === "ACTIVE")?.id ||
            "",
        );
        setRevSupplierSkuCode(fresh.supplierSkuCode);
        setRevSupplierCostYuan(
          fresh.supplierCostCents != null
            ? (fresh.supplierCostCents / 100).toFixed(2)
            : "",
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product.id, product.offerId, product.imageUrl, suppliers]);

  const visibleDrafts =
    mode === "SINGLE"
      ? [
          {
            threshold: "1",
            unitPrice: tierDrafts[0]?.unitPrice ?? String(product.price),
          },
        ]
      : tierDrafts;

  const basePriceNum = Number.parseFloat(visibleDrafts[0]?.unitPrice ?? "0");

  const updateTierDraft = (
    index: number,
    field: "threshold" | "unitPrice",
    rawValue: string,
  ) => {
    setTierDrafts((previous) =>
      previous.map((tier, tierIndex) =>
        tierIndex === index ? { ...tier, [field]: rawValue } : tier,
      ),
    );
  };

  const addTier = () => {
    setTierDrafts((previous) => {
      const last = previous[previous.length - 1] ?? {
        threshold: "1",
        unitPrice: String(product.price),
      };
      const lastTh = Number(last.threshold) || 1;
      const lastUp = Number.parseFloat(last.unitPrice) || product.price;
      return [
        ...previous,
        {
          threshold: String(Math.max(lastTh + 10, lastTh * 2)),
          unitPrice: Math.max(0.01, Number((lastUp * 0.96).toFixed(2))).toFixed(2),
        },
      ];
    });
  };

  const removeTier = (index: number) => {
    if (index === 0) return;
    setTierDrafts((previous) =>
      previous.filter((_, tierIndex) => tierIndex !== index),
    );
  };

  const savePricing = async () => {
    if (!Number.isInteger(Number(minOrderQty)) || Number(minOrderQty) < 1) {
      setError("最小起批量必须为正整数");
      return;
    }
    if (!Number.isInteger(Number(purchaseStep)) || Number(purchaseStep) < 1) {
      setError("加购步长必须为正整数");
      return;
    }
    const parsed: PriceTier[] = [];
    for (let index = 0; index < visibleDrafts.length; index += 1) {
      const raw = visibleDrafts[index];
      const threshold = index === 0 ? 1 : Number(raw.threshold);
      const unitPrice = Number.parseFloat(raw.unitPrice);
      if (!Number.isInteger(threshold) || threshold < 1) {
        setError("阶梯起订数量必须为正整数");
        return;
      }
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        setError("请填写大于 0 的有效单价");
        return;
      }
      if (index > 0 && threshold <= parsed[index - 1].threshold) {
        setError("阶梯起订数量必须严格递增");
        return;
      }
      if (index > 0 && unitPrice > parsed[index - 1].unitPrice) {
        setError("阶梯单价不能高于前一档");
        return;
      }
      parsed.push({ threshold, unitPrice });
    }
    setError("");
    setBusy(true);
    try {
      const updated = await api.repriceWholesale(product, {
        minOrderQty: Number(minOrderQty),
        purchaseStep: Number(purchaseStep),
        tiers: parsed,
      });
      onNotify("报价已更新并提交平台重新审核", "success");
      onSaved(updated);
    } catch (cause) {
      setError(formatMerchantError(cause, "报价保存失败，请重试"));
    } finally {
      setBusy(false);
    }
  };

  const addRevFiles = async (files: File[]) => {
    if (revImages.length + files.length > 8) {
      setError("最多保留 8 张商品实拍图");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const uploaded: GalleryImageItem[] = [];
      for (const file of files) {
        const id = api.isLive()
          ? await uploadProductImage(file)
          : `mock_rev_off_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        uploaded.push({
          id,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      setRevImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      setError(formatMerchantError(cause, "上传实拍图片失败"));
    } finally {
      setUploading(false);
    }
  };

  const saveProfileRevision = async () => {
    if (!canEdit) {
      setError("当前岗位无商品编辑权限");
      return;
    }
    if (!revTitle.trim()) {
      setError("商品标题不能为空");
      return;
    }
    const feeNum = Number.parseFloat(revDeliveryFeeYuan || "0");
    if (!Number.isFinite(feeNum) || feeNum < 0) {
      setError("运费不能为负数");
      return;
    }
    if (revFulfillmentMode === "SUPPLIER_DROPSHIP" && !revSupplierId.trim()) {
      setError("请选择合作代发供应商");
      return;
    }
    const resolvedCostCents =
      revFulfillmentMode === "SUPPLIER_DROPSHIP" && revSupplierCostYuan.trim()
        ? Math.round(Number.parseFloat(revSupplierCostYuan) * 100)
        : null;
    if (
      resolvedCostCents !== null &&
      (!Number.isFinite(resolvedCostCents) || resolvedCostCents < 0)
    ) {
      setError("请填写有效的代发结算底价");
      return;
    }
    const activeMethods: DeliveryMethod[] =
      revFulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(revDeliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少保留一种交付方式");
      return;
    }
    if (revImages.length === 0) {
      setError("请至少保留 1 张商品实拍图");
      return;
    }
    const specsRecord: Record<string, string> = {};
    for (const pair of revSpecs) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (!k && !v) continue;
      if (!k || !v) {
        setError("规格参数需同时填写名称与值，或删除空白行");
        return;
      }
      specsRecord[k] = v;
    }

    const effectiveDesc =
      revDesc.trim() ||
      `${revTitle.trim()}，${product.minOrderQty ?? 1}${product.unit ?? "件"}起批`;

    setError("");
    setBusy(true);
    try {
      const offerId = product.offerId || product.id;
      const listingId = product.listingId || product.id;
      let savedDetail: MerchantWholesaleDetail;

      if (api.isLive()) {
        if (product.status === "PUBLISHED") {
          await suspendMerchantListing(listingId, "下架修改商品资料与代发设置");
        }
        savedDetail = await reviseMerchantWholesale({
          offerId,
          expectedVersion: offerVersion,
          title: revTitle.trim(),
          description: effectiveDesc,
          images: revImages.map((img) => img.id),
          deliveryMethods: activeMethods,
          deliveryFeeCents: Math.round(feeNum * 100),
          specs: specsRecord,
          fulfillmentMode: revFulfillmentMode,
          supplierId:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierId.trim()
              : "",
          supplierSkuCode:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        });
      } else {
        savedDetail = {
          id: offerId,
          version: offerVersion + 1,
          merchantId: product.merchantId,
          spuId,
          skuCode: product.skuCode ?? "",
          title: revTitle.trim(),
          category: product.category,
          unit: product.unit ?? "件",
          minOrderQty: product.minOrderQty ?? 1,
          purchaseStep: product.purchaseStep ?? 1,
          tiers: (product.tiers ?? []).map((t) => ({
            threshold: t.threshold,
            unitPriceCents: Math.round(t.unitPrice * 100),
          })),
          mixedGroupId: "",
          deliveryMethods: activeMethods,
          deliveryFeeCents: Math.round(feeNum * 100),
          description: effectiveDesc,
          images: revImages.map((img) => img.id),
          specs: specsRecord,
          fulfillmentMode: revFulfillmentMode,
          supplierId:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierId.trim()
              : "",
          supplierSkuCode:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        };
      }

      const specsText = Object.entries(specsRecord)
        .map(([k, v]) => `${k}：${v}`)
        .join(" · ");
      const primaryImg = revImages[0];
      const nextProduct: Product = {
        ...product,
        title: revTitle.trim(),
        specs: specsText,
        offerVersion: savedDetail.version,
        contentVersion: savedDetail.version,
        status: "PENDING_REVIEW",
        quoteStatus: "PENDING",
        stockSource:
          revFulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
        evidenceId: primaryImg?.id ?? product.evidenceId,
        imageUrl:
          primaryImg?.previewUrl ??
          (primaryImg ? api.getCachedEvidenceUrl(primaryImg.id) : undefined) ??
          product.imageUrl,
        reason: "修订内容，待重新审核",
        updatedAt: "刚刚",
      };
      onNotify(
        product.status === "PUBLISHED"
          ? "已自动下架并保存商品资料修改，进入重新审核"
          : "商品资料与代发设置已保存并送审",
        "success",
      );
      onSaved(nextProduct, savedDetail);
    } catch (cause) {
      setError(formatMerchantError(cause, "保存商品资料失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title="编辑商品与报价"
      subtitle={`货号 ${product.skuCode || product.id} · 可售库存 ${product.stock.toLocaleString()} ${product.unit ?? "件"}`}
      onClose={onClose}
      className="quote-editor-drawer"
    >
      <div className="drawer-tab-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "pricing"}
          className={activeTab === "pricing" ? "is-active" : ""}
          onClick={() => {
            setError("");
            setActiveTab("pricing");
          }}
        >
          改价与起批
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "profile"}
          className={activeTab === "profile" ? "is-active" : ""}
          onClick={() => {
            setError("");
            setActiveTab("profile");
          }}
        >
          商品资料与代发
        </button>
      </div>

      <div className="quote-editor-scroll">
        <div className="quote-product-summary">
          <MerchantProductVisual product={product} />
          <div>
            <b>{product.title}</b>
            <span>
              分类：{categoryLabel} · 单位：{product.unit ?? "件"}
            </span>
            <small>
              当前状态：
              {product.status === "PUBLISHED"
                ? "在售中"
                : product.status === "REJECTED"
                  ? "已驳回"
                  : product.status === "SUSPENDED"
                    ? "已下架"
                    : "待审核"}
            </small>
          </div>
        </div>

        {product.reason && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            审核说明：{product.reason}
          </div>
        )}

        {activeTab === "pricing" ? (
          <>
            <div className="quote-editor-section">
              <h3>报价模式</h3>
              <div className="quote-mode-options">
                <label>
                  <input
                    type="radio"
                    checked={mode === "SINGLE"}
                    onChange={() => setMode("SINGLE")}
                  />
                  <i />
                  <span>一口批发价</span>
                </label>
                <label>
                  <input
                    type="radio"
                    checked={mode === "TIER"}
                    onChange={() => setMode("TIER")}
                  />
                  <i />
                  <span>多档阶梯价</span>
                </label>
              </div>
              <div className="quote-tier-heading">
                <b>{mode === "TIER" ? "阶梯批发价" : "基准批发价"}</b>
                <small>阶梯数量递增，高档位单价不高于前一档</small>
              </div>
              <div className="quote-tier-editor">
                <div className="quote-tier-row is-head">
                  <span>起批档位（{product.unit ?? "件"}）</span>
                  <span>单价（元/{product.unit ?? "件"}）</span>
                  <span />
                </div>
                {visibleDrafts.map((tier, index) => {
                  const disc =
                    index > 0
                      ? formatDiscountTag(
                          basePriceNum,
                          Number.parseFloat(tier.unitPrice),
                        )
                      : "";
                  return (
                    <div className="quote-tier-row" key={index}>
                      {index === 0 ? (
                        <span className="quote-tier-base-badge">基准批发价</span>
                      ) : (
                        <label className="quote-tier-input">
                          <small>满</small>
                          <input
                            value={tier.threshold}
                            inputMode="numeric"
                            aria-label={`第${index + 1}档起订数量`}
                            onChange={(event) =>
                              updateTierDraft(
                                index,
                                "threshold",
                                event.target.value,
                              )
                            }
                          />
                        </label>
                      )}
                      <label className="quote-tier-input">
                        <small>¥</small>
                        <input
                          value={tier.unitPrice}
                          inputMode="decimal"
                          aria-label={`第${index + 1}档单价`}
                          onChange={(event) =>
                            updateTierDraft(
                              index,
                              "unitPrice",
                              event.target.value,
                            )
                          }
                        />
                        {disc && <em className="tier-discount-tag">{disc}</em>}
                      </label>
                      <button
                        type="button"
                        className="quote-tier-delete"
                        onClick={() => removeTier(index)}
                        aria-label={`删除第${index + 1}档`}
                        disabled={index === 0 || mode === "SINGLE"}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
              {mode === "TIER" && (
                <button
                  type="button"
                  className="quote-add-tier"
                  onClick={addTier}
                  disabled={tierDrafts.length >= 30}
                >
                  <Icon name="plus" size={15} />
                  添加阶梯
                </button>
              )}
            </div>

            <div className="quote-editor-section quote-field-grid">
              <label className="supplier-form-field">
                <span>
                  最小起批量 <em>*</em>
                </span>
                <div className="supplier-suffix-input">
                  <input
                    value={minOrderQty}
                    inputMode="numeric"
                    onChange={(event) => setMinOrderQty(event.target.value)}
                  />
                  <i>{product.unit ?? "件"}</i>
                </div>
              </label>
              <label className="supplier-form-field">
                <span>
                  加购步长 <em>*</em>
                </span>
                <div className="supplier-suffix-input">
                  <input
                    value={purchaseStep}
                    inputMode="numeric"
                    onChange={(event) => setPurchaseStep(event.target.value)}
                  />
                  <i>{product.unit ?? "件"}</i>
                </div>
              </label>
            </div>
          </>
        ) : (
          <>
            {product.status === "PUBLISHED" && (
              <div className="supplier-readonly-note mb-12">
                <Icon name="shield" size={16} />
                <span>
                  当前商品正在售卖中，点击底部「下架并保存修改」将自动下架并提交新资料复核。
                </span>
              </div>
            )}

            {loadingDetail && (
              <div className="supplier-readonly-note mb-12">
                正在同步最新商品与代发配置…
              </div>
            )}

            <div className="quote-editor-section">
              <FulfillmentModeFields
                mode={revFulfillmentMode}
                supplierId={revSupplierId}
                supplierSkuCode={revSupplierSkuCode}
                supplierCostYuan={revSupplierCostYuan}
                suppliers={suppliers}
                disabled={!canEdit}
                onModeChange={(nextMode) => {
                  setRevFulfillmentMode(nextMode);
                  if (nextMode === "SUPPLIER_DROPSHIP") {
                    setRevDeliveryMethods(new Set(["SHIP"]));
                    if (!revSupplierId) {
                      const first = suppliers.find((s) => s.state === "ACTIVE");
                      if (first) setRevSupplierId(first.id);
                    }
                  }
                }}
                onSupplierIdChange={setRevSupplierId}
                onSupplierSkuCodeChange={setRevSupplierSkuCode}
                onSupplierCostYuanChange={setRevSupplierCostYuan}
              />
            </div>

            <div className="quote-editor-section quote-field-grid">
              <label className="supplier-form-field supplier-field-span-2">
                <span>
                  商品标题 <em>*</em>
                </span>
                <input
                  value={revTitle}
                  readOnly={!canEdit}
                  onChange={(e) => setRevTitle(e.target.value)}
                />
              </label>
              <div className="supplier-form-field">
                <span>所属分类与单位</span>
                <div className="readonly-info-pill">
                  {categoryLabel} · 按{product.unit ?? "件"}计价
                </div>
              </div>
              <div className="supplier-form-field">
                <span>多规格扩展</span>
                <button
                  type="button"
                  className="supplier-outline-button full-width-btn"
                  disabled={!canClone}
                  onClick={onCloneVariant}
                >
                  <Icon name="plus" size={14} />
                  发同款新规格 / 单位
                </button>
              </div>
            </div>

            <div className="quote-editor-section">
              <div className="quote-tier-heading">
                <b>规格参数（最多 10 项）</b>
                <small>款号：{spuId}</small>
              </div>
              <div className="merchant-kv-list">
                {revSpecs.map((pair, idx) => (
                  <div className="merchant-kv-row" key={idx}>
                    <input
                      value={pair.key}
                      readOnly={!canEdit}
                      onChange={(e) =>
                        setRevSpecs((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="规格名"
                    />
                    <input
                      value={pair.value}
                      readOnly={!canEdit}
                      onChange={(e) =>
                        setRevSpecs((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, value: e.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="规格值"
                    />
                    <button
                      type="button"
                      className="quote-tier-delete"
                      disabled={!canEdit}
                      onClick={() =>
                        setRevSpecs((prev) =>
                          prev.length === 1
                            ? [{ key: "", value: "" }]
                            : prev.filter((_, i) => i !== idx),
                        )
                      }
                      aria-label="移除规格行"
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                ))}
              </div>
              {canEdit && revSpecs.length < 10 && (
                <button
                  type="button"
                  className="quote-add-tier"
                  onClick={() =>
                    setRevSpecs((prev) => [...prev, { key: "", value: "" }])
                  }
                >
                  <Icon name="plus" size={14} />
                  添加规格属性
                </button>
              )}
            </div>

            <div className="quote-editor-section">
              <div className="quote-tier-heading">
                <b>交付方式、运费与实拍图集</b>
                <small>点击缩略图可放大预览，一键切换主图</small>
              </div>
              <div className="merchant-check-group">
                <label className="merchant-check-chip">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={revDeliveryMethods.has("SHIP")}
                    onChange={() =>
                      setRevDeliveryMethods((prev) => {
                        const next = new Set(prev);
                        if (next.has("SHIP")) next.delete("SHIP");
                        else next.add("SHIP");
                        return next;
                      })
                    }
                  />
                  <span>快递物流发货</span>
                </label>
                <label
                  className={`merchant-check-chip ${
                    revFulfillmentMode === "SUPPLIER_DROPSHIP"
                      ? "is-disabled"
                      : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={
                      !canEdit || revFulfillmentMode === "SUPPLIER_DROPSHIP"
                    }
                    checked={
                      revFulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                      revDeliveryMethods.has("PICKUP")
                    }
                    onChange={() =>
                      setRevDeliveryMethods((prev) => {
                        const next = new Set(prev);
                        if (next.has("PICKUP")) next.delete("PICKUP");
                        else next.add("PICKUP");
                        return next;
                      })
                    }
                  />
                  <span>支持到店自提</span>
                </label>
                <label className="supplier-form-field merchant-inline-fee">
                  <span>单笔运费（元）</span>
                  <input
                    value={revDeliveryFeeYuan}
                    readOnly={!canEdit}
                    inputMode="decimal"
                    onChange={(e) => setRevDeliveryFeeYuan(e.target.value)}
                  />
                </label>
              </div>

              <ProductGalleryUploader
                images={revImages}
                listingId={product.listingId || product.id}
                isPublished={product.status === "PUBLISHED"}
                disabled={!canEdit}
                uploading={uploading}
                onAddFiles={addRevFiles}
                onSetPrimary={(id) =>
                  setRevImages((prev) => {
                    const hit = prev.find((img) => img.id === id);
                    if (!hit) return prev;
                    return [hit, ...prev.filter((img) => img.id !== id)];
                  })
                }
                onRemove={(id) =>
                  setRevImages((prev) => prev.filter((img) => img.id !== id))
                }
              />

              <label className="supplier-form-field">
                <span>采购说明</span>
                <textarea
                  className="merchant-textarea"
                  rows={2}
                  value={revDesc}
                  readOnly={!canEdit}
                  onChange={(e) => setRevDesc(e.target.value)}
                  placeholder="补充整箱包装规格、发货时效与开票说明"
                />
              </label>
            </div>
          </>
        )}

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          onClick={onClose}
        >
          取消
        </button>
        {onResubmit && activeTab === "pricing" && (
          <button
            type="button"
            className="supplier-outline-button"
            disabled={!canEdit || busy}
            onClick={() => void onResubmit()}
          >
            直接重新提审
          </button>
        )}
        {activeTab === "pricing" ? (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canEdit || busy}
            onClick={() => void savePricing()}
          >
            {busy ? "保存中…" : canEdit ? "保存并重新审核" : "无编辑权限"}
          </button>
        ) : (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canEdit || busy || uploading || loadingDetail}
            onClick={() => void saveProfileRevision()}
          >
            {busy
              ? "提交中…"
              : product.status === "PUBLISHED"
                ? "下架并保存修改"
                : "保存资料并重新送审"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
