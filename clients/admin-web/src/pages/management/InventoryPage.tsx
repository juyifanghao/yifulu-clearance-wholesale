import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import { useState } from "react";
import { api } from "../../services/api";
import type { Product, ToastMessage } from "../../types";
import {
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  formatCategory,
  modeLabel,
  money,
} from "../../components/ui";
import { ProductThumb } from "../../components/ProductThumb";
import {
  buildInventoryKpiSummary,
  getInventoryAdjustDisableReason,
  isProductLowStock,
  isProductStockSufficient,
  resolveProductWarningLine,
} from "../../domain/managementConsole";
import { InventoryAdjustModal } from "./inventory/InventoryAdjustModal";

export function InventoryPage({
  products,
  access = ANONYMOUS_ACCESS,
  hasMoreProducts = false,
  loadingMoreProducts = false,
  onLoadMoreProducts,
  onProductUpdated,
  onNotify,
}: {
  products: Product[];
  merchantId?: string;
  access?: AccessContext;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [modeTab, setModeTab] = useState<"all" | "wholesale" | "clearance">(
    "all",
  );
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");

  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);

  const canAdjust =
    hasPermission(access, "merchant.inventory.adjust");

  const warningLine = api.isLive() ? 5 : 50;
  const scopedProducts = products.filter(
    (item) => modeTab === "all" || item.mode === modeTab,
  );
  const visible = scopedProducts.filter((product) => {
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.id}${formatCategory(product.category)}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) {
      return false;
    }
    if (stockFilter === "库存预警" && !isProductLowStock(product, warningLine)) {
      return false;
    }
    if (stockFilter === "库存充足" && !isProductStockSufficient(product, warningLine)) {
      return false;
    }
    return true;
  });

  const kpi = buildInventoryKpiSummary({
    products,
    modeTab,
    warningLine,
    hasMoreProducts,
  });

  return (
    <div className="list-page">
      <PageTitle title="库存与预警管理" />
      {kpi.partialNotice && (
        <div className="section-tip tip-orange section-tip-bar" role="status">
          <div className="section-tip-body">
            <Icon name="alert" size={16} />
            <span>{kpi.partialNotice}</span>
          </div>
          {onLoadMoreProducts && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreProducts}
              onClick={onLoadMoreProducts}
            >
              {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
            </button>
          )}
        </div>
      )}
      <div className="inventory-cards">
        <div>
          <span>可售库存总量</span>
          <b>
            {kpi.allRestricted ? "—" : kpi.availableStock.toLocaleString()}
          </b>
          {kpi.availableStockNote && <small>{kpi.availableStockNote}</small>}
        </div>
        <div>
          <span>低库存预警</span>
          <b
            className={
              !kpi.allRestricted && kpi.lowStockWarnings > 0
                ? "warn-text"
                : undefined
            }
          >
            {kpi.allRestricted ? "—" : kpi.lowStockWarnings}
          </b>
          <small>{kpi.lowStockNote}</small>
        </div>
        <div>
          <span>{kpi.managedCountTitle}</span>
          <b>{kpi.managedCountDisplay}</b>
          <small>{kpi.managedCountNote}</small>
        </div>
        <div>
          <span>累计已售</span>
          <b>{kpi.allRestricted ? "—" : kpi.totalSold.toLocaleString()}</b>
          {kpi.totalSoldNote && <small>{kpi.totalSoldNote}</small>}
        </div>
      </div>

      <div className="table-card">
        <div className="table-tabs large-tabs">
          {[
            {
              key: "all" as const,
              label: "全部商品",
              count: kpi.allTabCountDisplay,
            },
            {
              key: "wholesale" as const,
              label: "批发商品",
              count: String(kpi.wholesaleCount),
            },
            {
              key: "clearance" as const,
              label: "清仓批次",
              count: String(kpi.clearanceCount),
            },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              className={modeTab === item.key ? "active" : ""}
              onClick={() => setModeTab(item.key)}
            >
              {item.label} <em>{item.count}</em>
            </button>
          ))}
        </div>

        <div className="filter-bar inner-filter">
          <div className="filter-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索货号、商品名称或类目"
            />
            {query && (
              <button
                type="button"
                className="quick-search-clear"
                onClick={() => setQuery("")}
                aria-label="清空搜索"
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          <select
            value={stockFilter}
            onChange={(event) => setStockFilter(event.target.value)}
            aria-label="按库存水位筛选"
          >
            <option value="全部库存">全部库存水位</option>
            <option value="库存预警">低库存预警（≤ 预警线）</option>
            <option value="库存充足">库存充足</option>
          </select>
        </div>

        <div className="data-table inventory-table">
          <div className="data-thead">
            <span>商品信息</span>
            <span>参考价格</span>
            <span>销售规则 / 仓源</span>
            <span>可售库存</span>
            <span>预警线</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {visible.map((product) => {
            const isDropship = product.stockSource === "DROPSHIP";
            const disableReason = getInventoryAdjustDisableReason(product, canAdjust);
            const productWarningLine = resolveProductWarningLine(product, warningLine);
            const isLowStock = isProductLowStock(product, warningLine);
            return (
              <div className="data-tr" key={product.id}>
                <span className="product-info-cell">
                  <ProductThumb product={product} />
                  <span>
                    <b>{product.title}</b>
                    <small>
                      {modeLabel[product.mode]} ·{" "}
                      {formatCategory(product.category)}
                      {product.skuCode ? ` · ${product.skuCode}` : ""}
                    </small>
                  </span>
                </span>
                <span>
                  <strong className="price-text">{money(product.price)}</strong>
                  <small>
                    {product.mode === "wholesale" ? "阶梯起步价" : "清仓价"}
                  </small>
                </span>
                <span>
                  <b>
                    {product.mode === "wholesale"
                      ? `${product.minOrderQty ?? 1}${product.unit ?? "件"}起批 · 步进 ${product.purchaseStep ?? 1}`
                      : product.saleMode === "TAKE_ALL"
                        ? "整批买断"
                        : "按件清仓"}
                  </b>
                  <small>{isDropship ? "合作供应商代发" : "商家自营仓"}</small>
                </span>
                <span>
                  {product.stockRestricted ? (
                    <>
                      <b className="muted-text">—</b>
                      <small>无库存权限</small>
                    </>
                  ) : (
                    <>
                      <b className={isLowStock ? "warning-text" : ""}>
                        {product.stock.toLocaleString()}
                      </b>
                      <small>已售 {product.sold.toLocaleString()} · 可返仓 {product.refundRestockQuota ?? 0}</small>
                      {!!product.frozenLegacyRestockQuota && <small>旧额度待运营核实 {product.frozenLegacyRestockQuota}</small>}
                    </>
                  )}
                </span>
                <span>
                  {productWarningLine === null ? (
                    <>
                      <b className="muted-text">—</b>
                      <small>整批固定</small>
                    </>
                  ) : (
                    <>
                      <b>{productWarningLine}</b>
                      <small>{productWarningLine > warningLine ? "按起批量" : "基准线"}</small>
                    </>
                  )}
                </span>
                <span>
                  <StatusBadge status={product.status} />
                </span>
                <span className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    disabled={Boolean(disableReason)}
                    title={disableReason}
                    onClick={() => setAdjustTarget(product)}
                  >
                    调整库存
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        {visible.length === 0 && (
          <EmptyState
            title="没有匹配的库存商品"
            desc={
              kpi.isPartial
                ? `当前已加载的 ${kpi.loadedTotalCount} 款商品中暂无匹配项，可点击「加载更多商品」继续排查后续分页`
                : "调整板块标签、关键词或库存筛选条件试试"
            }
          />
        )}
        {hasMoreProducts && onLoadMoreProducts && (
          <div className="table-load-more-bar">
            <span className="muted-text">
              已加载 {kpi.loadedTotalCount} 款商品，仍有更多未加载
            </span>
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

      <InventoryAdjustModal
        target={adjustTarget}
        onClose={() => setAdjustTarget(null)}
        onProductUpdated={onProductUpdated}
        onNotify={onNotify}
      />
    </div>
  );
}
