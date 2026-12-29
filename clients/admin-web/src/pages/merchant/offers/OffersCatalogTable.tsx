import { useMemo, type Key } from "react";
import {
  Alert,
  Button,
  Input,
  Popconfirm,
  Select,
  Space,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { formatMoneyYuan } from "../../../domain/money";
import type { MerchantWholesaleDetail } from "../../../queries/merchantQueries";
import type { Product } from "../../../types";
import { formatCategory } from "../../../utils/format";
import {
  OFFERS_SEARCH_MAX_LENGTH,
  resolveOfferDisplayReason,
  type QuoteTab,
} from "./offerHelpers";
import {
  ALL_CATEGORIES_FILTER,
  ALL_STOCK_SOURCES_FILTER,
  OFFERS_PAGE_SIZE,
  STOCK_FILTER_DROPSHIP,
  STOCK_FILTER_OWN,
  hasOfferInventoryAccess,
  isDropshipOffer,
  type OffersFilterState,
} from "./offersCatalogModel";

export function formatWholesalePriceRange(product: Product): string {
  if (product.tiers && product.tiers.length > 1) {
    const prices = product.tiers.map((tier) => tier.unitPrice);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max
      ? formatMoneyYuan(min)
      : `${formatMoneyYuan(min)} ~ ${formatMoneyYuan(max)}`;
  }
  return formatMoneyYuan(product.price);
}

export interface OffersStatusCounts {
  all: number;
  published: number;
  suspended: number;
  pending: number;
  abnormal: number;
}

export interface OffersCatalogTableProps {
  wholesale: Product[];
  filtered: Product[];
  filters: OffersFilterState;
  counts: OffersStatusCounts;
  categories: string[];
  categoryLabelMap: ReadonlyMap<string, string>;
  supplierNameMap: ReadonlyMap<string, string>;
  inventoryKnownIds: ReadonlySet<string>;
  selectedRowKeys: Key[];
  batchSuspendTargetsCount: number;
  canCreateEffective: boolean;
  canEdit: boolean;
  canEditEffective: boolean;
  canAdjustStock: boolean;
  canAdjustStockEffective: boolean;
  canReadInventory: boolean;
  canSuspendEffective: boolean;
  isMerchantActive: boolean;
  inactiveShopReason: string;
  suspendPending: boolean;
  resubmitPending: boolean;
  archivePending: boolean;
  batchPending: boolean;
  batchRepriceBusy: boolean;
  hasMore: boolean;
  isCatalogError: boolean;
  catalogErrorMessage: string;
  isLoading: boolean;
  isFetchingNextPage: boolean;
  autoSearchLimitReached: boolean;
  autoSearchMaxPages: number;
  resolveDetail: (product: Product) => MerchantWholesaleDetail | undefined;
  onSelectTab: (tab: QuoteTab) => void;
  onQueryChange: (query: string) => void;
  onCategoryChange: (category: string) => void;
  onStockFilterChange: (stockFilter: string) => void;
  onResetFilters: () => void;
  onSelectionChange: (keys: Key[]) => void;
  onPageChange: (page: number) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onOpenEditor: (product: Product) => void;
  onOpenStock: (product: Product) => void;
  onCloneVariant: (product: Product) => void;
  onSuspendOne: (product: Product) => void;
  onResubmitOne: (product: Product) => void;
  onArchiveOne: (product: Product) => void;
  onOpenBatchReprice: () => void;
  onBatchAction: (action: "suspend" | "resubmit") => void;
}

export function OffersCatalogTable({
  wholesale,
  filtered,
  filters,
  counts,
  categories,
  categoryLabelMap,
  supplierNameMap,
  inventoryKnownIds,
  selectedRowKeys,
  batchSuspendTargetsCount,
  canCreateEffective,
  canEdit,
  canEditEffective,
  canAdjustStock,
  canAdjustStockEffective,
  canReadInventory,
  canSuspendEffective,
  isMerchantActive,
  inactiveShopReason,
  suspendPending,
  resubmitPending,
  archivePending,
  batchPending,
  batchRepriceBusy,
  hasMore,
  isCatalogError,
  catalogErrorMessage,
  isLoading,
  isFetchingNextPage,
  autoSearchLimitReached,
  autoSearchMaxPages,
  resolveDetail,
  onSelectTab,
  onQueryChange,
  onCategoryChange,
  onStockFilterChange,
  onResetFilters,
  onSelectionChange,
  onPageChange,
  onRefresh,
  onLoadMore,
  onOpenEditor,
  onOpenStock,
  onCloneVariant,
  onSuspendOne,
  onResubmitOne,
  onArchiveOne,
  onOpenBatchReprice,
  onBatchAction,
}: OffersCatalogTableProps) {
  const columns = useMemo<NonNullable<TableProps<Product>["columns"]>>(
    () => [
      {
        title: "商品信息与货源",
        key: "product",
        width: 224,
        render: (_, product) => {
          const detail = resolveDetail(product);
          const dropship = isDropshipOffer(product, detail);
          const supplierName = detail?.supplierId
            ? (supplierNameMap.get(detail.supplierId) ?? "合作厂家")
            : "合作厂家";
          const catLabel =
            categoryLabelMap.get(product.category) ??
            formatCategory(product.category);
          return (
            <div className="flex min-w-0 items-center gap-3">
              <MerchantProductVisual product={product} />
              <div className="min-w-0 space-y-1">
                <button
                  type="button"
                  onClick={() => onOpenEditor(product)}
                  className="block max-w-40 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-console font-semibold text-ink-primary hover:text-brand-merchant"
                >
                  {product.title}
                </button>
                <Space size={[4, 4]} wrap>
                  <span className="text-caption text-ink-muted">{catLabel}</span>
                  {dropship ? (
                    <Tag color="orange" variant="filled" className="m-0 text-2xs">
                      代发 · {supplierName}
                    </Tag>
                  ) : (
                    <Tag color="default" variant="filled" className="m-0 text-2xs">
                      自有仓
                    </Tag>
                  )}
                  {detail?.mixedGroupId && (
                    <Tag color="blue" variant="filled" className="m-0 text-2xs">
                      支持混批
                    </Tag>
                  )}
                </Space>
              </div>
            </div>
          );
        },
      },
      {
        title: "货号 / 规格",
        key: "sku",
        width: 128,
        render: (_, product) => {
          const catLabel =
            categoryLabelMap.get(product.category) ??
            formatCategory(product.category);
          return (
            <div className="space-y-0.5">
              <div className="text-console font-medium text-ink-primary">
                {product.skuCode || "标准款"}
              </div>
              <div className="max-w-28 truncate text-caption text-ink-muted">
                {product.specs || catLabel}
              </div>
            </div>
          );
        },
      },
      {
        title: "阶梯批发价",
        key: "price",
        width: 116,
        render: (_, product) => (
          <div className="space-y-0.5">
            <strong className="text-console font-semibold text-ink-primary">
              {formatWholesalePriceRange(product)}
            </strong>
            <div className="text-caption text-ink-muted">
              {(product.tiers?.length ?? 0) > 1
                ? `${product.tiers?.length} 档阶梯价`
                : "基准批发价"}
            </div>
          </div>
        ),
      },
      {
        title: "起批规则",
        key: "moq",
        width: 96,
        render: (_, product) => (
          <div className="space-y-0.5">
            <div className="text-console font-medium text-ink-primary">
              {product.minOrderQty ?? 1} {product.unit ?? "件"}起批
            </div>
            <div className="text-caption text-ink-muted">
              加购步长 {product.purchaseStep ?? 1}
            </div>
          </div>
        ),
      },
      {
        title: "可售库存",
        key: "stock",
        width: 96,
        render: (_, product) => {
          const showStock = hasOfferInventoryAccess(product, {
            canReadInventory,
            inventoryKnownIds,
          });
          if (!showStock) {
            return (
              <div className="space-y-0.5">
                <div className="text-console text-ink-muted">—</div>
                <div className="text-caption text-ink-muted">
                  {canReadInventory ? "库存待同步" : "无库存权限"}
                </div>
              </div>
            );
          }
          return (
            <div className="space-y-0.5">
              <strong className="text-console font-semibold text-ink-primary">
                {product.stock.toLocaleString()} {product.unit ?? "件"}
              </strong>
              <div className="text-caption text-ink-muted">
                已售 {(product.sold ?? 0).toLocaleString()}
              </div>
            </div>
          );
        },
      },
      {
        title: "状态",
        key: "status",
        width: 148,
        render: (_, product) => {
          const displayReason = resolveOfferDisplayReason(product);
          return (
            <div className="space-y-1">
              <ConsoleStatusTag domain="product" code={product.status} />
              {displayReason && (
                <div className="break-words leading-snug text-caption text-ink-muted">
                  {displayReason}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: "操作",
        key: "actions",
        align: "right",
        fixed: "right",
        width: 216,
        render: (_, product) => {
          const isArchived = product.status === "ARCHIVED";
          return (
            <Space size={4} wrap>
              <Button
                size="small"
                title={
                  isArchived
                    ? "商品已归档，仅支持只读查看"
                    : !canEdit
                      ? "当前岗位无商品编辑权限，仅支持只读查看"
                      : !isMerchantActive
                        ? "当前店铺非营业状态，仅支持只读查看"
                        : undefined
                }
                onClick={() => onOpenEditor(product)}
              >
                {canEditEffective && !isArchived ? "编辑报价" : "查看报价"}
              </Button>
              {!isArchived && (
                <Button
                  size="small"
                  disabled={!canAdjustStockEffective}
                  title={
                    !canAdjustStock
                      ? "当前岗位无库存调整权限"
                      : !isMerchantActive
                        ? inactiveShopReason
                        : undefined
                  }
                  onClick={() => onOpenStock(product)}
                >
                  调库存
                </Button>
              )}
              {canCreateEffective && !isArchived && (
                <Button size="small" onClick={() => onCloneVariant(product)}>
                  发同款新规格
                </Button>
              )}
              {product.status === "PUBLISHED" && (
                <Popconfirm
                  title="确认下架该商品？"
                  description="下架后将从商城公开目录移除，后续可重新提审上架。"
                  okText="确认下架"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  disabled={!canSuspendEffective || suspendPending}
                  onConfirm={() => onSuspendOne(product)}
                >
                  <Button
                    size="small"
                    danger
                    disabled={!canSuspendEffective || suspendPending}
                    title={
                      !canSuspendEffective ? "当前岗位无商品下架权限" : undefined
                    }
                  >
                    下架
                  </Button>
                </Popconfirm>
              )}
              {(product.status === "REJECTED" ||
                product.status === "SUSPENDED") && (
                <>
                  <Button
                    size="small"
                    disabled={!canEditEffective || resubmitPending}
                    title={
                      !canEdit
                        ? "当前岗位无商品提审权限"
                        : !isMerchantActive
                          ? inactiveShopReason
                          : undefined
                    }
                    onClick={() => onResubmitOne(product)}
                  >
                    重新提审
                  </Button>
                  {(product.sold ?? 0) === 0 && (
                    <Popconfirm
                      title="确认归档清理该商品？"
                      description="归档后将从在售/草稿列表隐藏，并立即释放原货号（SKU）可供复用。"
                      okText="确认归档"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      disabled={!canEditEffective || archivePending}
                      onConfirm={() => onArchiveOne(product)}
                    >
                      <Button
                        size="small"
                        disabled={!canEditEffective || archivePending}
                      >
                        归档清理
                      </Button>
                    </Popconfirm>
                  )}
                </>
              )}
            </Space>
          );
        },
      },
    ],
    [
      archivePending,
      canAdjustStock,
      canAdjustStockEffective,
      canCreateEffective,
      canEdit,
      canEditEffective,
      canReadInventory,
      canSuspendEffective,
      categoryLabelMap,
      inactiveShopReason,
      inventoryKnownIds,
      isMerchantActive,
      onArchiveOne,
      onCloneVariant,
      onOpenEditor,
      onOpenStock,
      onResubmitOne,
      onSuspendOne,
      resolveDetail,
      resubmitPending,
      supplierNameMap,
      suspendPending,
    ],
  );

  const hasActiveFilter = Boolean(
    filters.query ||
      filters.categoryFilter !== ALL_CATEGORIES_FILTER ||
      filters.stockFilter !== ALL_STOCK_SOURCES_FILTER,
  );
  const countSuffix = hasMore && !isCatalogError ? "+" : "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / OFFERS_PAGE_SIZE));
  const currentPage = Math.min(filters.page, totalPages);

  return (
    <ConsoleTableCard<Product>
      header={
        <Tabs
          activeKey={filters.tab}
          onChange={(key) => onSelectTab(key as QuoteTab)}
          className="-mb-px"
          items={[
            { key: "all", label: `全部 (${counts.all}${countSuffix})` },
            {
              key: "published",
              label: `在售 (${counts.published}${countSuffix})`,
            },
            {
              key: "suspended",
              label: `已下架 (${counts.suspended}${countSuffix})`,
            },
            {
              key: "pending",
              label: `待审核 (${counts.pending}${countSuffix})`,
            },
            {
              key: "abnormal",
              label: `需修改 (${counts.abnormal}${countSuffix})`,
            },
          ]}
        />
      }
      toolbar={
        <>
          <Input.Search
            allowClear
            maxLength={OFFERS_SEARCH_MAX_LENGTH}
            value={filters.query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="名称 / 货号 / 规格"
            aria-label="搜索报价商品"
            className="w-72"
          />
          <Select
            value={filters.categoryFilter}
            aria-label="商品分类"
            className="w-40"
            onChange={onCategoryChange}
            options={[
              {
                value: ALL_CATEGORIES_FILTER,
                label: ALL_CATEGORIES_FILTER,
              },
              ...categories.map((cat) => ({
                value: cat,
                label: categoryLabelMap.get(cat) ?? formatCategory(cat),
              })),
            ]}
          />
          <Select
            value={filters.stockFilter}
            aria-label="库存来源"
            className="w-36"
            onChange={onStockFilterChange}
            options={[
              {
                value: ALL_STOCK_SOURCES_FILTER,
                label: "全部货源模式",
              },
              { value: STOCK_FILTER_OWN, label: "自有仓现货" },
              { value: STOCK_FILTER_DROPSHIP, label: "厂家代发" },
            ]}
          />
          {hasActiveFilter && (
            <Button onClick={onResetFilters}>重置筛选</Button>
          )}
        </>
      }
      selectionBar={
        selectedRowKeys.length > 0 ? (
          <>
            <span className="font-medium text-ink-primary">
              已选择 <strong>{selectedRowKeys.length}</strong> 款批发商品
            </span>
            <Space size={8}>
              <Button
                size="small"
                disabled={!canEditEffective || batchRepriceBusy}
                onClick={onOpenBatchReprice}
              >
                批量调价
              </Button>
              <Button
                size="small"
                type="primary"
                disabled={!canEditEffective}
                title={
                  !canEdit
                    ? "当前岗位无批量操作权限"
                    : !isMerchantActive
                      ? inactiveShopReason
                      : undefined
                }
                loading={batchPending}
                onClick={() => onBatchAction("resubmit")}
              >
                批量重新提审
              </Button>
              <Popconfirm
                title="确认批量下架所选商品？"
                description={
                  batchSuspendTargetsCount > 0
                    ? `将下架已选中的 ${batchSuspendTargetsCount} 款在售商品，下架后将从商城公开目录移除。`
                    : "所选商品中没有可下架的在售商品。"
                }
                okText="确认下架"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                disabled={!canSuspendEffective || batchPending}
                onConfirm={() => onBatchAction("suspend")}
              >
                <Button
                  size="small"
                  danger
                  disabled={!canSuspendEffective}
                  title={
                    !canSuspendEffective
                      ? "当前岗位无批量操作权限"
                      : undefined
                  }
                  loading={batchPending}
                >
                  批量下架
                </Button>
              </Popconfirm>
              <Button
                size="small"
                type="text"
                onClick={() => onSelectionChange([])}
              >
                清空选择
              </Button>
            </Space>
          </>
        ) : undefined
      }
      banner={
        isCatalogError ? (
          <Alert
            type="error"
            showIcon
            title="批发商品目录读取失败"
            description={catalogErrorMessage}
            action={
              <Button size="small" onClick={onRefresh}>
                重新加载
              </Button>
            }
          />
        ) : autoSearchLimitReached ? (
          <Alert
            type="info"
            showIcon
            title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多商品可继续加载`}
            action={
              <Button
                size="small"
                loading={isFetchingNextPage}
                onClick={onLoadMore}
              >
                继续加载
              </Button>
            }
          />
        ) : undefined
      }
      columns={columns}
      dataSource={filtered}
      rowKey="id"
      rowSelection={{
        selectedRowKeys,
        onChange: onSelectionChange,
      }}
      loading={isLoading}
      pagination={{
        current: currentPage,
        pageSize: OFFERS_PAGE_SIZE,
        total: filtered.length,
        showSizeChanger: false,
        showTotal: (total) =>
          hasMore ? `已加载 ${total} 条（还有更多）` : `共 ${total} 条`,
        onChange: onPageChange,
      }}
      hasMore={hasMore}
      loadingMore={isFetchingNextPage}
      onLoadMore={onLoadMore}
      loadedSummary={`当前已加载 ${wholesale.length} 款批发商品（筛选命中 ${filtered.length} 款），点击加载更多以查看全部`}
      loadMoreText="加载更多批发商品"
      emptyTitle="暂无匹配商品"
    />
  );
}
