import { useMemo, useState } from "react";
import { SafetyCertificateOutlined, SearchOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Input,
  Select,
  Statistic,
  Tabs,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/primitives";
import { Avatar } from "../../components/ui/StatusBadges";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  canSeeSection,
  hasAnyPermission,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { usePlatformAfterSalesQuery } from "../../queries/platform/platformAfterSalesQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type {
  AfterSalesItem,
  PlatformSection,
  ToastMessage,
} from "../../types";
import { money } from "../../utils/format";
import { AfterSalesDetailDrawer } from "./aftersales/AfterSalesDetailDrawer";
import {
  filterAfterSalesItems,
  summarizeAfterSalesItems,
} from "./aftersales/afterSalesListModel";

export function AfterSalesPage({
  isPlatform = true,
  items: propItems,
  access = ANONYMOUS_ACCESS,
  liveUserId,
  memberMerchantIds = [],
  hasMoreAfterSales: propHasMore,
  loadingMoreAfterSales: propLoadingMore,
  onLoadMoreAfterSales,
  onAfterSalesUpdated,
  onNavigate,
  onNotify,
}: {
  isPlatform?: boolean;
  items?: AfterSalesItem[];
  access?: AccessContext;
  liveUserId?: string;
  memberMerchantIds?: string[];
  hasMoreAfterSales?: boolean;
  loadingMoreAfterSales?: boolean;
  onLoadMoreAfterSales?: () => void;
  onAfterSalesUpdated?: (item: AfterSalesItem) => void;
  onNavigate?: (section: PlatformSection) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("全部类型");
  const [activeCase, setActiveCase] = useState<AfterSalesItem | null>(null);

  const isAutonomous = propItems === undefined;
  const canDecide = hasPermission(access, "platform.aftersales.decide");
  const canRequestPlatformRefund = hasPermission(
    access,
    "platform.payment.verify",
  );
  const canReadAfterSales =
    canReadWorkspaceResource(access, "afterSales") ||
    (isPlatform &&
      hasAnyPermission(access, [
        "platform.aftersales.decide",
        "platform.payment.verify",
      ]));
  const afterSalesQuery = usePlatformAfterSalesQuery(
    liveUserId,
    isAutonomous && canReadAfterSales,
  );

  const items = useMemo(
    () => propItems ?? flattenInfinitePages(afterSalesQuery.data?.pages),
    [propItems, afterSalesQuery.data?.pages],
  );

  const canGoFinance = canSeeSection("platform", "finance", access);

  const isSelfArbitration = (item: AfterSalesItem) =>
    Boolean(
      (liveUserId && item.ownerId === liveUserId) ||
        (item.merchantId && memberMerchantIds.includes(item.merchantId)),
    );

  const { pending, disputed, inProgress, resolved, totalAmount } = useMemo(
    () => summarizeAfterSalesItems(items),
    [items],
  );
  const visible = useMemo(
    () => filterAfterSalesItems(items, tab, typeFilter, query),
    [items, tab, typeFilter, query],
  );

  const hasMoreAfterSales = isAutonomous
    ? Boolean(afterSalesQuery.hasNextPage)
    : Boolean(propHasMore);
  const loadingMoreAfterSales = isAutonomous
    ? afterSalesQuery.isFetchingNextPage
    : Boolean(propLoadingMore);
  const handleLoadMore = isAutonomous
    ? () => void afterSalesQuery.fetchNextPage()
    : onLoadMoreAfterSales;

  const columns: TableProps<AfterSalesItem>["columns"] = [
    {
      title: "售后单与类型",
      key: "caseInfo",
      render: (_, item) => (
        <div>
          <CopyId id={item.id} />
          <div className="mt-0.5 text-caption text-ink-muted">
            {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
          </div>
        </div>
      ),
    },
    {
      title: "收货买家 / 订单",
      key: "buyer",
      render: (_, item) => (
        <div className="flex items-center gap-2">
          <Avatar text={item.buyer} />
          <div>
            <div className="text-console font-medium text-ink-primary">
              {item.buyer}
            </div>
            <div className="text-caption text-ink-muted">
              <CopyId id={item.order} />
            </div>
          </div>
        </div>
      ),
    },
    {
      title: "商品与退款额",
      key: "item",
      render: (_, item) => (
        <div>
          <div className="max-w-52 truncate text-console font-medium text-ink-primary">
            {item.item}
          </div>
          {item.amount != null && (
            <div className="text-caption font-semibold text-status-danger">
              申请退款：{money(item.amount)}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "申请原因",
      key: "reason",
      render: (_, item) => (
        <div className="max-w-56">
          <div className="text-console text-ink-secondary">{item.reason}</div>
          {item.decisionReason && (
            <div className="mt-0.5 truncate text-caption text-ink-muted">
              {item.rawState === "DISPUTED" ? "申诉说明：" : "裁决说明："}
              {item.decisionReason}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "状态",
      key: "status",
      render: (_, item) => (
        <ConsoleStatusTag
          domain="afterSales"
          code={item.rawState}
          labelOverride={item.status}
        />
      ),
    },
    {
      title: "申请时间",
      dataIndex: "time",
      key: "time",
      render: (time: string) => (
        <span className="text-dense text-ink-muted">{time}</span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, item) =>
        isPlatform ? (
          <Button
            type="link"
            size="small"
            danger={item.rawState === "DISPUTED" && canDecide}
            onClick={() => setActiveCase(item)}
          >
            {item.rawState === "DISPUTED" && canDecide
              ? "仲裁裁决"
              : item.rawState === "APPROVED" && canRequestPlatformRefund
                ? "发起退款"
                : "查看工单"}
          </Button>
        ) : (
          <Button
            type="link"
            size="small"
            onClick={() => setActiveCase(item)}
          >
            查看详情
          </Button>
        ),
    },
  ];

  const loadError =
    isAutonomous &&
    afterSalesQuery.error &&
    !isForbiddenQueryError(afterSalesQuery.error)
      ? afterSalesQuery.error
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            {isPlatform ? "售后与纠纷仲裁" : "售后服务"}
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            核查买卖双方举证凭证、包裹交付链路与争议工单仲裁裁决
          </p>
        </div>
        {isPlatform && (
          <Button
            type="primary"
            icon={<SafetyCertificateOutlined />}
            onClick={() => setTab("平台介入")}
          >
            待仲裁争议（{disputed}）
          </Button>
        )}
      </div>

      {Boolean(loadError) && (
        <Alert
          type="error"
          showIcon
          title="售后工单读取失败"
          description={
            loadError instanceof Error ? loadError.message : "请稍后重试"
          }
          action={
            <Button size="small" onClick={() => void afterSalesQuery.refetch()}>
              重新加载
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Card size="small" className="border-line shadow-card">
          <Statistic title="待商家初审" value={pending} />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic
            title="平台介入待裁决"
            value={disputed}
            styles={{
              content: disputed > 0 ? { color: "#dc2626" } : undefined,
            }}
          />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic
            title="有效申请退款总额（不含已关闭）"
            value={totalAmount > 0 ? money(totalAmount) : "¥0"}
          />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic
            title="处理中 / 已完结"
            value={`${inProgress} / ${resolved}`}
          />
        </Card>
      </div>

      <ConsoleTableCard<AfterSalesItem>
        header={
          <Tabs
            activeKey={tab}
            onChange={setTab}
            className="-mb-px"
            items={[
              { key: "全部", label: `全部 (${items.length})` },
              { key: "待处理", label: `待处理 (${pending})` },
              { key: "平台介入", label: `平台介入 (${disputed})` },
              { key: "处理中", label: `处理中 (${inProgress})` },
              { key: "已处理", label: `已处理 (${resolved})` },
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
              placeholder="搜索售后单号、订单号、买家或商品名称"
              className="w-72 sm:w-88"
            />
            <Select
              value={typeFilter}
              onChange={setTypeFilter}
              aria-label="按售后类型筛选"
              className="w-40"
              options={[
                { label: "全部售后类型", value: "全部类型" },
                { label: "仅退款", value: "仅退款" },
                { label: "退货退款", value: "退货退款" },
              ]}
            />
          </>
        }
        columns={columns}
        dataSource={visible}
        rowKey="id"
        loading={isAutonomous && afterSalesQuery.isPending}
        hasMore={hasMoreAfterSales}
        loadingMore={loadingMoreAfterSales}
        onLoadMore={handleLoadMore}
        loadMoreText="加载更多售后工单"
        emptyTitle="暂无匹配的售后工单"
        emptyDescription="调整状态标签或搜索关键词后再试"
      />

      <AfterSalesDetailDrawer
        activeCase={activeCase}
        isPlatform={isPlatform}
        liveUserId={liveUserId}
        access={access}
        canDecide={canDecide}
        canRequestPlatformRefund={canRequestPlatformRefund}
        canGoFinance={canGoFinance}
        isSelfArbitration={isSelfArbitration}
        onActiveCaseChange={setActiveCase}
        onAfterSalesUpdated={onAfterSalesUpdated}
        onNavigate={onNavigate}
        onNotify={onNotify}
      />
    </div>
  );
}
