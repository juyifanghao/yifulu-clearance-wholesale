import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { productStatusLabel } from "../mock";
import { api } from "../services/api";
import type {
  CategoryOption,
  MarketScene,
  PlatformSection,
  Product,
  ProductMode,
  ProductStatus,
  SearchSeed,
  ToastMessage,
} from "../types";
import { ProductThumb } from "../components/ProductThumb";
import {
  Drawer,
  ImageLightbox,
  ModalDialog,
  PresetReasonPills,
} from "../components/Overlays";
import {
  CopyId,
  EmptyState,
  Avatar,
  Icon,
  PageTitle,
  SellerTypeBadge,
  StatusBadge,
  formatCategory,
  modeLabel,
  money,
} from "../components/ui";

const CONDITION_DISPLAY: Record<string, string> = {
  NEW_OVERSTOCK: "全新尾货",
  DISPLAY_SAMPLE: "门店撤柜样品",
  USED_EQUIPMENT: "闲置商用设备",
  MIXED_ASSETS: "撤场打包物资",
  OTHER: "其他合规物资",
};

const formatConditionText = (code?: string) =>
  code ? CONDITION_DISPLAY[code] ?? code : "—";

const formatDeliveryMethods = (methods?: string[]) => {
  if (!methods || methods.length === 0) return "快递发货 / 到店自提";
  return methods
    .map((m) => (m === "PICKUP" ? "到店自提" : "快递发货"))
    .join(" · ");
};

const REJECT_PRESETS = [
  "商品主图不清晰，请补充实拍清晰大图",
  "成色与瑕疵披露不完整，请如实补充细节说明",
  "所选商品类目与实物不符，请调整后重新提审",
  "起批门槛或阶梯单价设置存在异常，请核对后重提",
];

const SUSPEND_PRESETS = [
  "商品价格或可售库存存在异常，临时下架核查",
  "商品图文描述与实际物资状态不符",
  "违反平台商品发布规范，执行强制下架整改",
];

const DEMO_CATEGORY_PRESETS: Array<{
  code: string;
  name: string;
  scenes: MarketScene[];
  sortOrder: number;
}> = [
  {
    code: "HARDWARE",
    name: "五金工具",
    scenes: ["CLEARANCE", "WHOLESALE"],
    sortOrder: 15,
  },
  {
    code: "APPAREL",
    name: "服装鞋帽",
    scenes: ["CLEARANCE", "WHOLESALE"],
    sortOrder: 25,
  },
  {
    code: "OFFICE",
    name: "办公文具",
    scenes: ["WHOLESALE"],
    sortOrder: 35,
  },
  {
    code: "DISPLAY",
    name: "展示陈列",
    scenes: ["CLEARANCE"],
    sortOrder: 45,
  },
];

export function ProductPage({
  mode,
  products,
  isPlatform,
  merchantId,
  permissions,
  memberMerchantIds = [],
  searchSeed,
  hasMoreProducts = false,
  loadingMoreProducts = false,
  onLoadMoreProducts,
  onSave,
  onStatus,
  onProductUpdated,
  onNotify,
  onNavigate,
}: {
  mode: ProductMode | "all";
  products: Product[];
  isPlatform: boolean;
  merchantId?: string;
  permissions?: string[];
  memberMerchantIds?: string[];
  searchSeed?: SearchSeed | null;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onSave: (product: Product) => void;
  onStatus: (product: Product, status: ProductStatus) => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  onNavigate: (section: PlatformSection) => void;
}) {
  const modeProducts = useMemo(
    () =>
      products.filter((product) => mode === "all" || product.mode === mode),
    [products, mode],
  );
  const pendingCountInMode = useMemo(
    () => modeProducts.filter((p) => p.status === "PENDING_REVIEW").length,
    [modeProducts],
  );

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>(() =>
    isPlatform && mode !== "all" && pendingCountInMode > 0
      ? "待审核"
      : "全部状态",
  );
  const [categoryFilter, setCategoryFilter] = useState("全部类目");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchSuspendOpen, setBatchSuspendOpen] = useState(false);
  const [batchSuspendReason, setBatchSuspendReason] = useState("");
  const [batchSuspendError, setBatchSuspendError] = useState("");

  const [detailId, setDetailId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Product | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectBusy, setRejectBusy] = useState(false);
  const [rejectError, setRejectError] = useState("");
  const [suspendTarget, setSuspendTarget] = useState<Product | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendBusy, setSuspendBusy] = useState(false);
  const [suspendError, setSuspendError] = useState("");
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editor, setEditor] = useState<{ open: boolean; mode: ProductMode }>({
    open: false,
    mode: mode === "wholesale" ? "wholesale" : "clearance",
  });

  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      setSelectedIds(new Set());
      setStatus(
        isPlatform && mode !== "all" && pendingCountInMode > 0
          ? "待审核"
          : "全部状态",
      );
    }
  }, [mode, isPlatform, pendingCountInMode]);

  useEffect(() => {
    if (!searchSeed) return;
    if (
      searchSeed.section === "products" ||
      searchSeed.section === mode
    ) {
      setQuery(searchSeed.keyword);
      setStatus("全部状态");
    }
  }, [searchSeed, mode]);

  const detailProduct = useMemo(
    () => (detailId ? products.find((p) => p.id === detailId) ?? null : null),
    [detailId, products],
  );

  const canManageCatalog =
    !permissions || permissions.includes("platform.catalog.manage");
  const categories = Array.from(
    new Set(modeProducts.map((product) => product.category).filter(Boolean)),
  );
  const filtered = modeProducts.filter(
    (product) =>
      (!query ||
        `${product.title}${product.merchantName}${product.category}${formatCategory(product.category)}${product.skuCode ?? ""}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())) &&
      (categoryFilter === "全部类目" || product.category === categoryFilter) &&
      (status === "全部状态" || productStatusLabel[product.status] === status),
  );

  const canReviewProduct = (product: Product) => {
    if (memberMerchantIds.includes(product.merchantId)) return false;
    if (!permissions) return true;
    const needed =
      product.mode === "clearance"
        ? "platform.clearance.review"
        : "platform.wholesale.review";
    return permissions.includes(needed);
  };

  const canSuspendProduct = (product: Product) => {
    if (isPlatform) {
      return canManageCatalog && !memberMerchantIds.includes(product.merchantId);
    }
    return true;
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
    (p) => isPlatform && p.status === "PENDING_REVIEW" && canReviewProduct(p),
  );
  const batchSuspendable = selectedProducts.filter(
    (p) => p.status === "PUBLISHED" && canSuspendProduct(p),
  );

  const handleBatchApprove = async () => {
    if (batchApprovable.length === 0) return;
    setBatchBusy(true);
    let ok = 0;
    let failed = 0;
    for (const item of batchApprovable) {
      try {
        const updated = await api.updateProductStatus(item, "PUBLISHED");
        onProductUpdated?.(updated);
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setBatchBusy(false);
    setSelectedIds(new Set());
    if (ok > 0) {
      onNotify?.(
        failed > 0
          ? `批量审核完成：通过 ${ok} 款，${failed} 款因状态冲突跳过`
          : `已批量审核通过 ${ok} 款商品并同步上架`,
        failed > 0 ? "info" : "success",
      );
    } else {
      onNotify?.("所选商品未能完成审核，请刷新列表重试", "warning");
    }
  };

  const submitBatchSuspend = async (event: FormEvent) => {
    event.preventDefault();
    if (batchSuspendable.length === 0) return;
    const reason = batchSuspendReason.trim();
    if (isPlatform && !reason) {
      setBatchSuspendError("请填写批量下架原因");
      return;
    }
    setBatchBusy(true);
    setBatchSuspendError("");
    let ok = 0;
    let failed = 0;
    for (const item of batchSuspendable) {
      try {
        const updated = isPlatform
          ? await api.suspendListingWithReason(item, reason)
          : await api.updateProductStatus(item, "SUSPENDED");
        onProductUpdated?.(updated);
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setBatchBusy(false);
    setBatchSuspendOpen(false);
    setBatchSuspendReason("");
    setSelectedIds(new Set());
    if (ok > 0) {
      onNotify?.(
        failed > 0
          ? `已下架 ${ok} 款商品，${failed} 款操作失败`
          : `已批量下架 ${ok} 款商品`,
        "info",
      );
    } else {
      onNotify?.("批量下架未成功，请刷新后重试", "warning");
    }
  };

  const submitRejectListing = async (event: FormEvent) => {
    event.preventDefault();
    if (!rejectTarget) return;
    if (!rejectReason.trim()) {
      setRejectError("请填写明确的商品驳回修改意见");
      return;
    }
    setRejectBusy(true);
    setRejectError("");
    try {
      const updated = await api.rejectListing(rejectTarget, rejectReason);
      onProductUpdated?.(updated);
      onNotify?.("商品已驳回，修改意见已同步商家", "info");
      setRejectTarget(null);
      setRejectReason("");
    } catch (cause) {
      setRejectError(
        cause instanceof Error ? cause.message : "商品驳回操作失败",
      );
    } finally {
      setRejectBusy(false);
    }
  };

  const submitSuspendListing = async (event: FormEvent) => {
    event.preventDefault();
    if (!suspendTarget) return;
    if (!suspendReason.trim()) {
      setSuspendError("请填写商品下架原因");
      return;
    }
    setSuspendBusy(true);
    setSuspendError("");
    try {
      const updated = await api.suspendListingWithReason(
        suspendTarget,
        suspendReason,
      );
      onProductUpdated?.(updated);
      onNotify?.("商品已执行下架", "info");
      setSuspendTarget(null);
      setSuspendReason("");
    } catch (cause) {
      setSuspendError(
        cause instanceof Error ? cause.message : "商品下架操作失败",
      );
    } finally {
      setSuspendBusy(false);
    }
  };

  const title = isPlatform
    ? mode === "clearance"
      ? "企业清仓审核"
      : mode === "wholesale"
        ? "批发商品审核"
        : "类目与商品"
    : mode === "clearance"
      ? "企业清仓"
      : "批发商品";
  const openEditor = () =>
    setEditor({
      open: true,
      mode: mode === "wholesale" ? "wholesale" : "clearance",
    });

  const statusTabs: Array<{ key: string; label: string; count: number }> = [
    { key: "全部状态", label: "全部", count: modeProducts.length },
    {
      key: "待审核",
      label: "待审核",
      count: modeProducts.filter((p) => p.status === "PENDING_REVIEW").length,
    },
    {
      key: "已上架",
      label: "已上架",
      count: modeProducts.filter((p) => p.status === "PUBLISHED").length,
    },
    {
      key: "需修改",
      label: "需修改",
      count: modeProducts.filter((p) => p.status === "REJECTED").length,
    },
    {
      key: "已下架",
      label: "已下架",
      count: modeProducts.filter((p) => p.status === "SUSPENDED").length,
    },
  ];

  return (
    <div className="list-page">
      <PageTitle
        title={title}
        action={
          !isPlatform && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={api.isLive()}
              title={
                api.isLive()
                  ? "请在商家工作台的「清仓批次」或「商品与报价」发布商品"
                  : undefined
              }
              onClick={openEditor}
            >
              <Icon name="plus" size={16} />
              {mode === "clearance" ? "发布清仓商品" : "发布批发商品"}
            </button>
          )
        }
      >
        {isPlatform && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canManageCatalog}
            title={canManageCatalog ? undefined : "当前角色无类目管理权限"}
            onClick={() => setCategoryModalOpen(true)}
          >
            <Icon name="clipboard" size={16} />
            类目管理
          </button>
        )}
        {isPlatform && mode !== "all" && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate("products")}
          >
            <Icon name="list" size={16} />
            全部商品
          </button>
        )}
      </PageTitle>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索商品名称、货号、商家或类目"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => setQuery("")}
              aria-label="清空关键词"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="按商品类目筛选"
        >
          <option value="全部类目">全部类目</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {formatCategory(cat)}
            </option>
          ))}
        </select>
        <span className="filter-spacer" />
      </div>

      {selectedProducts.length > 0 && (
        <div className="batch-action-bar" role="region" aria-label="批量操作栏">
          <span className="batch-count">
            已勾选 <b>{selectedProducts.length}</b> 款商品
          </span>
          <div className="batch-buttons">
            {isPlatform && (
              <button
                type="button"
                className="btn btn-primary btn-xs"
                disabled={batchBusy || batchApprovable.length === 0}
                title={
                  batchApprovable.length === 0
                    ? "勾选项中没有您可审核通过的待审商品"
                    : undefined
                }
                onClick={() => void handleBatchApprove()}
              >
                <Icon name="check" size={14} />
                批量审核通过（{batchApprovable.length}）
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={batchBusy || batchSuspendable.length === 0}
              title={
                batchSuspendable.length === 0
                  ? "勾选项中没有您可下架的在售商品"
                  : undefined
              }
              onClick={() => {
                setBatchSuspendError("");
                setBatchSuspendReason("");
                setBatchSuspendOpen(true);
              }}
            >
              批量下架（{batchSuspendable.length}）
            </button>
            <button
              type="button"
              className="link-button"
              disabled={batchBusy}
              onClick={() => setSelectedIds(new Set())}
            >
              取消选择
            </button>
          </div>
        </div>
      )}

      <div className="table-card">
        <div className="table-toolbar">
          <div className="table-tabs">
            {statusTabs.map((item) => (
              <button
                type="button"
                key={item.key}
                className={status === item.key ? "active" : ""}
                onClick={() => setStatus(item.key)}
              >
                {item.label} <em>{item.count}</em>
              </button>
            ))}
          </div>
          <div className="table-actions">
            <span>当前筛选 {filtered.length} 款商品</span>
          </div>
        </div>
        <div className="data-table product-table">
          <div className="data-thead">
            <span className="check-cell">
              <input
                type="checkbox"
                checked={allFilteredSelected}
                onChange={toggleSelectAll}
                aria-label="全选当前列表商品"
              />
            </span>
            <span>商品信息</span>
            <span>{isPlatform ? "所属商家" : "销售模式"}</span>
            <span>{mode === "wholesale" ? "起批 / 单价" : "参考价格"}</span>
            <span>可售 / 已售</span>
            <span>状态</span>
            <span>更新时间</span>
            <span>操作</span>
          </div>
          {filtered.map((product) => {
            const reviewAllowed = canReviewProduct(product);
            const selfOwned = memberMerchantIds.includes(product.merchantId);
            const checked = selectedIds.has(product.id);
            return (
              <div
                className={`data-tr ${checked ? "is-row-selected" : ""}`}
                key={product.id}
              >
                <span className="check-cell">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSelectRow(product.id)}
                    aria-label={`选择${product.title}`}
                  />
                </span>
                <span className="product-info-cell">
                  <ProductThumb product={product} />
                  <span>
                    <b>{product.title}</b>
                    <small>
                      {formatCategory(product.category)} ·{" "}
                      {modeLabel[product.mode]}
                      {product.skuCode ? ` · ${product.skuCode}` : ""}
                      {product.stockSource === "DROPSHIP" ? " · 代发" : ""}
                    </small>
                  </span>
                </span>
                <span>
                  {isPlatform ? (
                    <span className="merchant-inline">
                      <Avatar text={product.merchantName} />
                      <span className="merchant-inline-name">
                        {product.merchantName}
                      </span>
                      <SellerTypeBadge sellerType={product.sellerType} />
                    </span>
                  ) : product.mode === "clearance" ? (
                    product.saleMode === "TAKE_ALL" ? (
                      "整批打包"
                    ) : (
                      "按件销售"
                    )
                  ) : (
                    "阶梯批发"
                  )}
                </span>
                <span>
                  {product.mode === "wholesale" ? (
                    <>
                      <strong className="price-text">
                        {money(product.price)}
                      </strong>
                      <small>
                        {product.minOrderQty ?? 1}
                        {product.unit ?? "件"}起批
                      </small>
                    </>
                  ) : (
                    <>
                      <strong className="price-text">
                        {money(product.price)}
                      </strong>
                      <small>
                        {product.saleMode === "TAKE_ALL"
                          ? "整批打包价"
                          : "单件价"}
                      </small>
                    </>
                  )}
                </span>
                <span>
                  {product.stockRestricted ? (
                    <>
                      <b className="muted-text">—</b>
                      <small>无库存权限</small>
                    </>
                  ) : (
                    <>
                      <b>{product.stock.toLocaleString()}</b>
                      <small>已售 {product.sold.toLocaleString()}</small>
                    </>
                  )}
                </span>
                <span>
                  <StatusBadge status={product.status} />
                  {product.reason && product.status !== "PUBLISHED" && (
                    <small className="warning-text">{product.reason}</small>
                  )}
                </span>
                <span className="muted-text">{product.updatedAt}</span>
                <span className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setDetailId(product.id)}
                  >
                    巡检详情
                  </button>
                  {isPlatform && product.status === "PENDING_REVIEW" && (
                    <>
                      <button
                        type="button"
                        className="link-button link-green"
                        disabled={!reviewAllowed}
                        title={
                          selfOwned
                            ? "不能审核所属商家的商品"
                            : !reviewAllowed
                              ? "当前账号无对应板块商品审核权限"
                              : undefined
                        }
                        onClick={() => onStatus(product, "PUBLISHED")}
                      >
                        通过
                      </button>
                      <button
                        type="button"
                        className="link-button link-red"
                        disabled={!reviewAllowed}
                        title={
                          selfOwned
                            ? "不能驳回所属商家的商品"
                            : !reviewAllowed
                              ? "当前账号无对应板块商品审核权限"
                              : undefined
                        }
                        onClick={() => {
                          setRejectError("");
                          setRejectReason("");
                          setRejectTarget(product);
                        }}
                      >
                        驳回
                      </button>
                    </>
                  )}
                  {isPlatform && product.status === "PUBLISHED" && (
                    <button
                      type="button"
                      className="link-button link-red"
                      disabled={!canManageCatalog || selfOwned}
                      title={
                        selfOwned
                          ? "不能以平台身份下架所属商家商品"
                          : !canManageCatalog
                            ? "当前角色无商品治理权限"
                            : undefined
                      }
                      onClick={() => {
                        setSuspendError("");
                        setSuspendReason("");
                        setSuspendTarget(product);
                      }}
                    >
                      下架
                    </button>
                  )}
                  {!isPlatform && product.status === "PUBLISHED" && (
                    <button
                      type="button"
                      className="link-button link-red"
                      onClick={() => onStatus(product, "SUSPENDED")}
                    >
                      下架
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {filtered.length === 0 && (
          <EmptyState title="没有找到匹配商品" desc="试试切换状态标签或修改关键词" />
        )}
        {hasMoreProducts && onLoadMoreProducts && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreProducts}
              onClick={onLoadMoreProducts}
            >
              {loadingMoreProducts ? "正在加载…" : "加载更多商品"}
            </button>
          </div>
        )}
      </div>

      {/* Right Inspection Drawer */}
      <Drawer
        open={Boolean(detailProduct)}
        width="lg"
        title={detailProduct?.title ?? "商品详情"}
        badge={
          detailProduct ? <StatusBadge status={detailProduct.status} /> : null
        }
        subtitle={
          detailProduct ? (
            <span>
              {modeLabel[detailProduct.mode]} ·{" "}
              {formatCategory(detailProduct.category)} ·{" "}
              {detailProduct.merchantName}
            </span>
          ) : null
        }
        onClose={() => setDetailId(null)}
        footer={
          detailProduct ? (
            <>
              <div className="row-actions">
                {isPlatform && detailProduct.status === "PENDING_REVIEW" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!canReviewProduct(detailProduct)}
                      title={
                        memberMerchantIds.includes(detailProduct.merchantId)
                          ? "不能审核所属商家的商品"
                          : !canReviewProduct(detailProduct)
                            ? "当前账号无对应板块商品审核权限"
                            : undefined
                      }
                      onClick={() => {
                        onStatus(detailProduct, "PUBLISHED");
                        setDetailId(null);
                      }}
                    >
                      <Icon name="check" size={15} />
                      审核通过并上架
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={!canReviewProduct(detailProduct)}
                      title={
                        memberMerchantIds.includes(detailProduct.merchantId)
                          ? "不能驳回所属商家的商品"
                          : !canReviewProduct(detailProduct)
                            ? "当前账号无对应板块商品审核权限"
                            : undefined
                      }
                      onClick={() => {
                        const target = detailProduct;
                        setDetailId(null);
                        setRejectError("");
                        setRejectReason("");
                        setRejectTarget(target);
                      }}
                    >
                      驳回修改
                    </button>
                  </>
                )}
                {isPlatform && detailProduct.status === "PUBLISHED" && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={!canSuspendProduct(detailProduct)}
                    title={
                      !canSuspendProduct(detailProduct)
                        ? "当前账号不可强制下架该商品"
                        : undefined
                    }
                    onClick={() => {
                      const target = detailProduct;
                      setDetailId(null);
                      setSuspendError("");
                      setSuspendReason("");
                      setSuspendTarget(target);
                    }}
                  >
                    强制下架
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailId(null)}
              >
                关闭
              </button>
            </>
          ) : null
        }
      >
        {detailProduct && (
          <>
            <div className="detail-product-hero">
              <ProductThumb
                product={detailProduct}
                large
                onZoom={setLightboxUrl}
              />
              <div className="detail-hero-meta">
                <h3>{detailProduct.title}</h3>
                <p>
                  <span>{detailProduct.merchantName}</span>
                  <SellerTypeBadge sellerType={detailProduct.sellerType} />
                </p>
                <div className="detail-hero-price">
                  <strong>{money(detailProduct.price)}</strong>
                  <small>
                    {detailProduct.mode === "clearance"
                      ? detailProduct.saleMode === "TAKE_ALL"
                        ? "整批买断总价"
                        : "按件清仓单价"
                      : `${detailProduct.minOrderQty ?? 1}${detailProduct.unit ?? "件"}起批`}
                  </small>
                </div>
              </div>
            </div>

            <dl className="detail-kv-grid">
              <div>
                <dt>商品发布编号</dt>
                <dd>
                  <CopyId id={detailProduct.listingId || detailProduct.id} />
                </dd>
              </div>
              <div>
                <dt>所属类目</dt>
                <dd>{formatCategory(detailProduct.category)}</dd>
              </div>
              <div>
                <dt>可售库存 / 累计已售</dt>
                <dd>
                  {detailProduct.stockRestricted
                    ? "无库存读取权限"
                    : `${detailProduct.stock.toLocaleString()} / ${detailProduct.sold.toLocaleString()} ${detailProduct.unit ?? "件"}`}
                </dd>
              </div>
              <div>
                <dt>履约与交付方式</dt>
                <dd>
                  {detailProduct.stockSource === "DROPSHIP"
                    ? "合作供应商代发"
                    : "商家自营仓发"}{" "}
                  · {formatDeliveryMethods(detailProduct.deliveryMethods)}
                </dd>
              </div>
              {detailProduct.deliveryFeeCents != null && (
                <div>
                  <dt>基础运费标准</dt>
                  <dd>
                    {detailProduct.deliveryFeeCents === 0
                      ? "包邮 / 自提免运费"
                      : money(detailProduct.deliveryFeeCents / 100)}
                  </dd>
                </div>
              )}
              <div>
                <dt>最近更新时间</dt>
                <dd>{detailProduct.updatedAt}</dd>
              </div>
              {detailProduct.mode === "clearance" ? (
                <>
                  <div>
                    <dt>售卖方式</dt>
                    <dd>
                      {detailProduct.saleMode === "TAKE_ALL"
                        ? "整批打包转让"
                        : "按件拆分销售"}
                    </dd>
                  </div>
                  <div>
                    <dt>物资成色</dt>
                    <dd>{formatConditionText(detailProduct.condition)}</dd>
                  </div>
                  {detailProduct.publicLocation && (
                    <div>
                      <dt>所在地区</dt>
                      <dd>{detailProduct.publicLocation}</dd>
                    </div>
                  )}
                  {detailProduct.expiresAt && (
                    <div>
                      <dt>批次有效期至</dt>
                      <dd>{detailProduct.expiresAt}</dd>
                    </div>
                  )}
                  {detailProduct.defects && (
                    <div className="full">
                      <dt>瑕疵与使用情况披露</dt>
                      <dd>{detailProduct.defects}</dd>
                    </div>
                  )}
                  {detailProduct.handoverTerms && (
                    <div className="full">
                      <dt>交接与提货说明</dt>
                      <dd>{detailProduct.handoverTerms}</dd>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <dt>起批与加购步进</dt>
                    <dd>
                      {detailProduct.minOrderQty ?? 1}
                      {detailProduct.unit ?? "件"}起批 · 每次递增{" "}
                      {detailProduct.purchaseStep ?? 1}
                      {detailProduct.unit ?? "件"}
                    </dd>
                  </div>
                  <div>
                    <dt>商家货号与规格</dt>
                    <dd>
                      {detailProduct.skuCode || "标准统规"}
                      {detailProduct.specs ? ` · ${detailProduct.specs}` : ""}
                    </dd>
                  </div>
                  {detailProduct.description && (
                    <div className="full">
                      <dt>商品采购说明</dt>
                      <dd>{detailProduct.description}</dd>
                    </div>
                  )}
                </>
              )}
              {detailProduct.reason && (
                <div className="full">
                  <dt>最近审核 / 治理记录</dt>
                  <dd>{detailProduct.reason}</dd>
                </div>
              )}
            </dl>

            {detailProduct.mode === "wholesale" &&
              detailProduct.tiers &&
              detailProduct.tiers.length > 0 && (
                <div className="drawer-sub-section">
                  <div className="form-section-title">阶梯批发报价表</div>
                  <div className="tier-table">
                    <div className="tier-row tier-head">
                      <span>采购起订量</span>
                      <span>阶梯单价</span>
                      <span>计价说明</span>
                    </div>
                    {detailProduct.tiers.map((tier, idx) => (
                      <div className="tier-row" key={`${tier.threshold}-${idx}`}>
                        <b>
                          ≥ {tier.threshold} {detailProduct.unit ?? "件"}
                        </b>
                        <strong className="price-text">
                          {money(tier.unitPrice)}
                        </strong>
                        <span>
                          {idx === 0 ? "标准起批价" : `第 ${idx + 1} 档量大优惠`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {detailProduct.mode === "clearance" &&
              detailProduct.assets &&
              detailProduct.assets.length > 0 && (
                <div className="drawer-sub-section">
                  <div className="form-section-title">清仓批次物资明细</div>
                  <div className="tier-table">
                    <div className="tier-row tier-head">
                      <span>物资名称</span>
                      <span>核定数量</span>
                      <span>计价单位</span>
                    </div>
                    {detailProduct.assets.map((asset, idx) => (
                      <div className="tier-row" key={`${asset.name}-${idx}`}>
                        <b>{asset.name}</b>
                        <span>{asset.quantity.toLocaleString()}</span>
                        <span>{asset.unit}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
          </>
        )}
      </Drawer>

      <ImageLightbox
        src={lightboxUrl}
        alt={detailProduct?.title ?? "商品主图"}
        onClose={() => setLightboxUrl(null)}
      />

      {/* Single Reject Modal */}
      <ModalDialog
        open={Boolean(rejectTarget)}
        title={rejectTarget ? `驳回商品审核 · ${rejectTarget.title}` : "驳回商品"}
        subtitle={
          rejectTarget
            ? `${rejectTarget.merchantName} · ${modeLabel[rejectTarget.mode]} · ${formatCategory(rejectTarget.category)}`
            : undefined
        }
        dirty={Boolean(rejectReason.trim())}
        busy={rejectBusy}
        onClose={() => setRejectTarget(null)}
      >
        {rejectTarget && (
          <form onSubmit={submitRejectListing}>
            <PresetReasonPills
              options={REJECT_PRESETS}
              value={rejectReason}
              onSelect={setRejectReason}
              label="点击常用意见快速填入："
            />
            <label className="form-field mt-10">
              <span>
                驳回修改意见 <em>*</em>
              </span>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="请说明需补充的图片、成色说明或价格调整原因"
              />
            </label>
            {rejectError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{rejectError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setRejectTarget(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-danger"
                disabled={rejectBusy}
              >
                {rejectBusy ? "提交中…" : "确认驳回商品"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Single Suspend Modal */}
      <ModalDialog
        open={Boolean(suspendTarget)}
        title={suspendTarget ? `强制下架商品 · ${suspendTarget.title}` : "下架商品"}
        subtitle={suspendTarget?.merchantName}
        dirty={Boolean(suspendReason.trim())}
        busy={suspendBusy}
        onClose={() => setSuspendTarget(null)}
      >
        {suspendTarget && (
          <form onSubmit={submitSuspendListing}>
            <PresetReasonPills
              options={SUSPEND_PRESETS}
              value={suspendReason}
              onSelect={setSuspendReason}
              label="常用下架原因："
            />
            <label className="form-field mt-10">
              <span>
                下架原因说明 <em>*</em>
              </span>
              <textarea
                rows={3}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="请填写商品下架整改原因"
              />
            </label>
            {suspendError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{suspendError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSuspendTarget(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-danger"
                disabled={suspendBusy}
              >
                {suspendBusy ? "提交中…" : "确认执行下架"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Batch Suspend Modal */}
      <ModalDialog
        open={batchSuspendOpen}
        title={`批量下架已选商品（${batchSuspendable.length} 款）`}
        dirty={Boolean(batchSuspendReason.trim())}
        busy={batchBusy}
        onClose={() => !batchBusy && setBatchSuspendOpen(false)}
      >
        <form onSubmit={submitBatchSuspend}>
          {isPlatform ? (
            <>
              <PresetReasonPills
                options={SUSPEND_PRESETS}
                value={batchSuspendReason}
                onSelect={setBatchSuspendReason}
                label="常用下架原因："
              />
              <label className="form-field mt-10">
                <span>
                  批量下架原因 <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={batchSuspendReason}
                  onChange={(e) => setBatchSuspendReason(e.target.value)}
                  placeholder="该原因将同步记录至每款被下架商品的审核记录中"
                />
              </label>
            </>
          ) : (
            <p className="muted-paragraph">
              确认将已勾选的 {batchSuspendable.length} 款在售商品统一下架？
            </p>
          )}
          {batchSuspendError && (
            <div className="form-error">
              <Icon name="alert" size={15} />
              <span>{batchSuspendError}</span>
            </div>
          )}
          <div className="modal-form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={batchBusy}
              onClick={() => setBatchSuspendOpen(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-danger"
              disabled={batchBusy}
            >
              {batchBusy ? "批量处理中…" : "确认批量下架"}
            </button>
          </div>
        </form>
      </ModalDialog>

      {categoryModalOpen && isPlatform && (
        <CategoryDictionaryModal
          onClose={() => setCategoryModalOpen(false)}
          onNotify={onNotify}
        />
      )}
      {editor.open && !api.isLive() && (
        <ProductEditor
          mode={editor.mode}
          merchantId={merchantId}
          onClose={() => setEditor({ ...editor, open: false })}
          onSave={(product) => {
            onSave(product);
            setEditor({ ...editor, open: false });
          }}
        />
      )}
    </div>
  );
}

function CategoryDictionaryModal({
  onClose,
  onNotify,
}: {
  onClose: () => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [items, setItems] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [parentCode, setParentCode] = useState("");
  const [scenes, setScenes] = useState<MarketScene[]>(["CLEARANCE", "WHOLESALE"]);
  const [sortOrder, setSortOrder] = useState("20");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isCategoryDirty = Boolean(code.trim() || name.trim());

  const loadCategories = async () => {
    if (!api.isLive()) {
      setItems([
        {
          code: "GENERAL",
          name: "日用百货",
          parentCode: "",
          scenes: ["CLEARANCE", "WHOLESALE"],
          sortOrder: 10,
          enabled: true,
        },
        {
          code: "EQUIPMENT",
          name: "商用设备",
          parentCode: "",
          scenes: ["CLEARANCE"],
          sortOrder: 20,
          enabled: true,
        },
        {
          code: "PACKAGING",
          name: "包装耗材",
          parentCode: "",
          scenes: ["WHOLESALE"],
          sortOrder: 30,
          enabled: true,
        },
      ]);
      return;
    }
    setLoading(true);
    try {
      const list = await api.loadAllPlatformCategories();
      setItems(list);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "读取类目列表失败",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCategories();
  }, []);

  const rootCategories = useMemo(
    () =>
      items.filter(
        (item) =>
          !item.parentCode && item.code !== code.trim().toUpperCase(),
      ),
    [items, code],
  );

  const categoryNameByCode = useMemo(
    () => new Map(items.map((item) => [item.code, item.name])),
    [items],
  );

  const toggleScene = (scene: MarketScene) => {
    setScenes((prev) =>
      prev.includes(scene)
        ? prev.filter((item) => item !== scene)
        : [...prev, scene],
    );
  };

  const applyPreset = (preset: {
    code: string;
    name: string;
    scenes: MarketScene[];
    sortOrder: number;
  }) => {
    setError("");
    setCode(preset.code);
    setName(preset.name);
    setParentCode("");
    setScenes(preset.scenes);
    setSortOrder(String(preset.sortOrder));
    setEnabled(true);
  };

  const selectForEdit = (item: CategoryOption) => {
    setError("");
    setCode(item.code);
    setName(item.name);
    setParentCode(item.parentCode ?? "");
    setScenes(
      item.scenes && item.scenes.length > 0
        ? item.scenes
        : ["CLEARANCE", "WHOLESALE"],
    );
    setSortOrder(String(item.sortOrder ?? 10));
    setEnabled(item.enabled !== false);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedCode = code.trim().toUpperCase();
    const normalizedName = name.trim();
    const normalizedParent = parentCode.trim().toUpperCase();
    const orderNum = Number(sortOrder);
    if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(normalizedCode)) {
      setError(
        "类目编码须以大写字母开头，仅含大写字母、数字或下划线（2-40 位）",
      );
      return;
    }
    if (!normalizedName) {
      setError("请填写类目中文名称");
      return;
    }
    if (scenes.length === 0) {
      setError("请至少勾选一个适用交易板块（企业清仓或批发市场）");
      return;
    }
    if (!Number.isInteger(orderNum) || orderNum < 0 || orderNum > 100000) {
      setError("排序值须为 0 至 100000 的整数");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        code: normalizedCode,
        name: normalizedName,
        parentCode: normalizedParent,
        scenes,
        sortOrder: orderNum,
        enabled,
      };
      if (api.isLive()) {
        await api.saveCategory(payload);
        await loadCategories();
      } else {
        setItems((prev) => [
          ...prev.filter((item) => item.code !== normalizedCode),
          payload,
        ]);
      }
      onNotify?.(`类目「${normalizedName}」已保存生效`, "success");
      setCode("");
      setName("");
      setParentCode("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "类目保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      open
      width="lg"
      title="平台商品类目管理"
      dirty={isCategoryDirty}
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <span />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={saving}
            onClick={onClose}
          >
            关闭
          </button>
        </>
      }
    >
      <div>
          <div className="preset-bar">
            <span>常用类目快捷填入：</span>
            {DEMO_CATEGORY_PRESETS.map((preset) => (
              <button
                key={preset.code}
                type="button"
                className="preset-chip"
                onClick={() => applyPreset(preset)}
              >
                + {preset.name}
              </button>
            ))}
          </div>

          <form className="category-save-form" onSubmit={handleSubmit}>
            <div className="form-grid">
              <label className="form-field">
                <span>
                  类目名称 <em>*</em>
                </span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：五金工具"
                />
              </label>
              <label className="form-field">
                <span>
                  类目编码 <em>*</em>
                </span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="大写英文标识，如 HARDWARE"
                />
              </label>
              <label className="form-field">
                <span>上级类目</span>
                <select
                  value={parentCode}
                  onChange={(e) => setParentCode(e.target.value)}
                >
                  <option value="">顶级类目（无上级）</option>
                  {rootCategories.map((cat) => (
                    <option key={cat.code} value={cat.code}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span>展示排序权重</span>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                />
              </label>
              <div className="form-field">
                <span>
                  适用板块 <em>*</em>
                </span>
                <div className="check-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={scenes.includes("CLEARANCE")}
                      onChange={() => toggleScene("CLEARANCE")}
                    />
                    企业清仓
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={scenes.includes("WHOLESALE")}
                      onChange={() => toggleScene("WHOLESALE")}
                    />
                    批发市场
                  </label>
                </div>
              </div>
              <div className="form-field">
                <span>启用状态</span>
                <div className="check-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                    />
                    启用该类目（允许商家入驻与发品选用）
                  </label>
                </div>
              </div>
            </div>
            {error && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{error}</span>
              </div>
            )}
            <div className="category-form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving}
              >
                {saving ? "保存中…" : "保存类目"}
              </button>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => {
                  setCode("");
                  setName("");
                  setParentCode("");
                  setScenes(["CLEARANCE", "WHOLESALE"]);
                  setSortOrder("20");
                  setEnabled(true);
                  setError("");
                }}
              >
                清空重填
              </button>
            </div>
          </form>

          <div className="form-section-title row-title">
            <span>已配置类目（{items.length}）</span>
            <button
              type="button"
              className="link-button"
              disabled={loading}
              onClick={() => void loadCategories()}
            >
              {loading ? "加载中…" : "刷新列表"}
            </button>
          </div>
          <div className="tier-table category-dict-table">
            <div className="tier-row tier-head category-dict-row">
              <span>类目名称</span>
              <span>编码标识</span>
              <span>适用板块</span>
              <span>排序</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {items.map((item) => (
              <div className="tier-row category-dict-row" key={item.code}>
                <b>
                  {item.name}
                  {item.parentCode
                    ? `（上级：${categoryNameByCode.get(item.parentCode) ?? item.parentCode}）`
                    : ""}
                </b>
                <span className="muted-text">{item.code}</span>
                <span>
                  {(item.scenes ?? [])
                    .map((s) => (s === "CLEARANCE" ? "清仓" : "批发"))
                    .join(" / ") || "—"}
                </span>
                <span>{item.sortOrder ?? 0}</span>
                <span>
                  <StatusBadge
                    status={item.enabled === false ? "已停用" : "启用中"}
                  />
                </span>
                <span>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => selectForEdit(item)}
                  >
                    编辑
                  </button>
                </span>
              </div>
            ))}
            {items.length === 0 && (
              <div className="empty-inline compact-empty">暂无类目记录</div>
            )}
          </div>
      </div>
    </ModalDialog>
  );
}

export function ProductEditor({
  mode,
  merchantId,
  onClose,
  onSave,
}: {
  mode: ProductMode;
  merchantId?: string;
  onClose: () => void;
  onSave: (product: Product) => void;
}) {
  const [step, setStep] = useState(1);
  const [title, setTitle] = useState(mode === "clearance" ? "" : "");
  const [category, setCategory] = useState(
    mode === "clearance" ? "商用设备" : "家居百货",
  );
  const [price, setPrice] = useState(mode === "clearance" ? "" : "9.80");
  const [stock, setStock] = useState(mode === "clearance" ? "1" : "1000");
  const [saleMode, setSaleMode] = useState<"PIECE" | "TAKE_ALL">("PIECE");
  const [minOrderQty, setMinOrderQty] = useState("20");
  const [stepQty, setStepQty] = useState("10");
  const [condition, setCondition] = useState("全新库存");
  const [assetRef, setAssetRef] = useState("");
  const [defects, setDefects] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveError, setLiveError] = useState("");
  const [saved, setSaved] = useState(false);
  const fieldError = !title.trim()
    ? "请先填写商品名称"
    : !price || Number(price) <= 0
      ? "请填写有效价格"
      : !stock || Number(stock) <= 0
        ? "请填写库存"
        : "";
  const submit = async () => {
    if (fieldError) {
      setSaved(false);
      return;
    }
    if (api.isLive()) {
      if (!merchantId) {
        setLiveError("当前账号没有可经营的商家");
        return;
      }
      if (!imageFile) {
        setLiveError("请上传至少一张商品图片");
        return;
      }
      if (mode === "clearance" && (!assetRef.trim() || !defects.trim())) {
        setLiveError("清仓商品需要填写资产编号和瑕疵说明");
        return;
      }
      setLiveError("");
      setBusy(true);
      try {
        const evidence = await api.uploadEvidence(imageFile);
        const priceCents = Math.round(Number(price) * 100);
        let created: any;
        if (mode === "clearance") {
          const conditionCode =
            (
              {
                全新库存: "NEW_OVERSTOCK",
                尾货积压: "MIXED_ASSETS",
                闲置资产: "DISPLAY_SAMPLE",
                二手设备: "USED_EQUIPMENT",
              } as Record<string, string>
            )[condition] ?? "OTHER";
          created = await api.createClearance({
            merchantId,
            title,
            category,
            saleMode,
            assets: [
              {
                assetRef: assetRef.trim(),
                name: title,
                quantity: saleMode === "TAKE_ALL" ? 1 : Number(stock),
                unit: "件",
              },
            ],
            priceCents,
            negotiable: true,
            disclosure: {
              condition: conditionCode,
              defects,
              manufactureYear: null,
              publicLocation: "待补充公开地区",
              images: [evidence.id],
              handoverTerms: "物流或自提，具体以商家确认",
              afterSalesTerms: "按平台售后规则处理",
              policyVersion: "v2.1",
            },
            deliveryMethods: ["SHIP", "PICKUP"],
            deliveryFeeCents: 0,
            expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
          });
        } else {
          created = await api.createWholesale({
            merchantId,
            spuId: `spu-${Date.now()}`,
            skuCode: `sku-${Date.now()}`,
            title,
            category,
            unit: "件",
            minOrderQty: Number(minOrderQty),
            purchaseStep: Number(stepQty),
            tiers: [
              { threshold: 1, unitPriceCents: priceCents },
              {
                threshold: Math.max(100, Number(minOrderQty)),
                unitPriceCents: Math.max(1, priceCents - 50),
              },
            ],
            mixedGroupId: "",
            deliveryMethods: ["SHIP", "PICKUP"],
            deliveryFeeCents: 0,
            description: "请补充商品详情",
            images: [evidence.id],
            stock: Number(stock),
          });
        }
        const product: Product = {
          id: created.id,
          listingId: created.id,
          title,
          mode,
          status: "PENDING_REVIEW",
          merchantId,
          merchantName: "当前商家",
          category,
          price: Number(price),
          stock: Number(stock),
          sold: 0,
          updatedAt: "刚刚",
          cover: mode === "clearance" ? "新" : "批",
          accent: mode === "clearance" ? "steel" : "mint",
          saleMode: mode === "clearance" ? saleMode : undefined,
          condition: mode === "clearance" ? condition : undefined,
          minOrderQty: mode === "wholesale" ? Number(minOrderQty) : undefined,
          purchaseStep: mode === "wholesale" ? Number(stepQty) : undefined,
          skuCount: mode === "wholesale" ? 1 : undefined,
        };
        onSave(product);
        setSaved(true);
      } catch (cause) {
        setLiveError(
          cause instanceof Error ? cause.message : "提交失败，请检查字段和图片",
        );
      } finally {
        setBusy(false);
      }
      return;
    }
    const product: Product = {
      id: `p-${Date.now()}`,
      title,
      mode,
      status: "PENDING_REVIEW",
      merchantId: "m-001",
      merchantName: "华东商用设备仓",
      category,
      price: Number(price),
      stock: Number(stock),
      sold: 0,
      updatedAt: "刚刚",
      cover: mode === "clearance" ? "新" : "批",
      accent: mode === "clearance" ? "steel" : "mint",
      saleMode: mode === "clearance" ? saleMode : undefined,
      condition: mode === "clearance" ? condition : undefined,
      minOrderQty: mode === "wholesale" ? Number(minOrderQty) : undefined,
      purchaseStep: mode === "wholesale" ? Number(stepQty) : undefined,
      skuCount: mode === "wholesale" ? 1 : undefined,
    };
    onSave(product);
  };
  const isEditorDirty = Boolean(
    title.trim() || assetRef.trim() || defects.trim() || imageFile,
  );
  return (
    <ModalDialog
      open
      width="lg"
      title={mode === "clearance" ? "发布清仓商品" : "发布批发商品"}
      dirty={isEditorDirty && !saved}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={step === 1 ? onClose : () => setStep(step - 1)}
          >
            {step === 1 ? "取消" : "上一步"}
          </button>
          <div className="footer-right">
            {step < 3 ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setStep(step + 1)}
              >
                下一步 <Icon name="arrow" size={15} />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void submit()}
                disabled={!!fieldError || busy}
              >
                {api.isLive()
                  ? busy
                    ? "提交中…"
                    : "提交审核"
                  : saved
                    ? "已提交"
                    : "提交审核"}
              </button>
            )}
          </div>
        </>
      }
    >
      <div>
        <div className="stepper">
          <div className={step >= 1 ? "step active" : "step"}>
            <i>1</i>
            <span>基本信息</span>
          </div>
          <div className="step-line" />
          <div className={step >= 2 ? "step active" : "step"}>
            <i>2</i>
            <span>{mode === "clearance" ? "资产与交付" : "规格与价格"}</span>
          </div>
          <div className="step-line" />
          <div className={step >= 3 ? "step active" : "step"}>
            <i>3</i>
            <span>预览提交</span>
          </div>
        </div>
        <div className="editor-body">
          {step === 1 && (
            <div className="editor-section">
              <div className="section-tip">
                <Icon name="question" size={17} />
                <span>
                  买家会先看到商品名称、类目和主图，尽量用简单的话说清楚卖什么。
                </span>
              </div>
              <div className="form-grid">
                <label className="form-field full">
                  <span>
                    商品名称 <em>*</em>
                  </span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={
                      mode === "clearance"
                        ? "例如：商用四门冷柜 2024 年库存尾货"
                        : "例如：家用收纳箱 透明款 60L"
                    }
                  />
                  <small>建议包含品牌、规格和商品状态，最多 60 个字</small>
                </label>
                <label className="form-field">
                  <span>
                    商品类目 <em>*</em>
                  </span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option>商用设备</option>
                    <option>商用家具</option>
                    <option>家居百货</option>
                    <option>餐饮耗材</option>
                    <option>展示陈列</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>
                    主图 <em>*</em>
                  </span>
                  <label className="upload-box">
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      onChange={(event) =>
                        setImageFile(event.target.files?.[0] ?? null)
                      }
                      hidden
                    />
                    <Icon name="plus" size={22} />
                    <span>{imageFile ? imageFile.name : "上传图片"}</span>
                    <small>PNG/JPG，最大 2MiB</small>
                  </label>
                </label>
              </div>
              <div className="form-section-title">商品图片</div>
              <div className="upload-grid">
                <div className="upload-box upload-main">
                  <Icon name="plus" size={22} />
                  <span>添加主图</span>
                  <small>第一张作为封面</small>
                </div>
                <div className="upload-box">
                  <Icon name="plus" size={20} />
                  <span>添加图片</span>
                </div>
                <div className="upload-box">
                  <Icon name="plus" size={20} />
                  <span>添加图片</span>
                </div>
              </div>
            </div>
          )}
          {step === 2 && mode === "clearance" && (
            <div className="editor-section">
              <div className="mode-selector">
                <button
                  className={saleMode === "PIECE" ? "selected" : ""}
                  onClick={() => setSaleMode("PIECE")}
                >
                  <span className="mode-icon">
                    <Icon name="box" size={19} />
                  </span>
                  <span>
                    <b>按件出售</b>
                    <small>每件单独定价，买家可以选择数量</small>
                  </span>
                  <i>{saleMode === "PIECE" ? "✓" : ""}</i>
                </button>
                <button
                  className={saleMode === "TAKE_ALL" ? "selected" : ""}
                  onClick={() => setSaleMode("TAKE_ALL")}
                >
                  <span className="mode-icon mode-purple">
                    <Icon name="shop" size={19} />
                  </span>
                  <span>
                    <b>整批全包</b>
                    <small>整批资产一起出售，只能一次买下</small>
                  </span>
                  <i>{saleMode === "TAKE_ALL" ? "✓" : ""}</i>
                </button>
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>
                    {saleMode === "PIECE" ? "单件价格" : "整批价格"} <em>*</em>
                  </span>
                  <div className="input-prefix">
                    <i>¥</i>
                    <input
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      placeholder="0.00"
                      inputMode="decimal"
                    />
                  </div>
                </label>
                <label className="form-field">
                  <span>
                    {saleMode === "PIECE" ? "可售数量" : "批次数量"} <em>*</em>
                  </span>
                  <input
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    type="number"
                    min="1"
                  />
                  <small>
                    {saleMode === "TAKE_ALL"
                      ? "整批商品固定为 1 批"
                      : "只能填写整数"}
                  </small>
                </label>
                <label className="form-field">
                  <span>商品状态</span>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value)}
                  >
                    <option>全新库存</option>
                    <option>尾货积压</option>
                    <option>闲置资产</option>
                    <option>二手设备</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>交付方式</span>
                  <div className="check-group">
                    <label>
                      <input type="checkbox" defaultChecked />
                      物流配送
                    </label>
                    <label>
                      <input type="checkbox" defaultChecked />
                      到店自提
                    </label>
                  </div>
                </label>
              </div>
              <label className="form-field full">
                <span>
                  资产编号 <em>*</em>
                </span>
                <input
                  value={assetRef}
                  onChange={(event) => setAssetRef(event.target.value)}
                  placeholder="例如：EQ-2026-0001"
                />
              </label>
              <label className="form-field full">
                <span>
                  成色与瑕疵说明 <em>*</em>
                </span>
                <textarea
                  value={defects}
                  onChange={(event) => setDefects(event.target.value)}
                  placeholder="请写清楚使用情况、外观瑕疵、是否能正常使用以及买家需要注意的事项。"
                  rows={4}
                />
              </label>
              <div className="section-tip tip-orange">
                <Icon name="shield" size={17} />
                <span>
                  请如实填写商品状态。发布后会进入平台审核，审核通过后才会展示给买家。
                </span>
              </div>
            </div>
          )}
          {step === 2 && mode === "wholesale" && (
            <div className="editor-section">
              <div className="form-grid">
                <label className="form-field">
                  <span>
                    基础价格 <em>*</em>
                  </span>
                  <div className="input-prefix">
                    <i>¥</i>
                    <input
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                </label>
                <label className="form-field">
                  <span>
                    可售库存 <em>*</em>
                  </span>
                  <input
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    type="number"
                    min="1"
                  />
                </label>
                <label className="form-field">
                  <span>
                    起批量 <em>*</em>
                  </span>
                  <div className="input-suffix">
                    <input
                      value={minOrderQty}
                      onChange={(e) => setMinOrderQty(e.target.value)}
                      type="number"
                    />
                    <i>件起</i>
                  </div>
                </label>
                <label className="form-field">
                  <span>
                    购买倍数 <em>*</em>
                  </span>
                  <div className="input-suffix">
                    <input
                      value={stepQty}
                      onChange={(e) => setStepQty(e.target.value)}
                      type="number"
                    />
                    <i>件/份</i>
                  </div>
                </label>
              </div>
              <div className="form-section-title row-title">
                <span>规格与 SKU</span>
                <button className="text-button">
                  <Icon name="plus" size={15} />
                  添加规格
                </button>
              </div>
              <div className="sku-editor">
                <div className="sku-head">
                  <span>颜色</span>
                  <span>规格</span>
                  <span>SKU 编码</span>
                  <span>价格</span>
                  <span>库存</span>
                  <span>操作</span>
                </div>
                {["透明款 / 60L", "白色款 / 60L", "透明款 / 100L"].map(
                  (sku, index) => (
                    <div className="sku-row" key={sku}>
                      <input value={sku.split(" / ")[0]} readOnly />
                      <input value={sku.split(" / ")[1]} readOnly />
                      <input defaultValue={`SH-${index + 1}001`} />
                      <input
                        defaultValue={
                          index === 0
                            ? price
                            : (Number(price || 0) + index).toFixed(2)
                        }
                      />
                      <input defaultValue={index === 0 ? stock : "600"} />
                      <button className="icon-button small">
                        <Icon name="more" size={16} />
                      </button>
                    </div>
                  ),
                )}
              </div>
              <div className="tier-table">
                <div className="form-section-title">
                  <span>阶梯价格</span>
                  <small>每个 SKU 可以单独设置</small>
                </div>
                <div className="tier-row tier-head">
                  <span>购买数量</span>
                  <span>单价</span>
                  <span>节省</span>
                </div>
                {[
                  [20, price || "9.80", ""],
                  [100, "8.90", "9%"],
                  [500, "7.80", "20%"],
                ].map(([qty, amount, save]) => (
                  <div className="tier-row" key={qty}>
                    <span>≥ {qty} 件</span>
                    <input defaultValue={amount as string} />
                    <span className="save-tag">{save || "基础价"}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {step === 3 && (
            <div className="editor-section preview-section">
              <div className="preview-title">
                <span>买家看到的样子</span>
                <span className="preview-chip">{modeLabel[mode]}</span>
              </div>
              <div className="buyer-preview">
                <ProductThumb
                  product={{
                    id: "preview",
                    title: title || "商品名称",
                    mode,
                    status: "PENDING_REVIEW",
                    merchantId: "m-001",
                    merchantName: "华东商用设备仓",
                    category,
                    price: Number(price) || 0,
                    stock: Number(stock) || 0,
                    sold: 0,
                    updatedAt: "刚刚",
                    cover: mode === "clearance" ? "新" : "批",
                    accent: mode === "clearance" ? "steel" : "mint",
                  }}
                  large
                />
                <div>
                  <h3>{title || "商品名称"}</h3>
                  <div className="preview-price">
                    {money(Number(price) || 0)}{" "}
                    <small>
                      {mode === "clearance" && saleMode === "TAKE_ALL"
                        ? "整批价"
                        : "起"}
                    </small>
                  </div>
                  <p>
                    {mode === "clearance"
                      ? `${condition} · ${saleMode === "TAKE_ALL" ? "整批全包" : "按件出售"}`
                      : `起批 ${minOrderQty} 件 · 每次加购 ${stepQty} 件`}
                  </p>
                  <div className="preview-skeleton">
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              </div>
              <div className="preview-checks">
                <div>
                  <Icon name="check" size={16} />
                  <span>商品信息已填写</span>
                </div>
                <div>
                  <Icon name="check" size={16} />
                  <span>
                    {mode === "clearance"
                      ? "成色和交付已说明"
                      : "起批和阶梯价已设置"}
                  </span>
                </div>
                <div>
                  <Icon name="check" size={16} />
                  <span>提交后进入平台审核</span>
                </div>
              </div>
              {fieldError && (
                <div className="form-error">
                  <Icon name="question" size={16} />
                  {fieldError}
                </div>
              )}
              {liveError && (
                <div className="form-error">
                  <Icon name="question" size={16} />
                  {liveError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
