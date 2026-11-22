import { useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { EmptyState, Icon } from "../../components/ui";
import { api } from "../../services/api";
import type {
  PriceTier,
  Product,
  ProductStatus,
  ToastMessage,
} from "../../types";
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
  permissions,
  loading = false,
  onProductsChange,
  onStatus,
  onNotify,
}: {
  products: Product[];
  permissions?: string[];
  loading?: boolean;
  onProductsChange: (products: Product[]) => void;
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
  const [page, setPage] = useState(1);
  const pageSize = 8;
  const canEdit =
    !permissions ||
    permissions.includes("merchant.wholesale.edit");

  const wholesale = useMemo(
    () => products.filter((product) => product.mode === "wholesale"),
    [products],
  );
  const counts = {
    all: wholesale.length,
    published: wholesale.filter((item) => item.status === "PUBLISHED").length,
    suspended: wholesale.filter((item) => item.status === "SUSPENDED")
      .length,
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
      }`.includes(query)
    )
      return false;
    if (
      statusFilter !== "全部状态" &&
      ((statusFilter === "在售" && product.status !== "PUBLISHED") ||
        (statusFilter === "已下架" && product.status !== "SUSPENDED") ||
        (statusFilter === "待报价" &&
          product.quoteStatus !== "PENDING") ||
        (statusFilter === "报价异常" &&
          product.quoteStatus !== "ABNORMAL"))
    )
      return false;
    if (
      stockFilter === "自有库存" &&
      product.stockSource === "DROPSHIP"
    )
      return false;
    if (
      stockFilter === "厂家代发" &&
      product.stockSource !== "DROPSHIP"
    )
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
      products.map((product) => (product.id === updated.id ? updated : product)),
    );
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

  return (
    <div
      className={`supplier-list-page offers-page ${
        editor ? "has-supplier-drawer" : ""
      }`}
    >
      <SupplierPageHeading
        title="报价"
        description="维护商品报价、起订量与阶梯价，价规变更后重新进入平台审核。"
        action={
          <button
            className="supplier-primary-button"
            disabled={!canEdit}
            onClick={() => {
              const first = pageRows[0] ?? wholesale[0];
              if (!first) {
                onNotify("当前没有可编辑的批发商品", "warning");
                return;
              }
              setEditor(first);
            }}
          >
            <Icon name="plus" size={16} />
            维护报价
          </button>
        }
      />
      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          { label: "全部商品", value: counts.all },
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
            label: "待报价",
            value: counts.pending,
            dot: "orange",
            onClick: () => setTab("pending"),
          },
          {
            label: "报价异常",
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
          <option>全部商品分类</option>
          {categories.map((item) => (
            <option key={item}>{item}</option>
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
          disabled
          title="请勾选商品后使用表格底部的批量编辑报价或批量下架按钮"
        >
          批量操作 <Icon name="down" size={13} />
        </button>
        <button
          className="supplier-primary-button"
          disabled={!canEdit}
          onClick={() => {
            if (!wholesale[0]) {
              onNotify("暂无可维护报价的商品", "warning");
              return;
            }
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
            { value: "pending", label: "待报价", count: counts.pending },
            { value: "abnormal", label: "报价异常", count: counts.abnormal },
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
              <span>库存来源</span>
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
                  onClick={() => setEditor(product)}
                >
                  <MerchantProductVisual product={product} />
                  <span>
                    <b>{product.title}</b>
                    <small>{product.category}</small>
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
                <span>
                  <i
                    className={`supplier-source-tag ${
                      product.stockSource === "DROPSHIP" ? "is-blue" : ""
                    }`}
                  >
                    {product.stockSource === "DROPSHIP"
                      ? "厂家代发"
                      : "自有库存"}
                  </i>
                </span>
                <span>
                  <i className={`supplier-status-pill tone-${productTone(product)}`}>
                    {product.status === "PUBLISHED"
                      ? "在售"
                      : product.status === "SUSPENDED"
                        ? "已下架"
                        : product.status === "PENDING_REVIEW"
                          ? "待审核"
                          : "需修改"}
                  </i>
                  {product.reason && <small>{product.reason}</small>}
                </span>
                <span className="offer-actions">
                  <button onClick={() => setEditor(product)}>编辑报价</button>
                  {product.status === "PUBLISHED" ? (
                    <button
                      className="is-danger"
                      disabled={!canEdit}
                      onClick={() => void onStatus(product, "SUSPENDED")}
                    >
                      下架
                    </button>
                  ) : (
                    <button onClick={() => setEditor(product)}>报价详情</button>
                  )}
                </span>
              </div>
            ))}
            {pageRows.length === 0 && (
              <EmptyState
                title="没有匹配的报价商品"
                desc="修改关键词或筛选条件后再试"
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
              title="商家端不能替代平台审核上架"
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
            <button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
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
      {editor && (
        <QuoteEditor
          product={editor}
          canEdit={canEdit}
          onClose={() => setEditor(null)}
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

function QuoteEditor({
  product,
  canEdit,
  onClose,
  onSaved,
  onNotify,
}: {
  product: Product;
  canEdit: boolean;
  onClose: () => void;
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
    mode === "SINGLE" ? [{ threshold: 1, unitPrice: tiers[0]?.unitPrice ?? product.price }] : tiers;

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
    setTiers((previous) => previous.filter((_, tierIndex) => tierIndex !== index));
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
      setError(cause instanceof Error ? cause.message : "报价保存失败，请重试");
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
            <span>库存来源</span>
            <input
              value={
                product.stockSource === "DROPSHIP" ? "厂家代发" : "自有库存"
              }
              readOnly
            />
            <small>库存来源当前只读，需到商品资料中变更</small>
          </label>
          <label className="supplier-form-field">
            <span>商品状态</span>
            <input
              value={product.status === "PUBLISHED" ? "在售" : "待审核 / 已下架"}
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
