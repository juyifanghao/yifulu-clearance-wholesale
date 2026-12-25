import { SearchOutlined } from "@ant-design/icons";
import {
  Button,
  Checkbox,
  Input,
  Popconfirm,
  Select,
  Space,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { ProductThumb } from "../../components/ProductThumb";
import { Avatar, SellerTypeBadge } from "../../components/ui/StatusBadges";
import { resolveClearanceLotState } from "../../domain/clearanceValidity";
import type { Product, ProductMode, ProductStatus } from "../../types";
import { formatCategory, modeLabel, money } from "../../utils/format";

export function ProductTable({
  mode,
  isPlatform,
  query,
  category,
  categories,
  status,
  statusTabs,
  filtered,
  selectedIds,
  allFilteredSelected,
  canManageCatalog,
  memberMerchantIds,
  loading = false,
  statusBusy = false,
  hasMoreProducts,
  loadingMoreProducts,
  canReviewProduct,
  onQueryChange,
  onCategoryChange,
  onStatusChange,
  onToggleSelectAll,
  onToggleSelectRow,
  onOpenDetail,
  onStatus,
  onOpenReject,
  onOpenSuspend,
  onLoadMoreProducts,
}: {
  mode: ProductMode | "all";
  isPlatform: boolean;
  query: string;
  category: string;
  categories: string[];
  status: string;
  statusTabs: Array<{ key: string; label: string; count: number }>;
  filtered: Product[];
  selectedIds: Set<string>;
  allFilteredSelected: boolean;
  canManageCatalog: boolean;
  memberMerchantIds: string[];
  loading?: boolean;
  statusBusy?: boolean;
  hasMoreProducts: boolean;
  loadingMoreProducts: boolean;
  canReviewProduct: (product: Product) => boolean;
  onQueryChange: (query: string) => void;
  onCategoryChange: (category: string) => void;
  onStatusChange: (nextStatus: string) => void;
  onToggleSelectAll: () => void;
  onToggleSelectRow: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onStatus: (
    product: Product,
    status: Extract<ProductStatus, "PUBLISHED" | "SUSPENDED">,
  ) => void;
  onOpenReject: (product: Product) => void;
  onOpenSuspend: (product: Product) => void;
  onLoadMoreProducts?: () => void;
}) {
  const columns: TableProps<Product>["columns"] = [
    {
      title: (
        <Checkbox
          checked={allFilteredSelected}
          indeterminate={selectedIds.size > 0 && !allFilteredSelected}
          onChange={onToggleSelectAll}
          aria-label="全选当前列表商品"
        />
      ),
      key: "select",
      width: 44,
      render: (_, product) => (
        <Checkbox
          checked={selectedIds.has(product.id)}
          onChange={() => onToggleSelectRow(product.id)}
          aria-label={`选择${product.title}`}
        />
      ),
    },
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
              {formatCategory(product.category)} · {modeLabel[product.mode]}
              {product.skuCode ? ` · ${product.skuCode}` : ""}
              {product.stockSource === "DROPSHIP" ? " · 代发" : ""}
            </div>
          </div>
        </div>
      ),
    },
    {
      title: isPlatform ? "所属商家" : "销售模式",
      key: "merchantOrMode",
      render: (_, product) =>
        isPlatform ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Avatar text={product.merchantName} />
            <span className="text-console font-medium text-ink-primary">
              {product.merchantName}
            </span>
            <SellerTypeBadge sellerType={product.sellerType} />
          </div>
        ) : product.mode === "clearance" ? (
          <span>
            {product.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"}
          </span>
        ) : (
          <span>阶梯批发</span>
        ),
    },
    {
      title: mode === "wholesale" ? "起批 / 单价" : "参考价格",
      key: "price",
      align: "right",
      render: (_, product) => {
        const tierPrices =
          product.mode === "wholesale" &&
          product.tiers &&
          product.tiers.length > 1
            ? product.tiers.map((tier) => tier.unitPrice)
            : null;
        const minTierPrice = tierPrices ? Math.min(...tierPrices) : null;
        const maxTierPrice = tierPrices ? Math.max(...tierPrices) : null;
        const hasMultipleTierPrices =
          minTierPrice != null &&
          maxTierPrice != null &&
          minTierPrice < maxTierPrice;
        return (
          <div>
            <strong className="whitespace-nowrap font-semibold text-ink-primary">
              {money(hasMultipleTierPrices ? minTierPrice : product.price)}
              {hasMultipleTierPrices ? " 起" : ""}
            </strong>
            <div className="text-caption text-ink-muted">
              {product.mode === "wholesale"
                ? `${product.minOrderQty ?? 1}${product.unit ?? "件"}起批`
                : product.saleMode === "TAKE_ALL"
                  ? "整批打包价"
                  : "单件价"}
            </div>
          </div>
        );
      },
    },
    {
      title: "可售 / 已售",
      key: "stock",
      render: (_, product) =>
        product.stockRestricted ? (
          <div>
            <strong className="text-ink-muted">—</strong>
            <div className="text-caption text-ink-muted">无库存权限</div>
          </div>
        ) : (
          <div>
            <strong className="font-semibold text-ink-primary">
              {product.stock.toLocaleString()}
            </strong>
            <div className="text-caption text-ink-muted">
              已售 {product.sold.toLocaleString()}
            </div>
          </div>
        ),
    },
    {
      title: "状态",
      key: "status",
      render: (_, product) => {
        const clearanceValidity =
          product.mode === "clearance"
            ? resolveClearanceLotState({
                listingState: product.status,
                effectiveState: product.effectiveState,
                expired: product.expired,
                expiresAtIso: product.expiresAtIso,
                expiresAt: product.expiresAt,
              })
            : null;
        const isExpiredClearance =
          clearanceValidity?.effectiveState === "EXPIRED";
        const isExpiredPendingClearance =
          product.status === "PENDING_REVIEW" &&
          Boolean(clearanceValidity?.expired);

        return (
          <div className="space-y-1">
            {isExpiredClearance ? (
              <Tag color="default" className="m-0 font-medium">
                已过期
              </Tag>
            ) : (
              <Space size={4} wrap>
                <ConsoleStatusTag domain="product" code={product.status} />
                {isExpiredPendingClearance && (
                  <Tag color="error" className="m-0 font-medium">
                    已过有效期
                  </Tag>
                )}
              </Space>
            )}
            {product.reason && product.status !== "PUBLISHED" && (
              <div className="max-w-44 truncate text-caption text-status-warning">
                {product.reason}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "更新时间",
      dataIndex: "updatedAt",
      key: "updatedAt",
      render: (updatedAt: string) => (
        <span className="text-dense text-ink-muted">{updatedAt}</span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, product) => {
        const reviewAllowed = canReviewProduct(product);
        const selfOwned = memberMerchantIds.includes(product.merchantId);
        const isExpiredPendingClearance =
          product.mode === "clearance" &&
          product.status === "PENDING_REVIEW" &&
          resolveClearanceLotState({
            listingState: product.status,
            effectiveState: product.effectiveState,
            expired: product.expired,
            expiresAtIso: product.expiresAtIso,
            expiresAt: product.expiresAt,
          }).expired;
        return (
          <Space size={4} wrap>
            <Button
              type="link"
              size="small"
              onClick={() => onOpenDetail(product.id)}
            >
              查看详情
            </Button>
            {isPlatform && product.status === "PENDING_REVIEW" && (
              <>
                {(() => {
                  const hasImage = Boolean(
                    (product.images && product.images.length > 0) ||
                      product.imageUrl,
                  );
                  const approveDisabled =
                    !reviewAllowed || statusBusy || isExpiredPendingClearance;
                  return (
                    <Popconfirm
                      title={
                        hasImage
                          ? "确认审核通过并上架销售？"
                          : "该商品暂无实拍图，请先查看详情核验"
                      }
                      description={
                        hasImage
                          ? "通过后该商品将立即对商城买家公开展示。"
                          : "缺少实拍图易引发误购或纠纷，建议先点「查看详情」核对或驳回补图。"
                      }
                      okText={hasImage ? "确认通过" : "已核验，仍通过"}
                      cancelText="取消"
                      okButtonProps={hasImage ? undefined : { danger: true }}
                      disabled={approveDisabled}
                      onConfirm={() => onStatus(product, "PUBLISHED")}
                    >
                      <Button
                        type="link"
                        size="small"
                        disabled={approveDisabled}
                        title={
                          isExpiredPendingClearance
                            ? "该清仓批次已超过截止有效期，无法审核通过，请驳回"
                            : selfOwned
                              ? "不能审核所属商家的商品"
                              : !reviewAllowed
                                ? "当前账号无对应板块商品审核权限"
                                : !hasImage
                                  ? "该商品暂无实拍图，请先核验"
                                  : undefined
                        }
                      >
                        通过
                      </Button>
                    </Popconfirm>
                  );
                })()}
                <Button
                  type="link"
                  size="small"
                  danger
                  disabled={!reviewAllowed || statusBusy}
                  title={
                    selfOwned
                      ? "不能驳回所属商家的商品"
                      : !reviewAllowed
                        ? "当前账号无对应板块商品审核权限"
                        : undefined
                  }
                  onClick={() => onOpenReject(product)}
                >
                  驳回
                </Button>
              </>
            )}
            {isPlatform && product.status === "PUBLISHED" && (
              <Button
                type="link"
                size="small"
                danger
                disabled={!canManageCatalog || selfOwned || statusBusy}
                title={
                  selfOwned
                    ? "不能以平台身份下架所属商家商品"
                    : !canManageCatalog
                      ? "无商品管理权限"
                      : undefined
                }
                onClick={() => onOpenSuspend(product)}
              >
                下架
              </Button>
            )}
            {!isPlatform && product.status === "PUBLISHED" && (
              <Button
                type="link"
                size="small"
                danger
                disabled={statusBusy}
                onClick={() => onStatus(product, "SUSPENDED")}
              >
                下架
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <ConsoleTableCard<Product>
      header={
        <Tabs
          activeKey={status}
          onChange={onStatusChange}
          className="-mb-px"
          items={statusTabs.map((item) => ({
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
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索商品名称、货号、商家或类目"
            className="w-72 sm:w-88"
          />
          <Select
            value={category}
            onChange={onCategoryChange}
            aria-label="按商品类目筛选"
            className="w-44"
            options={[
              { label: "全部类目", value: "全部类目" },
              ...categories.map((cat) => ({
                label: formatCategory(cat),
                value: cat,
              })),
            ]}
          />
        </>
      }
      toolbarExtra={
        <span className="text-dense text-ink-muted">
          当前筛选 {filtered.length} 款商品
        </span>
      }
      columns={columns}
      dataSource={filtered}
      rowKey="id"
      loading={loading}
      hasMore={hasMoreProducts}
      loadingMore={loadingMoreProducts}
      onLoadMore={onLoadMoreProducts}
      loadMoreText="加载更多商品"
      emptyTitle="没有找到匹配商品"
      emptyDescription="试试切换状态标签或修改关键词"
    />
  );
}
