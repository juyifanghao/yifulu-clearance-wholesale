import { useCallback, useEffect, useMemo, useState, type Key } from "react";
import {
  AppstoreOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  ANONYMOUS_ACCESS,
  canSeeSection,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { formatMoneyYuan } from "../../domain/money";
import {
  flattenMerchantWholesalePages,
  formatMerchantClientError,
  useBatchMerchantListingMutation,
  useMerchantMixedPoliciesQuery,
  useMerchantSceneCategoriesQuery,
  useMerchantStorefrontQuery,
  useMerchantSuppliersQuery,
  useMerchantWholesaleCatalogQuery,
  useResubmitMerchantListingMutation,
  useSuspendMerchantListingMutation,
  type MerchantWholesaleDetail,
} from "../../queries/merchantQueries";
import type { Product, ProductStatus, ToastMessage } from "../../types";
import { formatCategory } from "../../utils/format";
import { MixedBatchPolicyDrawer } from "./offers/MixedBatchPolicyDrawer";
import { QuoteEditor } from "./offers/QuoteEditor";
import { StockAdjustDrawer } from "./offers/StockAdjustDrawer";
import { WholesaleCreateDrawer } from "./offers/WholesaleCreateDrawer";
import {
  computeOfferStatusCounts,
  resolveOfferDisplayReason,
  type QuoteTab,
} from "./offers/offerHelpers";
import {
  ALL_CATEGORIES_FILTER,
  ALL_STOCK_SOURCES_FILTER,
  CLOSED_OFFERS_OVERLAY,
  INITIAL_OFFERS_FILTERS,
  OFFERS_PAGE_SIZE,
  STOCK_FILTER_DROPSHIP,
  STOCK_FILTER_OWN,
  buildWholesaleCloneSeed,
  extractOfferCategories,
  filterWholesaleOffers,
  hasOfferInventoryAccess,
  isDropshipOffer,
  mergeWholesaleCatalogItems,
  resolveOfferDetail,
  selectBatchResubmitTargets,
  selectBatchSuspendTargets,
  type OffersFilterState,
  type OffersOverlayState,
} from "./offers/offersCatalogModel";

function formatWholesalePriceRange(product: Product): string {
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

export interface OffersPageProps {
  liveUserId?: string;
  products?: Product[];
  merchantId?: string;
  merchantName?: string;
  merchantState?: string;
  access?: AccessContext;
  onProductsChange?: (products: Product[]) => void;
  onRefreshProducts?: () => Promise<void> | void;
  onStatus?: (
    product: Product,
    status: ProductStatus,
  ) => Promise<boolean | void> | boolean | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家工作台“商品与报价”主页面（ConsoleTableCard + Ant Design v6 Table/Tabs/Drawer/Form.List + TanStack Query）：
 * 完整保留多档阶梯价、同店混批规则抽屉、同款多规格发布、快捷调库存、上下架与重新提审。
 */
export function OffersPage({
  liveUserId,
  products: propProducts = [],
  merchantId,
  merchantName,
  merchantState,
  access = ANONYMOUS_ACCESS,
  onRefreshProducts,
  onNotify,
}: OffersPageProps) {
  const [filters, setFilters] = useState<OffersFilterState>(
    INITIAL_OFFERS_FILTERS,
  );
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [overlay, setOverlay] = useState<OffersOverlayState>(
    CLOSED_OFFERS_OVERLAY,
  );

  const effectiveMerchantId =
    merchantId || propProducts[0]?.merchantId || "m-001";
  const canCreate = hasPermission(access, "merchant.wholesale.create");
  const canEdit = hasPermission(access, "merchant.wholesale.edit");
  const canAdjustStock = hasPermission(access, "merchant.inventory.adjust");
  const canReadInventory = canSeeSection("merchant", "inventory", access);
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  useEffect(() => {
    setSelectedRowKeys([]);
    setOverlay(CLOSED_OFFERS_OVERLAY);
    setFilters((prev) => ({ ...prev, page: 1 }));
  }, [effectiveMerchantId]);

  const catalogQuery = useMerchantWholesaleCatalogQuery(
    liveUserId,
    effectiveMerchantId,
    {
      canReadInventory,
      fallbackMerchantName: merchantName,
    },
  );
  const categoriesQuery = useMerchantSceneCategoriesQuery(
    liveUserId,
    effectiveMerchantId,
    "WHOLESALE",
  );
  const storefrontQuery = useMerchantStorefrontQuery(
    liveUserId,
    effectiveMerchantId,
    {
      merchantState,
      fallbackName: merchantName,
    },
  );
  const suppliersQuery = useMerchantSuppliersQuery(
    liveUserId,
    effectiveMerchantId,
  );
  const mixedPoliciesQuery = useMerchantMixedPoliciesQuery(
    liveUserId,
    effectiveMerchantId,
  );

  const suspendMutation = useSuspendMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const resubmitMutation = useResubmitMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const batchMutation = useBatchMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );

  const {
    items: liveItems,
    details: offerDetails,
    inventoryKnownIds,
  } = useMemo(
    () => flattenMerchantWholesalePages(catalogQuery.data?.pages),
    [catalogQuery.data?.pages],
  );

  const wholesale = useMemo(
    () =>
      mergeWholesaleCatalogItems(propProducts, liveItems, {
        catalogLoaded: catalogQuery.isSuccess,
      }),
    [catalogQuery.isSuccess, liveItems, propProducts],
  );

  const categoryOptions = useMemo(
    () => categoriesQuery.data ?? [],
    [categoriesQuery.data],
  );
  const approvedCategories = useMemo(
    () => storefrontQuery.data?.categories ?? [],
    [storefrontQuery.data?.categories],
  );
  const suppliers = useMemo(
    () => suppliersQuery.data ?? [],
    [suppliersQuery.data],
  );
  const mixedPolicies = useMemo(
    () => mixedPoliciesQuery.data ?? [],
    [mixedPoliciesQuery.data],
  );

  const categoryLabelMap = useMemo(
    () => new Map(categoryOptions.map((item) => [item.code, item.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const resolveDetail = useCallback(
    (product: Product): MerchantWholesaleDetail | undefined =>
      resolveOfferDetail(offerDetails, product),
    [offerDetails],
  );

  const counts = useMemo(
    () => computeOfferStatusCounts(wholesale),
    [wholesale],
  );
  const categories = useMemo(
    () => extractOfferCategories(wholesale),
    [wholesale],
  );

  const filtered = useMemo(
    () =>
      filterWholesaleOffers(wholesale, filters, {
        offerDetails,
        categoryLabelMap,
        supplierNameMap,
      }),
    [categoryLabelMap, filters, offerDetails, supplierNameMap, wholesale],
  );

  const handleRefresh = useCallback(() => {
    void catalogQuery.refetch();
    void mixedPoliciesQuery.refetch();
    void onRefreshProducts?.();
  }, [catalogQuery, mixedPoliciesQuery, onRefreshProducts]);

  const handleSelectTab = useCallback((tab: QuoteTab) => {
    setFilters((prev) => ({ ...prev, tab, page: 1 }));
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters((prev) => ({
      ...prev,
      query: "",
      categoryFilter: ALL_CATEGORIES_FILTER,
      stockFilter: ALL_STOCK_SOURCES_FILTER,
      page: 1,
    }));
  }, []);

  const openCloneVariant = useCallback(
    (product: Product) => {
      setOverlay({
        kind: "creating",
        seed: buildWholesaleCloneSeed(product, resolveDetail(product)),
      });
    },
    [resolveDetail],
  );

  const handleSuspendOne = useCallback(
    async (product: Product) => {
      if (!canEdit) {
        onNotify("当前岗位无商品下架权限", "warning");
        return;
      }
      const listingId = product.listingId || product.id;
      try {
        const outcome = await suspendMutation.submitAsync({
          listingId,
          reason: "工作台下架",
        });
        if (!outcome.executed) return;
        await onRefreshProducts?.();
        onNotify("商品已下架", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "下架商品失败"),
          "warning",
        );
      }
    },
    [canEdit, onNotify, onRefreshProducts, suspendMutation],
  );

  const handleResubmitOne = useCallback(
    async (product: Product) => {
      if (!canEdit) {
        onNotify("当前岗位无商品提审权限", "warning");
        return;
      }
      const listingId = product.listingId || product.id;
      try {
        const outcome = await resubmitMutation.submitAsync({ listingId });
        if (!outcome.executed) return;
        await onRefreshProducts?.();
        onNotify("商品已重新提交平台审核", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "重新提审失败"),
          "warning",
        );
      }
    },
    [canEdit, onNotify, onRefreshProducts, resubmitMutation],
  );

  const selectedIdSet = useMemo(
    () => new Set(selectedRowKeys.map(String)),
    [selectedRowKeys],
  );

  const handleBatchAction = useCallback(
    async (action: "suspend" | "resubmit") => {
      if (!canEdit) {
        onNotify("当前岗位无批量操作权限", "warning");
        return;
      }
      const targets =
        action === "suspend"
          ? selectBatchSuspendTargets(wholesale, selectedIdSet)
          : selectBatchResubmitTargets(wholesale, selectedIdSet);
      if (targets.length === 0) {
        onNotify(
          action === "suspend"
            ? "所选商品中没有可下架的在售商品"
            : "所选商品中没有可重新提审的已下架或驳回商品",
          "info",
        );
        return;
      }
      try {
        const outcome = await batchMutation.submitAsync({
          action,
          listingIds: targets.map((p) => p.listingId || p.id),
        });
        if (!outcome.executed) return;
        setSelectedRowKeys([]);
        await onRefreshProducts?.();
        onNotify(
          action === "suspend"
            ? `已批量下架 ${outcome.data.succeededCount} 款商品`
            : `已批量重新提审 ${outcome.data.succeededCount} 款商品`,
          "success",
        );
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "批量操作未完全完成，请重试"),
          "warning",
        );
      }
    },
    [batchMutation, canEdit, onNotify, onRefreshProducts, selectedIdSet, wholesale],
  );

  const columns = useMemo<NonNullable<TableProps<Product>["columns"]>>(
    () => [
      {
        title: "商品信息与货源",
        key: "product",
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
                  onClick={() =>
                    setOverlay({
                      kind: "editor",
                      product,
                      initialTab: "pricing",
                    })
                  }
                  className="block max-w-64 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-console font-semibold text-ink-primary hover:text-brand-merchant"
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
        render: (_, product) => {
          const catLabel =
            categoryLabelMap.get(product.category) ??
            formatCategory(product.category);
          return (
            <div className="space-y-0.5">
              <div className="text-console font-medium text-ink-primary">
                {product.skuCode || "标准款"}
              </div>
              <div className="max-w-44 truncate text-caption text-ink-muted">
                {product.specs || catLabel}
              </div>
            </div>
          );
        },
      },
      {
        title: "阶梯批发价",
        key: "price",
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
        render: (_, product) => {
          const displayReason = resolveOfferDisplayReason(product);
          return (
            <div className="space-y-1">
              <ConsoleStatusTag domain="product" code={product.status} />
              {displayReason && (
                <div className="max-w-44 truncate text-caption text-ink-muted">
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
        render: (_, product) => (
          <Space size={4} wrap>
            <Button
              size="small"
              onClick={() =>
                setOverlay({
                  kind: "editor",
                  product,
                  initialTab: "pricing",
                })
              }
            >
              编辑报价
            </Button>
            <Button
              size="small"
              disabled={!canAdjustStock}
              title={canAdjustStock ? undefined : "当前岗位无库存调整权限"}
              onClick={() => setOverlay({ kind: "stock", product })}
            >
              调库存
            </Button>
            {canCreate && isMerchantActive && (
              <Button
                size="small"
                onClick={() => openCloneVariant(product)}
              >
                发同款新规格
              </Button>
            )}
            {product.status === "PUBLISHED" && (
              <Button
                size="small"
                danger
                disabled={!canEdit || suspendMutation.isPending}
                onClick={() => void handleSuspendOne(product)}
              >
                下架
              </Button>
            )}
            {(product.status === "REJECTED" ||
              product.status === "SUSPENDED") && (
              <Button
                size="small"
                disabled={!canEdit || resubmitMutation.isPending}
                onClick={() => void handleResubmitOne(product)}
              >
                重新提审
              </Button>
            )}
          </Space>
        ),
      },
    ],
    [
      canAdjustStock,
      canCreate,
      canEdit,
      canReadInventory,
      categoryLabelMap,
      handleResubmitOne,
      handleSuspendOne,
      inventoryKnownIds,
      isMerchantActive,
      openCloneVariant,
      resolveDetail,
      resubmitMutation.isPending,
      supplierNameMap,
      suspendMutation.isPending,
    ],
  );

  const hasActiveFilter = Boolean(
    filters.query ||
      filters.categoryFilter !== ALL_CATEGORIES_FILTER ||
      filters.stockFilter !== ALL_STOCK_SOURCES_FILTER,
  );

  const kpiCards: ReadonlyArray<{
    tab: QuoteTab;
    label: string;
    value: number | string;
  }> = [
    {
      tab: "all",
      label: "全部商品",
      value: catalogQuery.isError ? "—" : counts.all,
    },
    {
      tab: "published",
      label: "在售中",
      value: catalogQuery.isError ? "—" : counts.published,
    },
    {
      tab: "suspended",
      label: "已下架",
      value: catalogQuery.isError ? "—" : counts.suspended,
    },
    {
      tab: "pending",
      label: "待审核",
      value: catalogQuery.isError ? "—" : counts.pending,
    },
    {
      tab: "abnormal",
      label: "驳回 / 需处理",
      value: catalogQuery.isError ? "—" : counts.abnormal,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">商品与报价</h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            管理批发商品报价阶梯、同店混批规则、多规格矩阵发品与实时可售库存
          </p>
        </div>
        <Space size={8} wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={catalogQuery.isFetching}
            onClick={handleRefresh}
          >
            刷新
          </Button>
          <Button
            icon={<AppstoreOutlined />}
            onClick={() => setOverlay({ kind: "mixed" })}
          >
            混批规则设置
            {mixedPolicies.length > 0 ? ` (${mixedPolicies.length})` : ""}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canCreate || !isMerchantActive}
            title={
              !canCreate
                ? "当前岗位无发布批发商品权限"
                : !isMerchantActive
                  ? "店铺审核通过后即可发布商品"
                  : undefined
            }
            onClick={() => setOverlay({ kind: "creating" })}
          >
            发布批发商品
          </Button>
        </Space>
      </div>

      <Row gutter={[12, 12]}>
        {kpiCards.map((card) => {
          const active = filters.tab === card.tab;
          return (
            <Col xs={12} sm={8} lg={4} xl={4} key={card.tab}>
              <Card
                size="small"
                hoverable
                onClick={() => handleSelectTab(card.tab)}
                className={[
                  "cursor-pointer border transition",
                  active
                    ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                    : "border-line shadow-2xs",
                ].join(" ")}
              >
                <Statistic
                  title={
                    <span className="text-caption font-medium text-ink-muted">
                      {card.label}
                    </span>
                  }
                  value={card.value}
                />
              </Card>
            </Col>
          );
        })}
      </Row>

      <ConsoleTableCard<Product>
        header={
          <Tabs
            activeKey={filters.tab}
            onChange={(key) => handleSelectTab(key as QuoteTab)}
            className="-mb-px"
            items={[
              { key: "all", label: `全部 (${counts.all})` },
              { key: "published", label: `在售 (${counts.published})` },
              { key: "suspended", label: `已下架 (${counts.suspended})` },
              { key: "pending", label: `待审核 (${counts.pending})` },
              { key: "abnormal", label: `需修改 (${counts.abnormal})` },
            ]}
          />
        }
        toolbar={
          <>
            <Input.Search
              allowClear
              value={filters.query}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  query: e.target.value,
                  page: 1,
                }))
              }
              placeholder="搜索商品名称 / 货号 / 规格 / 代发厂家"
              aria-label="搜索报价商品"
              className="w-72"
            />
            <Select
              value={filters.categoryFilter}
              aria-label="商品分类"
              className="w-40"
              onChange={(val) =>
                setFilters((prev) => ({
                  ...prev,
                  categoryFilter: val,
                  page: 1,
                }))
              }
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
              onChange={(val) =>
                setFilters((prev) => ({
                  ...prev,
                  stockFilter: val,
                  page: 1,
                }))
              }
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
              <Button onClick={handleResetFilters}>重置筛选</Button>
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
                  type="primary"
                  disabled={!canEdit}
                  loading={batchMutation.isPending}
                  onClick={() => void handleBatchAction("resubmit")}
                >
                  批量重新提审
                </Button>
                <Button
                  size="small"
                  danger
                  disabled={!canEdit}
                  loading={batchMutation.isPending}
                  onClick={() => void handleBatchAction("suspend")}
                >
                  批量下架
                </Button>
                <Button
                  size="small"
                  type="text"
                  onClick={() => setSelectedRowKeys([])}
                >
                  清空选择
                </Button>
              </Space>
            </>
          ) : undefined
        }
        banner={
          catalogQuery.isError ? (
            <Alert
              type="error"
              showIcon
              title="批发商品目录读取失败"
              description={formatMerchantClientError(
                catalogQuery.error,
                "请检查网络连接后重试",
              )}
              action={
                <Button size="small" onClick={handleRefresh}>
                  重新加载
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
          onChange: (keys) => setSelectedRowKeys(keys),
        }}
        loading={catalogQuery.isPending && propProducts.length === 0}
        pagination={{
          current: filters.page,
          pageSize: OFFERS_PAGE_SIZE,
          total: filtered.length,
          showSizeChanger: false,
          showTotal: (total) => `共 ${total} 条`,
          onChange: (nextPage) =>
            setFilters((prev) => ({ ...prev, page: nextPage })),
        }}
        hasMore={Boolean(catalogQuery.hasNextPage)}
        loadingMore={catalogQuery.isFetchingNextPage}
        onLoadMore={() => void catalogQuery.fetchNextPage()}
        loadMoreText="加载更多批发商品"
        emptyTitle="没有匹配的批发商品"
        emptyDescription="可点击右上角「发布批发商品」创建单规格或同款多规格商品，或切换筛选条件"
      />

      {overlay.kind === "creating" && (
        <WholesaleCreateDrawer
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          merchantName={
            merchantName || propProducts[0]?.merchantName || "当前商家"
          }
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          mixedPolicies={mixedPolicies}
          seed={overlay.seed}
          initialMode={overlay.initialMode}
          defaultMixedGroupId={overlay.defaultMixedGroupId}
          canCreate={canCreate && isMerchantActive}
          onOpenMixedSettings={() => setOverlay({ kind: "mixed" })}
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
          onBatchItemCreated={() => undefined}
          onCompleted={async (count, usedBatchMode) => {
            const hadSeed = Boolean(overlay.seed);
            setOverlay(CLOSED_OFFERS_OVERLAY);
            setFilters((prev) => ({ ...prev, tab: "all", page: 1 }));
            await onRefreshProducts?.();
            onNotify(
              usedBatchMode
                ? `已批量发布 ${count} 个同款多规格商品并提交平台审核`
                : hadSeed
                  ? "同款新规格已发布并提交审核"
                  : "批发商品已创建并提交平台审核",
              "success",
            );
          }}
        />
      )}

      {overlay.kind === "mixed" && (
        <MixedBatchPolicyDrawer
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          policies={mixedPolicies}
          offerDetails={offerDetails}
          canCreate={canCreate && isMerchantActive}
          onPolicyCreated={() => {
            onNotify("同店混批规则已创建生效", "success");
          }}
          onPublishWithPolicy={(policyId) =>
            setOverlay({
              kind: "creating",
              initialMode: "BATCH",
              defaultMixedGroupId: policyId,
            })
          }
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
        />
      )}

      {overlay.kind === "stock" && (
        <StockAdjustDrawer
          liveUserId={liveUserId}
          product={overlay.product}
          canAdjust={canAdjustStock}
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
          onAdjusted={async () => {
            setOverlay(CLOSED_OFFERS_OVERLAY);
            await onRefreshProducts?.();
            onNotify("库存调整已生效", "success");
          }}
        />
      )}

      {overlay.kind === "editor" && (
        <QuoteEditor
          liveUserId={liveUserId}
          product={overlay.product}
          initialTab={overlay.initialTab}
          initialDetail={resolveDetail(overlay.product)}
          hasStockAccess={hasOfferInventoryAccess(overlay.product, {
            canReadInventory,
            inventoryKnownIds,
          })}
          canReadInventory={canReadInventory}
          suppliers={suppliers}
          categoryLabel={
            categoryLabelMap.get(overlay.product.category) ??
            formatCategory(overlay.product.category)
          }
          canEdit={canEdit}
          canClone={canCreate && isMerchantActive}
          onCloneVariant={() => openCloneVariant(overlay.product)}
          onClose={() => setOverlay(CLOSED_OFFERS_OVERLAY)}
          onResubmit={
            overlay.product.status === "REJECTED" ||
            overlay.product.status === "SUSPENDED"
              ? async () => {
                  await handleResubmitOne(overlay.product);
                  setOverlay(CLOSED_OFFERS_OVERLAY);
                }
              : undefined
          }
          onSaved={() => {
            void onRefreshProducts?.();
            setOverlay(CLOSED_OFFERS_OVERLAY);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
