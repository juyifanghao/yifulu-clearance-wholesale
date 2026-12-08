import { ProductThumb } from "../../../components/ProductThumb";
import {
  EmptyState,
  Icon,
  StatusBadge,
  formatCategory,
  modeLabel,
  money,
} from "../../../components/ui";
import type { Product } from "../../../types";
import {
  buildInventoryTabItems,
  formatInventorySaleRule,
  getInventoryAdjustDisableReason,
  isProductLowStock,
  resolveProductWarningLine,
  type InventoryKpiSummary,
  type InventoryModeTab,
} from "./inventoryPageModel";

export interface InventoryTableSectionProps {
  visible: Product[];
  kpi: InventoryKpiSummary;
  modeTab: InventoryModeTab;
  query: string;
  stockFilter: string;
  warningLine: number;
  canAdjust: boolean;
  hasMoreProducts: boolean;
  loadingMoreProducts: boolean;
  onModeTabChange: (tab: InventoryModeTab) => void;
  onQueryChange: (query: string) => void;
  onStockFilterChange: (filter: string) => void;
  onLoadMoreProducts?: () => void;
  onOpenAdjustModal: (product: Product) => void;
}

/** 库存页无状态筛选栏与商品库存表格子组件 */
export function InventoryTableSection({
  visible,
  kpi,
  modeTab,
  query,
  stockFilter,
  warningLine,
  canAdjust,
  hasMoreProducts,
  loadingMoreProducts,
  onModeTabChange,
  onQueryChange,
  onStockFilterChange,
  onLoadMoreProducts,
  onOpenAdjustModal,
}: InventoryTableSectionProps) {
  const tabItems = buildInventoryTabItems(kpi);

  return (
    <div className="table-card">
      <div className="table-tabs large-tabs">
        {tabItems.map((item) => (
          <button
            key={item.key}
            type="button"
            className={modeTab === item.key ? "active" : ""}
            onClick={() => onModeTabChange(item.key)}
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
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="搜索货号、商品名称或类目"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => onQueryChange("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={stockFilter}
          onChange={(event) => onStockFilterChange(event.target.value)}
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
          const { ruleText, warehouseText, priceNote } =
            formatInventorySaleRule(product);
          const disableReason = getInventoryAdjustDisableReason(
            product,
            canAdjust,
          );
          const productWarningLine = resolveProductWarningLine(
            product,
            warningLine,
          );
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
                <small>{priceNote}</small>
              </span>
              <span>
                <b>{ruleText}</b>
                <small>{warehouseText}</small>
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
                    <small>
                      已售 {product.sold.toLocaleString()} · 可返仓{" "}
                      {product.refundRestockQuota ?? 0}
                    </small>
                    {!!product.frozenLegacyRestockQuota && (
                      <small>
                        旧额度待运营核实 {product.frozenLegacyRestockQuota}
                      </small>
                    )}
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
                    <small>
                      {productWarningLine > warningLine ? "按起批量" : "基准线"}
                    </small>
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
                  onClick={() => onOpenAdjustModal(product)}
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
  );
}
