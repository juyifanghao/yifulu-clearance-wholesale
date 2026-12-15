import { SearchOutlined } from "@ant-design/icons";
import { Button, Input, Select, Tabs, Tag, type TableProps } from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { ProductThumb } from "../../../components/ProductThumb";
import type { Product } from "../../../types";
import { formatCategory, modeLabel, money } from "../../../utils/format";
import {
  buildInventoryTabItems,
  formatInventorySaleRule,
  getInventoryAdjustDisableReason,
  isClearanceProductExpired,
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
  readOnlyReason?: string;
  wholesaleEnabled?: boolean;
  clearanceEnabled?: boolean;
  loading?: boolean;
  hasMoreProducts: boolean;
  loadingMoreProducts: boolean;
  onModeTabChange: (tab: InventoryModeTab) => void;
  onQueryChange: (query: string) => void;
  onStockFilterChange: (filter: string) => void;
  onLoadMoreProducts?: () => void;
  onOpenAdjustModal: (product: Product) => void;
}

/** 库存页筛选栏与商品库存表格子组件（ConsoleTableCard + Ant Design v6） */
export function InventoryTableSection({
  visible,
  kpi,
  modeTab,
  query,
  stockFilter,
  warningLine,
  canAdjust,
  readOnlyReason,
  wholesaleEnabled = true,
  clearanceEnabled = true,
  loading = false,
  hasMoreProducts,
  loadingMoreProducts,
  onModeTabChange,
  onQueryChange,
  onStockFilterChange,
  onLoadMoreProducts,
  onOpenAdjustModal,
}: InventoryTableSectionProps) {
  const tabItems = buildInventoryTabItems(kpi, {
    wholesaleEnabled,
    clearanceEnabled,
  });
  const dualSceneEnabled = wholesaleEnabled && clearanceEnabled;

  const columns: TableProps<Product>["columns"] = [
    {
      title: "商品信息",
      key: "product",
      render: (_, product) => (
        <div className="flex items-center gap-2.5">
          <ProductThumb product={product} />
          <div className="min-w-0">
            <div className="max-w-60 truncate text-console font-semibold text-ink-primary">
              {product.title}
            </div>
            <div className="mt-0.5 text-caption text-ink-muted">
              {modeLabel[product.mode]} · {formatCategory(product.category)}
              {product.skuCode ? ` · ${product.skuCode}` : ""}
            </div>
          </div>
        </div>
      ),
    },
    {
      title: "参考价格",
      key: "price",
      align: "right",
      render: (_, product) => {
        const { priceNote } = formatInventorySaleRule(product);
        return (
          <div>
            <strong className="font-semibold text-ink-primary">
              {money(product.price)}
            </strong>
            <div className="text-caption text-ink-muted">{priceNote}</div>
          </div>
        );
      },
    },
    {
      title: "销售规则 / 仓源",
      key: "rule",
      render: (_, product) => {
        const { ruleText, warehouseText } = formatInventorySaleRule(product);
        return (
          <div>
            <div className="text-console font-medium text-ink-primary">
              {ruleText}
            </div>
            <div className="text-caption text-ink-muted">{warehouseText}</div>
          </div>
        );
      },
    },
    {
      title: "可售库存",
      key: "stock",
      render: (_, product) => {
        if (product.stockRestricted) {
          return (
            <div>
              <strong className="text-ink-muted">—</strong>
              <div className="text-caption text-ink-muted">无库存权限</div>
            </div>
          );
        }
        const isLowStock = isProductLowStock(product, warningLine);
        const reservedCount = product.reserved ?? 0;
        const onHandCount = product.onHand ?? product.stock + reservedCount;
        return (
          <div>
            <div className="flex items-center gap-1.5">
              <strong
                className={
                  isLowStock
                    ? "font-bold text-status-warning"
                    : "font-semibold text-ink-primary"
                }
              >
                {product.stock.toLocaleString()}
              </strong>
              {isLowStock && (
                <Tag color="warning" className="m-0 text-2xs">
                  低库存
                </Tag>
              )}
            </div>
            {reservedCount > 0 && (
              <div className="text-caption text-status-warning">
                实物在库 {onHandCount.toLocaleString()} · 锁定待发{" "}
                {reservedCount.toLocaleString()}
              </div>
            )}
            <div className="text-caption text-ink-muted">
              已售 {product.sold.toLocaleString()} · 可返仓{" "}
              {product.refundRestockQuota ?? 0}
            </div>
          </div>
        );
      },
    },
    {
      title: "预警线",
      key: "warningLine",
      render: (_, product) => {
        const productWarningLine = resolveProductWarningLine(
          product,
          warningLine,
        );
        if (productWarningLine === null) {
          return (
            <div>
              <strong className="text-ink-muted">—</strong>
              <div className="text-caption text-ink-muted">整批固定</div>
            </div>
          );
        }
        if (product.status !== "PUBLISHED") {
          return (
            <div>
              <strong className="text-ink-muted">—</strong>
              <div className="text-caption text-ink-muted">非在售不预警</div>
            </div>
          );
        }
        if (isClearanceProductExpired(product)) {
          return (
            <div>
              <strong className="text-ink-muted">—</strong>
              <div className="text-caption text-ink-muted">已过期不预警</div>
            </div>
          );
        }
        return (
          <div>
            <strong className="text-ink-primary">{productWarningLine}</strong>
            <div className="text-caption text-ink-muted">
              {productWarningLine > warningLine ? "按起批量" : "基准线"}
            </div>
          </div>
        );
      },
    },
    {
      title: "状态",
      key: "status",
      render: (_, product) => (
        <ConsoleStatusTag
          domain="product"
          code={
            isClearanceProductExpired(product)
              ? "EXPIRED"
              : (product.effectiveState || product.status)
          }
        />
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, product) => {
        const disableReason = getInventoryAdjustDisableReason(
          product,
          canAdjust,
          readOnlyReason,
        );
        return (
          <Button
            type="link"
            size="small"
            disabled={Boolean(disableReason)}
            title={disableReason}
            onClick={() => onOpenAdjustModal(product)}
          >
            调整库存
          </Button>
        );
      },
    },
  ];

  return (
    <ConsoleTableCard<Product>
      header={
        <Tabs
          activeKey={modeTab}
          onChange={(key) => onModeTabChange(key as InventoryModeTab)}
          className="-mb-px"
          items={tabItems.map((item) => ({
            key: item.key,
            label: `${item.label} (${item.count})`,
          }))}
        />
      }
      toolbar={
        <>
          <Input
            allowClear
            prefix={<SearchOutlined className="text-ink-placeholder" />}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="搜索货号、商品名称或类目"
            className="w-64 sm:w-80"
          />
          <Select
            value={stockFilter}
            onChange={onStockFilterChange}
            aria-label="按库存水位筛选"
            className="w-52"
            options={[
              { label: "全部库存水位", value: "全部库存" },
              { label: "低库存预警（≤ 预警线）", value: "库存预警" },
              { label: "库存充足", value: "库存充足" },
            ]}
          />
        </>
      }
      columns={columns}
      dataSource={visible}
      rowKey="id"
      loading={loading}
      hasMore={hasMoreProducts}
      loadingMore={loadingMoreProducts}
      onLoadMore={onLoadMoreProducts}
      loadedSummary={`已加载 ${kpi.loadedTotalCount} 款商品，仍有更多未加载`}
      loadMoreText="加载更多商品"
      emptyTitle="没有匹配的库存商品"
      emptyDescription={
        kpi.isPartial
          ? `当前已加载的 ${kpi.loadedTotalCount} 款商品中暂无匹配项，可点击「加载更多商品」继续排查后续分页`
          : dualSceneEnabled
            ? "调整板块标签、关键词或库存筛选条件试试"
            : "调整关键词或库存筛选条件试试"
      }
    />
  );
}
