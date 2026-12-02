import { formatMoneyFromCents } from "../domain/money";
import { resolveClearanceLotState } from "../domain/clearanceValidity";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../domain/accessControl";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { productStatusLabel } from "../constants/domainLabels";
import { api } from "../services/api";
import type {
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
import { CategoryDictionaryModal } from "./products/CategoryDictionaryModal";
import { ProductEditor } from "./products/ProductEditor";
import {
  REJECT_PRESETS,
  SUSPEND_PRESETS,
  buildProductStatusTabs,
  formatConditionText,
  formatDeliveryMethods,
  getProductPageTitle,
} from "./products/productHelpers";

export { ProductEditor };

export function ProductPage({
  mode,
  products,
  isPlatform,
  merchantId,
  access = ANONYMOUS_ACCESS,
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
  access?: AccessContext;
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
    hasPermission(access, "platform.catalog.manage");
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
    (p) => isPlatform && p.status === "PENDING_REVIEW" && !p.conditionReviewRequired && canReviewProduct(p),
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

  const title = getProductPageTitle(isPlatform, mode);
  const openEditor = () =>
    setEditor({
      open: true,
      mode: mode === "wholesale" ? "wholesale" : "clearance",
    });

  const statusTabs = buildProductStatusTabs(modeProducts);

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
                  <StatusBadge
                    status={
                      product.mode === "clearance" &&
                      resolveClearanceLotState({
                        listingState: product.status,
                        effectiveState: product.effectiveState,
                        expired: product.expired,
                        expiresAtIso: product.expiresAtIso,
                      }).effectiveState === "EXPIRED"
                        ? "已过期"
                        : product.status
                    }
                  />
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
                    查看详情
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
                        onClick={() => product.conditionReviewRequired ? setDetailId(product.id) : onStatus(product, "PUBLISHED")}
                      >
                        {product.conditionReviewRequired ? "核实找回件成色" : "通过"}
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
                            ? "无商品管理权限"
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
                      {detailProduct.conditionReviewRequired ? "确认已核实找回件成色并上架" : "审核通过并上架"}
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
                      : formatMoneyFromCents(detailProduct.deliveryFeeCents)}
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
                  <dt>审核与处理记录</dt>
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
                    <div className="tier-row tier-head tier-row-2">
                      <span>起订量</span>
                      <span>阶梯单价</span>
                    </div>
                    {detailProduct.tiers.map((tier, idx) => (
                      <div className="tier-row tier-row-2" key={`${tier.threshold}-${idx}`}>
                        <b>
                          ≥ {tier.threshold} {detailProduct.unit ?? "件"}
                        </b>
                        <strong className="price-text">
                          {money(tier.unitPrice)}
                        </strong>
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
