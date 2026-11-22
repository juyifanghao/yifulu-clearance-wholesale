import { useEffect, useState, type FormEvent } from "react";
import { productStatusLabel } from "../mock";
import { api } from "../services/api";
import type {
  CategoryOption,
  PlatformSection,
  Product,
  ProductMode,
  ProductStatus,
  ToastMessage,
} from "../types";
import { ProductThumb } from "../components/ProductThumb";
import {
  EmptyState,
  Avatar,
  Icon,
  PageTitle,
  SellerTypeBadge,
  StatusBadge,
  modeLabel,
  money,
} from "../components/ui";

const DEMO_CATEGORY_PRESETS: Array<{
  code: string;
  name: string;
  scenes: string[];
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
  onSave: (product: Product) => void;
  onStatus: (product: Product, status: ProductStatus) => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  onNavigate: (section: PlatformSection) => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("全部状态");
  const [categoryFilter, setCategoryFilter] = useState("全部类目");
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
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
  const canManageCatalog =
    !permissions || permissions.includes("platform.catalog.manage");
  const categories = Array.from(
    new Set(products.map((product) => product.category).filter(Boolean)),
  );
  const filtered = products.filter(
    (product) =>
      (mode === "all" || product.mode === mode) &&
      (!query ||
        `${product.title}${product.merchantName}${product.category}`.includes(
          query,
        )) &&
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
  const submitRejectListing = async (event: FormEvent) => {
    event.preventDefault();
    if (!rejectTarget) return;
    if (!rejectReason.trim()) {
      setRejectError("请填写明确的商品驳回原因");
      return;
    }
    setRejectBusy(true);
    setRejectError("");
    try {
      const updated = await api.rejectListing(rejectTarget, rejectReason);
      onProductUpdated?.(updated);
      onNotify?.("商品已驳回，审核意见已记录并同步商家", "info");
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
      setSuspendError("请填写强制下架原因");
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
      onNotify?.("商品已下架", "info");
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
  const desc = isPlatform
    ? "审核商品信息，确保买家看到的内容真实清楚。"
    : mode === "clearance"
      ? "管理尾货、闲置资产和二手商业设备。"
      : "管理 SKU、起批量和阶梯价格。";
  const openEditor = () =>
    setEditor({
      open: true,
      mode: mode === "wholesale" ? "wholesale" : "clearance",
    });
  return (
    <div className="list-page">
      <PageTitle
        eyebrow={
          isPlatform
            ? "PRODUCT REVIEW"
            : mode === "clearance"
              ? "CLEARANCE"
              : "WHOLESALE"
        }
        title={title}
        desc={desc}
        action={
          !isPlatform && (
            <button
              className="btn btn-primary"
              disabled={api.isLive()}
              title={
                api.isLive()
                  ? "商家商品发布表单将在后续步骤（D2）提供"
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
            title={
              canManageCatalog
                ? undefined
                : "需 platform.catalog.manage 权限方可维护类目字典"
            }
            onClick={() => setCategoryModalOpen(true)}
          >
            <Icon name="clipboard" size={16} />
            类目字典管理
          </button>
        )}
        {isPlatform && mode !== "all" && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate("products")}
          >
            <Icon name="filter" size={16} />
            全部类目与商品
          </button>
        )}
      </PageTitle>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索商品名称、商家或类目"
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option>全部状态</option>
          <option>已上架</option>
          <option>待审核</option>
          <option>需修改</option>
          <option>已下架</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option>全部类目</option>
          {categories.map((cat) => (
            <option key={cat}>{cat}</option>
          ))}
        </select>
        <button
          className="btn btn-light"
          disabled
          title="高级筛选将在后续步骤提供"
        >
          <Icon name="filter" size={16} />
          更多筛选
        </button>
        <span className="filter-spacer" />
        <button
          className="icon-text-button"
          disabled
          title="商品明细导出将在后续步骤提供"
        >
          <Icon name="download" size={15} />
          导出
        </button>
      </div>
      <div className="table-card">
        <div className="table-toolbar">
          <div className="table-tabs">
            <button
              className={status === "全部状态" ? "active" : ""}
              onClick={() => setStatus("全部状态")}
            >
              全部 <em>{filtered.length}</em>
            </button>
            <button
              className={status === "待审核" ? "active" : ""}
              onClick={() => setStatus("待审核")}
            >
              待审核{" "}
              <em>
                {
                  products.filter(
                    (p) =>
                      p.status === "PENDING_REVIEW" &&
                      (mode === "all" || p.mode === mode),
                  ).length
                }
              </em>
            </button>
            <button
              className={status === "已上架" ? "active" : ""}
              onClick={() => setStatus("已上架")}
            >
              已上架{" "}
              <em>
                {
                  products.filter(
                    (p) =>
                      p.status === "PUBLISHED" &&
                      (mode === "all" || p.mode === mode),
                  ).length
                }
              </em>
            </button>
          </div>
          <div className="table-actions">
            <span>共 {filtered.length} 条</span>
            <button
              className="icon-button"
              disabled
              title="批量表格操作将在后续步骤提供"
            >
              <Icon name="more" size={18} />
            </button>
          </div>
        </div>
        <div className="data-table product-table">
          <div className="data-thead">
            <span className="check-cell">
              <input type="checkbox" aria-label="全选" />
            </span>
            <span>商品信息</span>
            <span>{isPlatform ? "商家" : "销售方式"}</span>
            <span>{mode === "wholesale" ? "起批 / SKU" : "价格"}</span>
            <span>库存 / 销量</span>
            <span>状态</span>
            <span>更新时间</span>
            <span>操作</span>
          </div>
          {filtered.map((product) => {
            const reviewAllowed = canReviewProduct(product);
            const selfOwned = memberMerchantIds.includes(product.merchantId);
            return (
              <div className="data-tr" key={product.id}>
                <span className="check-cell">
                  <input type="checkbox" aria-label={`选择${product.title}`} />
                </span>
                <span className="product-info-cell">
                  <ProductThumb product={product} />
                  <span>
                    <b>{product.title}</b>
                    <small>
                      {product.category} · {product.id}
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
                      "整批全包"
                    ) : (
                      "按件出售"
                    )
                  ) : (
                    "同商家混批"
                  )}
                </span>
                <span>
                  {product.mode === "wholesale" ? (
                    <>
                      <b>≥ {product.minOrderQty}</b>
                      <small>{product.skuCount} 个 SKU</small>
                    </>
                  ) : (
                    <>
                      <strong className="price-text">
                        {money(product.price)}
                      </strong>
                      <small>
                        {product.saleMode === "TAKE_ALL" ? "整批价" : "单件价"}
                      </small>
                    </>
                  )}
                </span>
                <span>
                  <b>{product.stock.toLocaleString()}</b>
                  <small>已售 {product.sold.toLocaleString()}</small>
                </span>
                <span>
                  <StatusBadge status={product.status} />
                  {product.reason && (
                    <small className="warning-text">{product.reason}</small>
                  )}
                </span>
                <span className="muted-text">{product.updatedAt}</span>
                <span className="row-actions">
                  <button
                    className="link-button"
                    onClick={() => setDetailProduct(product)}
                  >
                    查看
                  </button>
                  {isPlatform && product.status === "PENDING_REVIEW" && (
                    <>
                      <button
                        className="link-button link-green"
                        disabled={!reviewAllowed}
                        title={
                          selfOwned
                            ? "职责分离限制：不能审核所属商家的商品"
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
                            ? "职责分离限制：不能驳回所属商家的商品"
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
                          ? "职责分离限制：不能以平台身份强制下架所属商家商品"
                          : !canManageCatalog
                            ? "需 platform.catalog.manage 权限"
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
          <EmptyState title="没有找到商品" desc="试试修改关键词或筛选条件" />
        )}
      </div>
      {detailProduct && (
        <div className="modal-backdrop" onClick={() => setDetailProduct(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">LISTING DETAIL</span>
                <h2>{detailProduct.title}</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setDetailProduct(null)}
                aria-label="关闭商品详情"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
              <dl className="detail-kv-grid">
                <div>
                  <dt>商品 / 目标 ID</dt>
                  <dd>{detailProduct.id}</dd>
                </div>
                <div>
                  <dt>Listing ID</dt>
                  <dd>{detailProduct.listingId || detailProduct.id}</dd>
                </div>
                <div>
                  <dt>所属商家</dt>
                  <dd className="inline-badge-dd">
                    <span>{detailProduct.merchantName}</span>
                    <SellerTypeBadge sellerType={detailProduct.sellerType} />
                  </dd>
                </div>
                <div>
                  <dt>交易板块</dt>
                  <dd>{modeLabel[detailProduct.mode]}</dd>
                </div>
                <div>
                  <dt>商品类目</dt>
                  <dd>{detailProduct.category}</dd>
                </div>
                <div>
                  <dt>当前状态</dt>
                  <dd>
                    <StatusBadge status={detailProduct.status} />
                  </dd>
                </div>
                <div>
                  <dt>参考价格</dt>
                  <dd>{money(detailProduct.price)}</dd>
                </div>
                <div>
                  <dt>可售库存 / 已售</dt>
                  <dd>
                    {detailProduct.stock.toLocaleString()} /{" "}
                    {detailProduct.sold.toLocaleString()}
                  </dd>
                </div>
                {detailProduct.mode === "clearance" ? (
                  <>
                    <div>
                      <dt>销售方式</dt>
                      <dd>
                        {detailProduct.saleMode === "TAKE_ALL"
                          ? "整批全包"
                          : "按件出售"}
                      </dd>
                    </div>
                    <div>
                      <dt>成色披露</dt>
                      <dd>{detailProduct.condition || "—"}</dd>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <dt>最小起订 / 购买倍数</dt>
                      <dd>
                        ≥ {detailProduct.minOrderQty ?? 1} / 每次{" "}
                        {detailProduct.purchaseStep ?? 1}
                      </dd>
                    </div>
                    <div>
                      <dt>SKU / 规格</dt>
                      <dd>
                        {detailProduct.skuCode || "—"}{" "}
                        {detailProduct.specs ? `· ${detailProduct.specs}` : ""}
                      </dd>
                    </div>
                  </>
                )}
                {detailProduct.reason && (
                  <div className="full">
                    <dt>审核备注</dt>
                    <dd>{detailProduct.reason}</dd>
                  </div>
                )}
              </dl>
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailProduct(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
      {rejectTarget && (
        <div
          className="modal-backdrop"
          onClick={() => setRejectTarget(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">REJECT LISTING</span>
                <h2>驳回商品审核 · {rejectTarget.title}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setRejectTarget(null)}
                aria-label="关闭商品驳回弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitRejectListing}
            >
              <dl className="detail-kv-grid">
                <div>
                  <dt>Listing ID</dt>
                  <dd>{rejectTarget.listingId || rejectTarget.id}</dd>
                </div>
                <div>
                  <dt>内容版本（乐观锁校验）</dt>
                  <dd>v{rejectTarget.contentVersion ?? 0}</dd>
                </div>
                <div>
                  <dt>所属商家</dt>
                  <dd className="inline-badge-dd">
                    <span>{rejectTarget.merchantName}</span>
                    <SellerTypeBadge sellerType={rejectTarget.sellerType} />
                  </dd>
                </div>
                <div>
                  <dt>板块 / 类目</dt>
                  <dd>
                    {modeLabel[rejectTarget.mode]} · {rejectTarget.category}
                  </dd>
                </div>
              </dl>
              <label className="form-field mt-16">
                <span>
                  驳回原因与修改指引 <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="请说明需补充或更正的披露信息、图片或阶梯定价说明（最多 500 字）"
                />
              </label>
              {rejectError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{rejectError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRejectTarget(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={rejectBusy}
                >
                  {rejectBusy ? "提交中…" : "确认驳回商品"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {suspendTarget && (
        <div
          className="modal-backdrop"
          onClick={() => setSuspendTarget(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">SUSPEND LISTING</span>
                <h2>平台下架商品 · {suspendTarget.title}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setSuspendTarget(null)}
                aria-label="关闭下架弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitSuspendListing}
            >
              <label className="form-field">
                <span>
                  平台下架原因 <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="请填写治理下架原因（最多 500 字）"
                />
              </label>
              {suspendError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{suspendError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setSuspendTarget(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={suspendBusy}
                >
                  {suspendBusy ? "提交中…" : "确认下架"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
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
  const [scenes, setScenes] = useState<string[]>(["CLEARANCE", "WHOLESALE"]);
  const [sortOrder, setSortOrder] = useState("20");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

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
        cause instanceof Error ? cause.message : "读取类目字典失败",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCategories();
  }, []);

  const toggleScene = (scene: string) => {
    setScenes((prev) =>
      prev.includes(scene)
        ? prev.filter((item) => item !== scene)
        : [...prev, scene],
    );
  };

  const applyPreset = (preset: {
    code: string;
    name: string;
    scenes: string[];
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
      onNotify?.(
        `类目「${normalizedName}（${normalizedCode}）」已保存生效`,
        "success",
      );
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
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="editor-modal category-dict-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <span className="eyebrow">CATEGORY DICTIONARY</span>
            <h2>平台类目字典管理（category.save）</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="关闭类目字典管理"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="editor-body">
          <div className="section-tip">
            <Icon name="clipboard" size={17} />
            <span>
              统一维护全平台商品类目编码、中文名称与适用交易板块（CLEARANCE / WHOLESALE）。点击下方快捷预置或表格中的「编辑」可快速填入。
            </span>
          </div>

          <div className="preset-bar">
            <span>常用类目快捷填入：</span>
            {DEMO_CATEGORY_PRESETS.map((preset) => (
              <button
                key={preset.code}
                type="button"
                className="preset-chip"
                onClick={() => applyPreset(preset)}
              >
                + {preset.name} ({preset.code})
              </button>
            ))}
          </div>

          <form className="category-save-form" onSubmit={handleSubmit}>
            <div className="form-grid">
              <label className="form-field">
                <span>
                  类目编码（code） <em>*</em>
                </span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="例如：HARDWARE"
                />
              </label>
              <label className="form-field">
                <span>
                  中文名称（name） <em>*</em>
                </span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：五金工具"
                />
              </label>
              <label className="form-field">
                <span>上级类目编码（parentCode，可选）</span>
                <input
                  value={parentCode}
                  onChange={(e) => setParentCode(e.target.value.toUpperCase())}
                  placeholder="顶级类目留空"
                />
              </label>
              <label className="form-field">
                <span>排序权重（sortOrder）</span>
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
                  适用板块（scenes） <em>*</em>
                </span>
                <div className="check-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={scenes.includes("CLEARANCE")}
                      onChange={() => toggleScene("CLEARANCE")}
                    />
                    企业清仓（CLEARANCE）
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={scenes.includes("WHOLESALE")}
                      onChange={() => toggleScene("WHOLESALE")}
                    />
                    批发市场（WHOLESALE）
                  </label>
                </div>
              </div>
              <div className="form-field">
                <span>启用状态（enabled）</span>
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
                {saving ? "保存中…" : "保存类目字典"}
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
                清空表单
              </button>
            </div>
          </form>

          <div className="form-section-title row-title">
            <span>当前已生效 / 已登记类目（{items.length}）</span>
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
              <span>编码</span>
              <span>中文名称</span>
              <span>适用板块</span>
              <span>排序</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {items.map((item) => (
              <div className="tier-row category-dict-row" key={item.code}>
                <b>{item.code}</b>
                <span>
                  {item.name}
                  {item.parentCode ? `（上级：${item.parentCode}）` : ""}
                </span>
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
              <div className="empty-inline compact-empty">
                暂无类目字典记录
              </div>
            )}
          </div>
        </div>
        <div className="modal-footer">
          <span />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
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
  return (
    <div className="modal-backdrop">
      <div className="editor-modal">
        <div className="modal-header">
          <div>
            <span className="eyebrow">
              {mode === "clearance" ? "CLEARANCE LISTING" : "WHOLESALE LISTING"}
            </span>
            <h2>{mode === "clearance" ? "发布清仓商品" : "发布批发商品"}</h2>
          </div>
          <button className="icon-button" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>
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
        <div className="modal-footer">
          <button
            className="btn btn-secondary"
            onClick={step === 1 ? onClose : () => setStep(step - 1)}
          >
            {step === 1 ? "取消" : "上一步"}
          </button>
          <div className="footer-right">
            {step < 3 ? (
              <button
                className="btn btn-primary"
                onClick={() => setStep(step + 1)}
              >
                下一步 <Icon name="arrow" size={15} />
              </button>
            ) : (
              <button
                className="btn btn-primary"
                onClick={submit}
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
        </div>
      </div>
    </div>
  );
}
