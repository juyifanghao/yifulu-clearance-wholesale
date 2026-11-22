import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { EmptyState, Icon } from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  PriceTier,
  Product,
  ProductStatus,
  ToastMessage,
} from "../../types";
import {
  adjustMerchantStock,
  createWholesaleOffer,
  formatMerchantError,
  loadInventoryItem,
  loadMerchantStorefront,
  loadSceneCategories,
  resubmitMerchantListing,
  uploadProductImage,
  type InventorySnapshot,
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

const productTone = (product: Product) => {
  if (product.status === "PUBLISHED") return "green";
  if (product.status === "PENDING_REVIEW") return "orange";
  if (
    product.status === "SUSPENDED" ||
    product.status === "REJECTED" ||
    product.quoteStatus === "ABNORMAL"
  )
    return "red";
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
  const [statusFilter, setStatusFilter] = useState("全部状态");
  const [stockFilter, setStockFilter] = useState("全部库存来源");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [stockTarget, setStockTarget] = useState<Product | null>(null);
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  const [approvedCategories, setApprovedCategories] = useState<string[]>([]);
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

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadSceneCategories("WHOLESALE").catch(() => [] as CategoryOption[]),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId).catch(() => null)
        : Promise.resolve(null),
    ]).then(([cats, shop]) => {
      if (cancelled) return;
      setCategoryOptions(cats);
      if (shop?.categories?.length) {
        setApprovedCategories(shop.categories);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveMerchantId]);

  const categoryLabelMap = useMemo(
    () => new Map(categoryOptions.map((item) => [item.code, item.name])),
    [categoryOptions],
  );

  const wholesale = useMemo(
    () => products.filter((product) => product.mode === "wholesale"),
    [products],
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
    )
      return false;
    if (
      categoryFilter !== "全部商品分类" &&
      product.category !== categoryFilter
    )
      return false;
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.specs ?? ""}${
        product.category
      }${categoryLabelMap.get(product.category) ?? ""}`.includes(query)
    )
      return false;
    if (
      statusFilter !== "全部状态" &&
      ((statusFilter === "在售" && product.status !== "PUBLISHED") ||
        (statusFilter === "已下架" && product.status !== "SUSPENDED") ||
        (statusFilter === "待报价" && product.quoteStatus !== "PENDING") ||
        (statusFilter === "报价异常" && product.quoteStatus !== "ABNORMAL"))
    )
      return false;
    if (stockFilter === "自有库存" && product.stockSource === "DROPSHIP")
      return false;
    if (stockFilter === "厂家代发" && product.stockSource !== "DROPSHIP")
      return false;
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
    for (const product of targets) await onStatus(product, "SUSPENDED");
    setSelected(new Set());
    onNotify(`已提交 ${targets.length} 个商品下架`, "success");
  };
  const batchEdit = () => {
    const chosen = wholesale.find((product) => selected.has(product.id));
    if (!chosen) {
      onNotify("请先选择要编辑报价的商品", "warning");
      return;
    }
    if (selected.size > 1) {
      onNotify(
        "后端价规按单品版本校验，本次先打开选中的第一个商品",
        "info",
      );
    }
    setEditor(chosen);
  };

  const hasDrawer = Boolean(editor || creating || stockTarget);

  return (
    <div
      className={`supplier-list-page offers-page ${
        hasDrawer ? "has-supplier-drawer" : ""
      }`}
    >
      <SupplierPageHeading
        title="商品与报价"
        description="发布批发商品、维护阶梯报价与起订量，并对可补货库存执行实时增减。"
        action={
          <>
            <button
              className="supplier-outline-button"
              disabled={!canEdit}
              title={canEdit ? undefined : "当前岗位无批发报价编辑权限"}
              onClick={() => {
                const first = pageRows[0] ?? wholesale[0];
                if (!first) {
                  onNotify("当前没有可编辑的批发商品", "warning");
                  return;
                }
                setEditor(first);
              }}
            >
              维护报价
            </button>
            <button
              className="supplier-primary-button"
              disabled={!canCreate || !isMerchantActive}
              title={
                !canCreate
                  ? "当前岗位无发布批发商品权限"
                  : !isMerchantActive
                    ? `商家状态为 ${merchantState}，需平台审核通过后才可发布商品`
                    : undefined
              }
              onClick={() => {
                setEditor(null);
                setStockTarget(null);
                setCreating(true);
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
            value: counts.all,
            onClick: () => setTab("all"),
          },
          {
            label: "在售",
            value: counts.published,
            dot: "green",
            onClick: () => setTab("published"),
          },
          {
            label: "已下架",
            value: counts.suspended,
            dot: "gray",
            onClick: () => setTab("suspended"),
          },
          {
            label: "待审核",
            value: counts.pending,
            dot: "orange",
            onClick: () => setTab("pending"),
          },
          {
            label: "驳回 / 需处理",
            value: counts.abnormal,
            dot: "red",
            onClick: () => setTab("abnormal"),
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
            placeholder="搜索商品名称 / SKU / 规格"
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
              {categoryLabelMap.get(item)
                ? `${categoryLabelMap.get(item)} (${item})`
                : item}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(event) => {
            setStatusFilter(event.target.value);
            setPage(1);
          }}
          aria-label="商品状态"
        >
          <option>全部状态</option>
          <option>在售</option>
          <option>已下架</option>
          <option>待报价</option>
          <option>报价异常</option>
        </select>
        <select
          value={stockFilter}
          onChange={(event) => {
            setStockFilter(event.target.value);
            setPage(1);
          }}
          aria-label="库存来源"
        >
          <option>全部库存来源</option>
          <option>自有库存</option>
          <option>厂家代发</option>
        </select>
        <span className="supplier-filter-spacer" />
        <button
          className="supplier-outline-button"
          disabled={!canCreate || !isMerchantActive}
          title={
            !canCreate
              ? "当前岗位无发布权限"
              : !isMerchantActive
                ? "商家需处于正常营业状态才可发布"
                : undefined
          }
          onClick={() => {
            setEditor(null);
            setStockTarget(null);
            setCreating(true);
          }}
        >
          <Icon name="plus" size={14} />
          新增商品
        </button>
        <button
          className="supplier-primary-button"
          disabled={!canEdit}
          onClick={() => {
            if (!wholesale[0]) {
              onNotify("暂无可维护报价的商品", "warning");
              return;
            }
            setCreating(false);
            setStockTarget(null);
            setEditor(wholesale[0]);
          }}
        >
          编辑报价
        </button>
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
              <span>商品信息</span>
              <span>SKU / 规格</span>
              <span>当前报价</span>
              <span>起订量（MOQ）</span>
              <span>可售库存</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {pageRows.map((product) => (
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
                  className="offer-product-cell"
                  onClick={() => {
                    setCreating(false);
                    setStockTarget(null);
                    setEditor(product);
                  }}
                >
                  <MerchantProductVisual product={product} />
                  <span>
                    <b>{product.title}</b>
                    <small>
                      {categoryLabelMap.get(product.category)
                        ? `${categoryLabelMap.get(product.category)} · ${product.category}`
                        : product.category}
                    </small>
                  </span>
                </button>
                <span className="offer-sku-cell">
                  <b>{product.skuCode || "未设置 SKU"}</b>
                  <small>{product.specs || product.category}</small>
                </span>
                <span className="offer-price-cell">
                  <b>{priceRange(product)}</b>
                  <small>{product.tiers?.length ? "阶梯价" : "单一价"}</small>
                  {product.originalPrice && (
                    <del>{price(product.originalPrice)}</del>
                  )}
                </span>
                <span className="offer-moq-cell">
                  <b>
                    {product.minOrderQty ?? 1} {product.unit ?? "件"}起订
                  </b>
                  <small>每次加购 {product.purchaseStep ?? 1}</small>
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
                    onClick={() => {
                      setCreating(false);
                      setStockTarget(null);
                      setEditor(product);
                    }}
                  >
                    编辑报价
                  </button>
                  <button
                    disabled={!canAdjustStock}
                    title={
                      canAdjustStock ? undefined : "当前岗位无库存调整权限"
                    }
                    onClick={() => {
                      setCreating(false);
                      setEditor(null);
                      setStockTarget(product);
                    }}
                  >
                    调整库存
                  </button>
                  {product.status === "PUBLISHED" && (
                    <button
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
                      disabled={!canEdit || resubmittingId === product.id}
                      title={canEdit ? undefined : "当前岗位无商品提审权限"}
                      onClick={() => void handleResubmit(product)}
                    >
                      {resubmittingId === product.id ? "提审中…" : "重新提审"}
                    </button>
                  )}
                </span>
              </div>
            ))}
            {pageRows.length === 0 && (
              <EmptyState
                title="没有匹配的批发商品"
                desc="可点击右上角「发布批发商品」创建新商品，或调整筛选条件"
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
              />
              <i />
            </label>
            <span>已选 {selected.size} 项</span>
            <button onClick={batchEdit}>批量编辑报价</button>
            <button
              disabled
              title="商家端不能替代平台审核直接上架，请对已下架/驳回商品使用重新提审"
              onClick={() =>
                onNotify("商家端不能替代平台审核上架", "warning")
              }
            >
              批量上架
            </button>
            <button
              className={selected.size ? "is-primary" : ""}
              disabled={!selected.size || !canEdit}
              onClick={() => void batchSuspend()}
            >
              批量下架
            </button>
          </div>
          <div className="supplier-pagination">
            <span>共 {filtered.length} 条</span>
            <button
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
            >
              <Icon name="back" size={14} />
            </button>
            {Array.from({ length: pages }, (_, index) => index + 1)
              .slice(0, 5)
              .map((number) => (
                <button
                  key={number}
                  className={number === currentPage ? "is-active" : ""}
                  onClick={() => setPage(number)}
                >
                  {number}
                </button>
              ))}
            <button
              disabled={currentPage >= pages}
              onClick={() => setPage(currentPage + 1)}
            >
              <Icon name="chevron" size={14} />
            </button>
          </div>
        </div>
      </section>
      {creating && (
        <WholesaleCreateDrawer
          merchantId={effectiveMerchantId}
          merchantName={merchantName || products[0]?.merchantName || "当前商家"}
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          canCreate={canCreate && isMerchantActive}
          onClose={() => setCreating(false)}
          onCreated={async (created) => {
            onProductsChange([created, ...products]);
            setCreating(false);
            setTab("all");
            await onRefreshProducts?.();
            onNotify("批发商品已创建并提交平台审核", "success");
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
          product={editor}
          canEdit={canEdit}
          onClose={() => setEditor(null)}
          onResubmit={
            editor.status === "REJECTED" || editor.status === "SUSPENDED"
              ? async () => {
                  await handleResubmit(editor);
                  setEditor(null);
                }
              : undefined
          }
          onSaved={(updated) => {
            updateProduct(updated);
            setEditor(null);
            onNotify("报价已提交，商品进入重新审核", "success");
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

interface UploadedImageItem {
  id: string;
  name: string;
  previewUrl: string;
}

function WholesaleCreateDrawer({
  merchantId,
  merchantName,
  categoryOptions,
  approvedCategories,
  canCreate,
  onClose,
  onCreated,
}: {
  merchantId: string;
  merchantName: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  canCreate: boolean;
  onClose: () => void;
  onCreated: (product: Product) => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const [category, setCategory] = useState(
    () => selectableCategories[0]?.code ?? "GENERAL",
  );
  const [title, setTitle] = useState("");
  const [spuId, setSpuId] = useState(() => `SPU-${Date.now().toString(36).toUpperCase()}`);
  const [skuCode, setSkuCode] = useState(() => `SKU-${Date.now().toString(36).toUpperCase()}`);
  const [unit, setUnit] = useState("箱");
  const [minOrderQty, setMinOrderQty] = useState("10");
  const [purchaseStep, setPurchaseStep] = useState("5");
  const [tiers, setTiers] = useState<Array<{ threshold: string; unitPrice: string }>>([
    { threshold: "1", unitPrice: "32.00" },
    { threshold: "50", unitPrice: "28.50" },
  ]);
  const [specs, setSpecs] = useState<Array<{ key: string; value: string }>>([
    { key: "规格", value: "" },
  ]);
  const [deliveryMethods, setDeliveryMethods] = useState<Set<string>>(
    () => new Set(["SHIP", "PICKUP"]),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState("15");
  const [initialStock, setInitialStock] = useState("200");
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<UploadedImageItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (
      selectableCategories.length > 0 &&
      !selectableCategories.some((item) => item.code === category)
    ) {
      setCategory(selectableCategories[0].code);
    }
  }, [selectableCategories, category]);

  useEffect(() => {
    return () => {
      images.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, [images]);

  const onSelectFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    event.target.value = "";
    if (images.length + files.length > 12) {
      setError("最多可上传 12 张商品实拍图");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const uploaded: UploadedImageItem[] = [];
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

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const toggleDelivery = (method: "SHIP" | "PICKUP") => {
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
      const nextThreshold = Math.max(2, (Number(last?.threshold) || 1) * 2);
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

  const submit = async () => {
    if (!canCreate) {
      setError("当前账号无权发布批发商品或商家未处于营业状态");
      return;
    }
    if (!category || /[\u4e00-\u9fa5]/.test(category)) {
      setError("请选择有效的经营类目编码");
      return;
    }
    if (!title.trim()) {
      setError("请填写批发商品标题");
      return;
    }
    if (!spuId.trim()) {
      setError("请填写 SPU 编码（用于多规格归组）");
      return;
    }
    if (!skuCode.trim()) {
      setError("请填写唯一 SKU 编码");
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
      setError("最小起订量（MOQ）必须为大于等于 1 的整数");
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
    if (deliveryMethods.size === 0) {
      setError("请至少选择一种交付方式（物流发货 / 到店自提）");
      return;
    }
    if (!description.trim()) {
      setError("请填写商品详情描述与采购说明");
      return;
    }
    if (images.length === 0) {
      setError("请至少上传 1 张 PNG/JPEG 商品实拍图");
      return;
    }

    const parsedTiers: Array<{ threshold: number; unitPriceCents: number; unitPrice: number }> = [];
    for (let i = 0; i < tiers.length; i += 1) {
      const th = Number(tiers[i].threshold);
      const up = Number.parseFloat(tiers[i].unitPrice);
      const cents = Math.round(up * 100);
      if (!Number.isInteger(th) || th < 1) {
        setError(`第 ${i + 1} 档起订数量必须为正整数`);
        return;
      }
      if (i === 0 && th !== 1) {
        setError("第 1 基础档起订数量必须固定为 1");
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
        setError("高数量阶梯单价不能高于前一档单价");
        return;
      }
      parsedTiers.push({ threshold: th, unitPriceCents: cents, unitPrice: cents / 100 });
    }

    const specsRecord: Record<string, string> = {};
    for (const pair of specs) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (!k && !v) continue;
      if (!k || !v) {
        setError("商品规格项需同时填写规格名称与规格值，或删除空白行");
        return;
      }
      specsRecord[k] = v;
    }

    setError("");
    setSubmitting(true);
    try {
      let createdId = `off_${Date.now()}`;
      if (api.isLive()) {
        const res = await createWholesaleOffer({
          merchantId,
          spuId: spuId.trim(),
          skuCode: skuCode.trim(),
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
          deliveryMethods: Array.from(deliveryMethods),
          deliveryFeeCents: Math.round(feeYuan * 100),
          stock,
          description: description.trim(),
          images: images.map((img) => img.id),
        });
        if (res && typeof (res as { id?: string }).id === "string") {
          createdId = (res as { id: string }).id;
        }
      }
      const specsText = Object.entries(specsRecord)
        .map(([k, v]) => `${k}：${v}`)
        .join(" · ");
      await onCreated({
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
        cover: title.trim().slice(0, 1) || "货",
        accent: "mint",
        minOrderQty: moq,
        purchaseStep: step,
        skuCount: 1,
        skuCode: skuCode.trim(),
        specs: specsText,
        unit: unit.trim(),
        tiers: parsedTiers.map((t) => ({
          threshold: t.threshold,
          unitPrice: t.unitPrice,
        })),
        quoteStatus: "PENDING",
        stockSource: "SELF",
      });
    } catch (cause) {
      setError(formatMerchantError(cause, "发布批发商品失败"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SupplierDrawer
      title="发布批发商品"
      subtitle="提交后进入平台商品审核（PENDING_REVIEW），审核通过后在批发目录公开销售"
      onClose={onClose}
      className="quote-editor-drawer wholesale-create-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field">
            <span>
              经营类目（分类编码） <em>*</em>
            </span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="批发商品分类"
            >
              {selectableCategories.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name} ({item.code})
                </option>
              ))}
            </select>
            <small>使用平台启用类目编码提交，仅显示当前商家可售范围</small>
          </label>
          <label className="supplier-form-field">
            <span>
              计价单位 <em>*</em>
            </span>
            <input
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="如：箱、件、包"
              aria-label="计价单位"
            />
          </label>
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
              SPU 编码 <em>*</em>
            </span>
            <input
              value={spuId}
              onChange={(e) => setSpuId(e.target.value)}
              placeholder="同款多规格共用同一 SPU"
              aria-label="SPU编码"
            />
          </label>
          <label className="supplier-form-field">
            <span>
              SKU 编码 <em>*</em>
            </span>
            <input
              value={skuCode}
              onChange={(e) => setSkuCode(e.target.value)}
              placeholder="商家内唯一 SKU 编码"
              aria-label="SKU编码"
            />
          </label>
          <label className="supplier-form-field">
            <span>
              最小起订量（MOQ） <em>*</em>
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
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>阶梯报价设置</b>
            <small>第 1 档固定从 1 {unit || "件"}开始，起订数量递增且单价不高于前一档</small>
          </div>
          <div className="quote-tier-editor">
            <div className="quote-tier-row is-head">
              <span>起订数量（{unit || "件"}）</span>
              <span>含税单价（元/{unit || "件"}）</span>
              <span />
            </div>
            {tiers.map((tier, index) => (
              <div className="quote-tier-row" key={index}>
                <label
                  className={`quote-tier-input ${index === 0 ? "is-locked" : ""}`}
                >
                  <small>{index === 0 ? "基础" : "≥"}</small>
                  <input
                    value={tier.threshold}
                    readOnly={index === 0}
                    inputMode="numeric"
                    aria-label={`新建第${index + 1}档数量`}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, idx) =>
                          idx === index ? { ...row, threshold: e.target.value } : row,
                        ),
                      )
                    }
                  />
                </label>
                <label className="quote-tier-input">
                  <small>¥</small>
                  <input
                    value={tier.unitPrice}
                    inputMode="decimal"
                    aria-label={`新建第${index + 1}档单价`}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, idx) =>
                          idx === index ? { ...row, unitPrice: e.target.value } : row,
                        ),
                      )
                    }
                  />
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
            ))}
          </div>
          <button
            type="button"
            className="quote-add-tier"
            disabled={tiers.length >= 30}
            onClick={addTier}
          >
            <Icon name="plus" size={15} />
            添加价格阶梯
          </button>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>规格参数（选填，最多 10 项）</b>
            <small>同 SPU 下不同规格在小程序详情页支持买方切换</small>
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
                  placeholder="规格名（如：容量 / 厚度）"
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
              onClick={() => setSpecs((prev) => [...prev, { key: "", value: "" }])}
            >
              <Icon name="plus" size={15} />
              添加规格属性
            </button>
          )}
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>交付方式与商品实拍图</b>
            <small>图片通过 evidence.upload（PRODUCT）存证，仅限 PNG / JPEG</small>
          </div>
          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>物流快递发货（SHIP）</span>
            </label>
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("PICKUP")}
                onChange={() => toggleDelivery("PICKUP")}
              />
              <span>支持到店自提（PICKUP）</span>
            </label>
          </div>

          <div className="merchant-upload-box">
            <label className="merchant-upload-trigger">
              <input
                type="file"
                accept="image/png,image/jpeg"
                multiple
                disabled={uploading || images.length >= 12}
                onChange={(e) => void onSelectFiles(e)}
                aria-label="上传批发商品图片"
              />
              <Icon name="plus" size={16} />
              <span>
                {uploading
                  ? "正在上传实拍图…"
                  : `上传商品图片（已传 ${images.length}/12 张，PNG/JPEG）`}
              </span>
            </label>
            {images.length > 0 && (
              <div className="merchant-upload-grid">
                {images.map((img) => (
                  <div className="merchant-upload-thumb" key={img.id}>
                    <img src={img.previewUrl} alt={img.name} />
                    <span title={img.id}>{img.name}</span>
                    <button
                      type="button"
                      onClick={() => removeImage(img.id)}
                      aria-label={`移除图片${img.name}`}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="supplier-form-field">
            <span>
              商品详情与采购说明 <em>*</em>
            </span>
            <textarea
              className="merchant-textarea"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="请如实填写材质标准、整箱包装规格、发货时效及开票/售后说明"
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
        <button className="supplier-outline-button" onClick={onClose}>
          取消
        </button>
        <button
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
  const [quantity, setQuantity] = useState("20");
  const [reason, setReason] = useState("到货入库补货");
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
        `扣减后实物在库（${snapshot.onHand + delta}）不能低于买方已预占库存（${snapshot.reserved}）`,
      );
      return;
    }
    if (!reason.trim()) {
      setError("请填写库存变动原因（用于库存审计留痕）");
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

  return (
    <SupplierDrawer
      title="调整批发商品库存"
      subtitle={`${product.title} · 库存聚合 ${stockId}`}
      onClose={onClose}
      className="quote-editor-drawer stock-adjust-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="merchant-stat-boxes">
          <div>
            <span>实物在库（onHand）</span>
            <b>{loadingSnap ? "…" : snapshot.onHand.toLocaleString()}</b>
          </div>
          <div>
            <span>买方预占（reserved）</span>
            <b>{loadingSnap ? "…" : snapshot.reserved.toLocaleString()}</b>
          </div>
          <div>
            <span>当前可售</span>
            <b className="is-accent">
              {loadingSnap ? "…" : available.toLocaleString()}
            </b>
          </div>
          <div>
            <span>累计已售（sold）</span>
            <b>{loadingSnap ? "…" : snapshot.sold.toLocaleString()}</b>
          </div>
        </div>

        <div className="quote-editor-section">
          <h3>变动类型与数量</h3>
          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={direction === "ADD"}
                onChange={() => {
                  setDirection("ADD");
                  if (reason === "盘点损耗扣减") setReason("到货入库补货");
                }}
              />
              <i />
              <span>增加补货（+）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={direction === "SUB"}
                onChange={() => {
                  setDirection("SUB");
                  if (reason === "到货入库补货") setReason("盘点损耗扣减");
                }}
              />
              <i />
              <span>盘亏扣减（-）</span>
            </label>
          </div>
          <div className="quote-field-grid">
            <label className="supplier-form-field">
              <span>
                本次调整数量 <em>*</em>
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
            </label>
            <label className="supplier-form-field">
              <span>调整后预计可售</span>
              <input
                readOnly
                value={
                  Number.isInteger(Number(quantity)) && Number(quantity) > 0
                    ? `${Math.max(
                        0,
                        snapshot.onHand +
                          (direction === "ADD"
                            ? Number(quantity)
                            : -Number(quantity)) -
                          snapshot.reserved,
                      )} ${product.unit ?? "件"}`
                    : "—"
                }
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                调整原因 <em>*</em>
              </span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="例如：新批次入库补货 / 仓库盘点核减"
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
        <div className="supplier-readonly-note">
          <Icon name="shield" size={16} />
          <span>
            库存调整采用乐观锁版本校验（当前版本 v{snapshot.version}），不可扣减已预占库存，所有调整均计入审计日志。
          </span>
        </div>
      </div>
      <div className="supplier-drawer-footer">
        <button className="supplier-outline-button" onClick={onClose}>
          取消
        </button>
        <button
          className="supplier-primary-button"
          disabled={!canAdjust || loadingSnap || busy}
          onClick={() => void submit()}
        >
          {busy ? "提交中…" : "确认调整库存"}
        </button>
      </div>
    </SupplierDrawer>
  );
}

function QuoteEditor({
  product,
  canEdit,
  onClose,
  onResubmit,
  onSaved,
  onNotify,
}: {
  product: Product;
  canEdit: boolean;
  onClose: () => void;
  onResubmit?: () => Promise<void> | void;
  onSaved: (product: Product) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const initialTiers = product.tiers?.length
    ? product.tiers
    : [{ threshold: 1, unitPrice: product.price }];
  const [mode, setMode] = useState<"SINGLE" | "TIER">(
    initialTiers.length > 1 ? "TIER" : "SINGLE",
  );
  const [tiers, setTiers] = useState<PriceTier[]>(initialTiers);
  const [minOrderQty, setMinOrderQty] = useState(
    String(product.minOrderQty ?? 1),
  );
  const [purchaseStep, setPurchaseStep] = useState(
    String(product.purchaseStep ?? 1),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const visibleTiers =
    mode === "SINGLE"
      ? [{ threshold: 1, unitPrice: tiers[0]?.unitPrice ?? product.price }]
      : tiers;

  const updateTier = (
    index: number,
    field: keyof PriceTier,
    rawValue: string,
  ) => {
    setTiers((previous) =>
      previous.map((tier, tierIndex) =>
        tierIndex === index
          ? {
              ...tier,
              [field]:
                field === "threshold"
                  ? Number(rawValue)
                  : Number.parseFloat(rawValue),
            }
          : tier,
      ),
    );
  };
  const addTier = () => {
    setTiers((previous) => {
      const last = previous[previous.length - 1] ?? {
        threshold: 1,
        unitPrice: product.price,
      };
      return [
        ...previous,
        {
          threshold: Math.max(last.threshold + 10, last.threshold * 2),
          unitPrice: Math.max(0.01, Number((last.unitPrice * 0.97).toFixed(2))),
        },
      ];
    });
  };
  const removeTier = (index: number) => {
    if (index === 0) {
      onNotify("基础档必须保留，用于明确最低起订价", "info");
      return;
    }
    setTiers((previous) =>
      previous.filter((_, tierIndex) => tierIndex !== index),
    );
  };
  const validate = () => {
    if (!Number.isInteger(Number(minOrderQty)) || Number(minOrderQty) < 1)
      return "最小起订量必须为正整数";
    if (!Number.isInteger(Number(purchaseStep)) || Number(purchaseStep) < 1)
      return "购买倍数必须为正整数";
    if (tiers[0]?.threshold !== 1) return "基础档必须从 1 件开始";
    for (let index = 0; index < visibleTiers.length; index += 1) {
      const tier = visibleTiers[index];
      if (!Number.isInteger(tier.threshold) || tier.threshold < 1)
        return "阶梯起订数量必须为正整数";
      if (!Number.isFinite(tier.unitPrice) || tier.unitPrice <= 0)
        return "请填写有效单价";
      if (index > 0 && tier.threshold <= visibleTiers[index - 1].threshold)
        return "阶梯起订数量必须严格递增";
      if (index > 0 && tier.unitPrice > visibleTiers[index - 1].unitPrice)
        return "阶梯单价不能高于前一档";
    }
    return "";
  };
  const save = async () => {
    const message = validate();
    if (message) {
      setError(message);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const updated = await api.repriceWholesale(product, {
        minOrderQty: Number(minOrderQty),
        purchaseStep: Number(purchaseStep),
        tiers: visibleTiers,
      });
      onSaved(updated);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "报价保存失败，请重试",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title="编辑阶梯报价"
      onClose={onClose}
      className="quote-editor-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-product-summary">
          <MerchantProductVisual product={product} />
          <div>
            <b>{product.title}</b>
            <span>SKU：{product.skuCode || product.id}</span>
            <small>规格：{product.specs || product.category}</small>
          </div>
        </div>
        {product.reason && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            审核/状态备注：{product.reason}
          </div>
        )}
        <div className="quote-editor-section">
          <h3>报价方式</h3>
          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={mode === "SINGLE"}
                onChange={() => setMode("SINGLE")}
              />
              <i />
              <span>单一报价</span>
            </label>
            <label>
              <input
                type="radio"
                checked={mode === "TIER"}
                onChange={() => setMode("TIER")}
              />
              <i />
              <span>阶梯报价</span>
            </label>
          </div>
          <div className="quote-tier-heading">
            <b>{mode === "TIER" ? "阶梯报价" : "报价价格"}</b>
            <small>基础档固定从 1 {product.unit ?? "件"}开始</small>
          </div>
          <div className="quote-tier-editor">
            <div className="quote-tier-row is-head">
              <span>起订数量（{product.unit ?? "件"}）</span>
              <span>单价（元/{product.unit ?? "件"}）</span>
              <span />
            </div>
            {visibleTiers.map((tier, index) => (
              <div className="quote-tier-row" key={index}>
                <label
                  className={`quote-tier-input ${index === 0 ? "is-locked" : ""}`}
                >
                  <small>{index === 0 ? "基础" : "≥"}</small>
                  <input
                    value={tier.threshold}
                    readOnly={index === 0}
                    inputMode="numeric"
                    aria-label={`第${index + 1}档起订数量`}
                    onChange={(event) =>
                      updateTier(index, "threshold", event.target.value)
                    }
                  />
                </label>
                <label className="quote-tier-input">
                  <small>¥</small>
                  <input
                    value={tier.unitPrice}
                    inputMode="decimal"
                    aria-label={`第${index + 1}档单价`}
                    onChange={(event) =>
                      updateTier(index, "unitPrice", event.target.value)
                    }
                  />
                </label>
                <button
                  className="quote-tier-delete"
                  onClick={() => removeTier(index)}
                  aria-label={`删除第${index + 1}档`}
                  disabled={index === 0 || mode === "SINGLE"}
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            ))}
          </div>
          {mode === "TIER" && (
            <button
              className="quote-add-tier"
              onClick={addTier}
              disabled={tiers.length >= 30}
            >
              <Icon name="plus" size={15} />
              添加阶梯
            </button>
          )}
        </div>
        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field">
            <span>
              最小起订量（MOQ） <em>*</em>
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
              购买倍数 <em>*</em>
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
          <label className="supplier-form-field">
            <span>当前可售库存</span>
            <input
              value={`${product.stock.toLocaleString()} ${product.unit ?? "件"}`}
              readOnly
            />
            <small>可在列表「调整库存」中实时补货或核减</small>
          </label>
          <label className="supplier-form-field">
            <span>商品状态</span>
            <input
              value={
                product.status === "PUBLISHED"
                  ? "在售"
                  : product.status === "REJECTED"
                    ? "已驳回"
                    : product.status === "SUSPENDED"
                      ? "已下架"
                      : "待审核"
              }
              readOnly
            />
            <small>保存报价后对应 Listing 自动进入待审核</small>
          </label>
        </div>
        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
        <div className="supplier-readonly-note">
          <Icon name="shield" size={16} />
          <span>
            当前服务端会校验报价版本；已下单商品不受后续价规变更影响。
            商家提交的改价必须重新审核后才会对采购方展示。
          </span>
        </div>
      </div>
      <div className="supplier-drawer-footer">
        <button className="supplier-outline-button" onClick={onClose}>
          取消
        </button>
        {onResubmit && (
          <button
            className="supplier-outline-button"
            disabled={!canEdit || busy}
            onClick={() => void onResubmit()}
          >
            直接重新提审
          </button>
        )}
        <button
          className="supplier-primary-button"
          disabled={!canEdit || busy}
          onClick={() => void save()}
        >
          {busy ? "保存中…" : canEdit ? "保存并重新审核" : "无编辑权限"}
        </button>
      </div>
    </SupplierDrawer>
  );
}
