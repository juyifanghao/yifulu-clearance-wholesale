import { useEffect, useMemo, useState } from "react";
import { FilterOutlined, SearchOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Input,
  Select,
  Space,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/primitives";
import { Avatar, SellerTypeBadge } from "../../components/ui/StatusBadges";
import { humanizeMerchantReason } from "../../constants/domainLabels";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { formatMerchantFulfillmentSummary } from "../../domain/managementConsole";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { usePlatformProductsQuery } from "../../queries/platform/platformCatalogQueries";
import {
  usePlatformDashboardSummaryQuery,
  usePlatformHealthQuery,
} from "../../queries/platform/platformDashboardQueries";
import {
  enrichPlatformMerchants,
  usePlatformMerchantsQuery,
} from "../../queries/platform/platformMerchantsQueries";
import { usePlatformOrdersQuery } from "../../queries/platform/platformOrdersQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type { Merchant, SearchSeed, SellerType, ToastMessage } from "../../types";
import { compactMoney, formatCategories } from "../../utils/format";
import {
  MerchantDetailDrawer,
  type MerchantGovAction,
} from "./merchants/MerchantDetailDrawer";
import { MerchantGovernanceDrawer } from "./merchants/MerchantGovernanceDrawer";
import { MerchantReviewDrawer } from "./merchants/MerchantReviewDrawer";

const DEFAULT_SELLER_TYPES: SellerType[] = [
  "MERCHANT",
  "FACTORY",
  "SELF_OPERATED",
];

export function MerchantsPage({
  merchants: propMerchants,
  access = ANONYMOUS_ACCESS,
  liveUserId,
  memberMerchantIds = [],
  searchSeed,
  hasMoreMerchants: propHasMore,
  loadingMoreMerchants: propLoadingMore,
  onLoadMoreMerchants,
  onMerchantUpdated,
  onNotify,
}: {
  merchants?: Merchant[];
  access?: AccessContext;
  liveUserId?: string;
  memberMerchantIds?: string[];
  searchSeed?: SearchSeed | null;
  hasMoreMerchants?: boolean;
  loadingMoreMerchants?: boolean;
  onLoadMoreMerchants?: () => void;
  onMerchantUpdated?: (merchant: Merchant) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部商家");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("全部类目");
  const [detailMerchantId, setDetailMerchantId] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<Merchant | null>(null);
  const [govModal, setGovModal] = useState<{
    merchant: Merchant;
    action: MerchantGovAction;
  } | null>(null);

  const isAutonomous = propMerchants === undefined;
  const canReadMerchants = canReadWorkspaceResource(access, "merchants");
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReadInventory = canReadWorkspaceResource(access, "inventory");
  const canReadOrders = canReadWorkspaceResource(access, "orders");

  const healthQuery = usePlatformHealthQuery();
  const dashboardSummaryQuery = usePlatformDashboardSummaryQuery(
    liveUserId,
    "7d",
    isAutonomous && canReadMerchants,
  );
  const merchantsQuery = usePlatformMerchantsQuery(
    liveUserId,
    isAutonomous && canReadMerchants,
  );
  const productsQuery = usePlatformProductsQuery(liveUserId, {
    enabled: isAutonomous && canReadProducts,
    canReadInventory,
  });
  const ordersQuery = usePlatformOrdersQuery(liveUserId, {
    enabled: isAutonomous && canReadOrders,
  });

  const allowedSellerTypes = useMemo<SellerType[]>(() => {
    const remote = healthQuery.data?.allowedSellerTypes;
    return Array.isArray(remote) && remote.length > 0
      ? remote
      : DEFAULT_SELLER_TYPES;
  }, [healthQuery.data?.allowedSellerTypes]);

  const merchants = useMemo(() => {
    if (propMerchants !== undefined) return propMerchants;
    const rawMerchants = flattenInfinitePages(merchantsQuery.data?.pages);
    const rawProducts = flattenInfinitePages(productsQuery.data?.pages);
    const rawOrders = flattenInfinitePages(ordersQuery.data?.pages);
    return enrichPlatformMerchants(rawMerchants, rawProducts, rawOrders);
  }, [
    propMerchants,
    merchantsQuery.data?.pages,
    productsQuery.data?.pages,
    ordersQuery.data?.pages,
  ]);

  useEffect(() => {
    if (searchSeed?.section === "merchants") {
      setQuery(searchSeed.keyword);
      setTab("全部商家");
      setCategoryFilter("全部类目");
    }
  }, [searchSeed]);

  const canReviewMerchant = hasPermission(access, "platform.merchant.review");

  const isSelfMerchant = (merchant: Merchant) =>
    Boolean(
      (liveUserId &&
        (merchant.ownerId === liveUserId || merchant.owner === liveUserId)) ||
        memberMerchantIds.includes(merchant.id),
    );

  const categories = useMemo(
    () =>
      Array.from(
        new Set(
          merchants
            .flatMap((merchant) =>
              formatCategories(merchant.category).split(" · "),
            )
            .map((item) => item.trim())
            .filter((item) => Boolean(item) && item !== "—"),
        ),
      ),
    [merchants],
  );

  const visible = useMemo(
    () =>
      merchants.filter((merchant) => {
        const humanCat = formatCategories(merchant.category);
        return (
          (tab === "全部商家" ||
            (tab === "待审核" && merchant.status === "PENDING") ||
            (tab === "营业中" && merchant.status === "ACTIVE") ||
            (tab === "已暂停" && merchant.status === "SUSPENDED") ||
            (tab === "已驳回" && merchant.status === "REJECTED")) &&
          (categoryFilter === "全部类目" || humanCat.includes(categoryFilter)) &&
          (!query ||
            `${merchant.name}${merchant.owner}${humanCat}${merchant.id}${merchant.servicePhone ?? ""}`
              .toLowerCase()
              .includes(query.trim().toLowerCase()))
        );
      }),
    [merchants, tab, categoryFilter, query],
  );

  const active = merchants.filter((m) => m.status === "ACTIVE").length;
  const pending = merchants.filter((m) => m.status === "PENDING").length;
  const suspended = merchants.filter((m) => m.status === "SUSPENDED").length;
  const rejected = merchants.filter((m) => m.status === "REJECTED").length;
  const dashboardSummary = isAutonomous ? dashboardSummaryQuery.data : null;
  const authoritativeActive =
    dashboardSummary?.activeMerchants != null
      ? Number(dashboardSummary.activeMerchants)
      : active;
  const authoritativePending =
    dashboardSummary?.pendingMerchantReviews != null
      ? Number(dashboardSummary.pendingMerchantReviews)
      : pending;
  const authoritativeSuspended =
    dashboardSummary?.suspendedMerchants != null
      ? Number(dashboardSummary.suspendedMerchants)
      : suspended;
  const authoritativeTotal = Math.max(
    merchants.length,
    authoritativeActive +
      authoritativePending +
      authoritativeSuspended +
      rejected,
  );
  const canDisplayGmv = !isAutonomous || canReadOrders;

  const detailMerchant = useMemo(
    () =>
      detailMerchantId
        ? (merchants.find((m) => m.id === detailMerchantId) ?? null)
        : null,
    [detailMerchantId, merchants],
  );

  const hasMoreMerchants = isAutonomous
    ? Boolean(merchantsQuery.hasNextPage)
    : Boolean(propHasMore);
  const loadingMoreMerchants = isAutonomous
    ? merchantsQuery.isFetchingNextPage
    : Boolean(propLoadingMore);
  const handleLoadMore = isAutonomous
    ? () => void merchantsQuery.fetchNextPage()
    : onLoadMoreMerchants;

  const {
    loading: autoSearchingMerchants,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed:
      isAutonomous && searchSeed?.section === "merchants" ? searchSeed : null,
    currentQuery: query,
    matchedCount: visible.length,
    initialLoaded: !merchantsQuery.isPending,
    hasNextPage: Boolean(merchantsQuery.hasNextPage),
    isFetchingNextPage: merchantsQuery.isFetchingNextPage,
    isError: merchantsQuery.isError,
    fetchNextPage: merchantsQuery.fetchNextPage,
  });

  const columns: TableProps<Merchant>["columns"] = [
    {
      title: "店铺与身份",
      key: "identity",
      render: (_, merchant) => (
        <div className="flex items-center gap-2.5">
          <Avatar text={merchant.logo} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <strong className="text-console font-semibold text-ink-primary">
                {merchant.name}
              </strong>
              <SellerTypeBadge sellerType={merchant.sellerType} />
            </div>
            <div className="mt-0.5 text-caption text-ink-muted">
              <CopyId id={merchant.id} />
            </div>
          </div>
        </div>
      ),
    },
    {
      title: "联系与主账号",
      key: "contact",
      render: (_, merchant) => {
        const selfOwned = isSelfMerchant(merchant);
        return (
          <div className="space-y-0.5">
            <div className="text-console font-medium text-ink-primary">
              {merchant.servicePhone || "—"}
            </div>
            <div className="text-caption text-ink-muted">
              {merchant.ownerId ? (
                <>
                  主账号 <CopyId id={merchant.ownerId} />
                </>
              ) : (
                merchant.owner
              )}
            </div>
            {selfOwned && (
              <Tag color="warning" className="m-0 text-2xs">
                当前登录关联
              </Tag>
            )}
          </div>
        );
      },
    },
    {
      title: "核准类目",
      key: "category",
      render: (_, merchant) => (
        <span className="text-console text-ink-secondary">
          {formatCategories(merchant.category)}
        </span>
      ),
    },
    {
      title: "商品规模",
      key: "products",
      render: (_, merchant) => (
        <div>
          <div className="font-semibold text-ink-primary">
            {merchant.products} 款
          </div>
          <div className="text-caption text-ink-muted">
            在售 {merchant.publishedProducts ?? merchant.products} 款
          </div>
        </div>
      ),
    },
    {
      title: "累计成交",
      key: "gmv",
      align: "right",
      render: (_, merchant) =>
        canDisplayGmv ? (
          <div>
            <strong className="font-semibold text-ink-primary">
              {compactMoney(merchant.paidAmount)}
            </strong>
            <div className="text-caption text-ink-muted">
              {merchant.paidOrderCount ?? 0} 笔已付
            </div>
          </div>
        ) : (
          <div title="当前角色无订单读取权限，成交额已脱敏隐藏">
            <strong className="font-semibold text-ink-muted">—</strong>
            <div className="text-caption text-ink-muted">无订单权限</div>
          </div>
        ),
    },
    {
      title: "状态",
      key: "status",
      render: (_, merchant) => {
        const cleanReason = humanizeMerchantReason(merchant.reason);
        return (
          <div className="space-y-1">
            <ConsoleStatusTag domain="merchant" code={merchant.status} />
            {(merchant.status === "REJECTED" ||
              merchant.status === "SUSPENDED") &&
              cleanReason && (
                <div className="max-w-44 truncate text-caption text-status-warning">
                  {cleanReason}
                </div>
              )}
          </div>
        );
      },
    },
    {
      title: "配送与自提",
      key: "fulfillment",
      render: (_, merchant) => (
        <span className="text-dense text-ink-muted">
          {formatMerchantFulfillmentSummary(merchant).label}
        </span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, merchant) => {
        const selfOwned = isSelfMerchant(merchant);
        return (
          <Space size={4} wrap>
            <Button
              type="link"
              size="small"
              onClick={() => setDetailMerchantId(merchant.id)}
            >
              档案详情
            </Button>
            {merchant.status === "PENDING" && (
              <Button
                type="link"
                size="small"
                disabled={!canReviewMerchant}
                title={
                  !canReviewMerchant
                    ? "需商家审核权限"
                    : selfOwned
                      ? "当前账号与申请商家为同一主体，需由其他审核员处理"
                      : undefined
                }
                onClick={() => setReviewTarget(merchant)}
              >
                审核准入
              </Button>
            )}
            {merchant.status === "ACTIVE" && (
              <>
                <Button
                  type="link"
                  size="small"
                  disabled={!canReviewMerchant}
                  title={canReviewMerchant ? undefined : "需商家审核权限"}
                  onClick={() =>
                    setGovModal({ merchant, action: "sellerType" })
                  }
                >
                  变更类型
                </Button>
                <Button
                  type="link"
                  size="small"
                  danger
                  disabled={!canReviewMerchant}
                  title={canReviewMerchant ? undefined : "需商家审核权限"}
                  onClick={() => setGovModal({ merchant, action: "suspend" })}
                >
                  暂停
                </Button>
              </>
            )}
            {merchant.status === "SUSPENDED" && (
              <Button
                type="link"
                size="small"
                disabled={!canReviewMerchant}
                title={canReviewMerchant ? undefined : "需商家审核权限"}
                onClick={() => setGovModal({ merchant, action: "restore" })}
              >
                恢复经营
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  const loadError =
    isAutonomous &&
    merchantsQuery.error &&
    !isForbiddenQueryError(merchantsQuery.error)
      ? merchantsQuery.error
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">商家管理</h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            管理平台入驻主体准入核验、卖家身份治理与经营状态管控
          </p>
        </div>
        <Button
          type="primary"
          icon={<FilterOutlined />}
          onClick={() => setTab("待审核")}
        >
          待审核商家（{authoritativePending}）
        </Button>
      </div>

      {Boolean(loadError) && (
        <Alert
          type="error"
          showIcon
          title="商家档案列表读取失败"
          description={
            loadError instanceof Error ? loadError.message : "请稍后重试"
          }
          action={
            <Button size="small" onClick={() => void merchantsQuery.refetch()}>
              重新加载
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Card size="small" className="border-line shadow-card">
          <Statistic
            title="入驻商家数"
            value={authoritativeTotal}
            suffix={
              hasMoreMerchants ? (
                <span className="ml-1 text-caption text-ink-muted">
                  已加载 {merchants.length}
                </span>
              ) : undefined
            }
          />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic
            title="营业中"
            value={authoritativeActive}
            suffix={
              <span className="ml-1.5 text-caption text-ink-muted">
                占比{" "}
                {authoritativeTotal
                  ? `${((authoritativeActive / authoritativeTotal) * 100).toFixed(1)}%`
                  : "0%"}
              </span>
            }
          />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic title="待审核" value={authoritativePending} />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic
            title="已暂停 / 已驳回"
            value={authoritativeSuspended + rejected}
            suffix={
              <span className="ml-1.5 text-caption text-status-danger">
                暂停 {authoritativeSuspended} · 驳回 {rejected}
              </span>
            }
          />
        </Card>
      </div>

      <ConsoleTableCard<Merchant>
        header={
          <Tabs
            activeKey={tab}
            onChange={setTab}
            className="-mb-px"
            items={[
              { key: "全部商家", label: `全部商家 (${merchants.length})` },
              { key: "待审核", label: `待审核 (${pending})` },
              { key: "营业中", label: `营业中 (${active})` },
              { key: "已暂停", label: `已暂停 (${suspended})` },
              { key: "已驳回", label: `已驳回 (${rejected})` },
            ]}
          />
        }
        toolbar={
          <>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索店铺名称、商家编号、联系电话或经营类目"
              className="w-72 sm:w-88"
            />
            <Select
              value={categoryFilter}
              onChange={setCategoryFilter}
              aria-label="按经营类目筛选"
              className="w-44"
              options={[
                { label: "全部类目", value: "全部类目" },
                ...categories.map((cat) => ({ label: cat, value: cat })),
              ]}
            />
          </>
        }
        banner={
          autoSearchLimitReached ? (
            <Alert
              type="info"
              showIcon
              title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多商家可继续加载`}
              action={
                <Button
                  size="small"
                  loading={loadingMoreMerchants}
                  onClick={() => void handleLoadMore?.()}
                >
                  继续加载
                </Button>
              }
            />
          ) : undefined
        }
        columns={columns}
        dataSource={visible}
        rowKey="id"
        loading={
          (isAutonomous && merchantsQuery.isPending) || autoSearchingMerchants
        }
        hasMore={hasMoreMerchants}
        loadingMore={loadingMoreMerchants}
        onLoadMore={handleLoadMore}
        loadMoreText="加载更多商家"
        emptyTitle="没有找到匹配的商家主体"
      />

      <MerchantDetailDrawer
        detailMerchant={detailMerchant}
        canReviewMerchant={canReviewMerchant}
        canReadOrders={canDisplayGmv}
        onClose={() => setDetailMerchantId(null)}
        onOpenReview={setReviewTarget}
        onOpenGovernance={(merchant, action) =>
          setGovModal({ merchant, action })
        }
      />

      {reviewTarget && (
        <MerchantReviewDrawer
          key={reviewTarget.id}
          merchant={reviewTarget}
          liveUserId={liveUserId}
          allowedSellerTypes={allowedSellerTypes}
          isSelfMerchant={isSelfMerchant(reviewTarget)}
          onClose={() => setReviewTarget(null)}
          onMerchantUpdated={onMerchantUpdated}
          onNotify={onNotify}
        />
      )}

      {govModal && (
        <MerchantGovernanceDrawer
          key={`${govModal.action}:${govModal.merchant.id}`}
          merchant={govModal.merchant}
          action={govModal.action}
          liveUserId={liveUserId}
          allowedSellerTypes={allowedSellerTypes}
          isSelfMerchant={isSelfMerchant(govModal.merchant)}
          onClose={() => setGovModal(null)}
          onMerchantUpdated={onMerchantUpdated}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
