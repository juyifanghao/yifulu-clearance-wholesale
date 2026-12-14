import { useMemo, useState } from "react";
import { SearchOutlined } from "@ant-design/icons";
import { Alert, Button, Input, Tabs, Tag, type TableProps } from "antd";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/primitives";
import { Avatar } from "../../components/ui/StatusBadges";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  type AccessContext,
} from "../../domain/accessControl";
import { resolveMerchantQuoteStatus } from "../../domain/clearanceValidity";
import { useExpiryClock } from "../../hooks/useExpiryClock";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { usePlatformQuotesQuery } from "../../queries/platform/platformOrdersQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type { Quote, ToastMessage } from "../../types";
import { money } from "../../utils/format";

const isClosedQuoteStatus = (status: Quote["status"]) =>
  status === "已过期" || status === "已失效" || status === "已撤回";

const isAcceptedOrConsumedQuoteStatus = (status: Quote["status"]) =>
  status === "已接受" ||
  status === "已接受 · 待下单" ||
  status === "已下单成交";

const QUOTE_TAG_COLOR: Readonly<Record<string, string>> = {
  待回复: "warning",
  已报价: "processing",
  已接受: "success",
  "已接受 · 待下单": "processing",
  已下单成交: "success",
  已过期: "default",
  已失效: "default",
  已撤回: "default",
};

export function QuotesPage({
  quotes: propQuotes,
  liveUserId,
  access = ANONYMOUS_ACCESS,
  hasMoreQuotes: propHasMore,
  loadingMoreQuotes: propLoadingMore,
  onLoadMoreQuotes,
}: {
  quotes?: Quote[];
  liveUserId?: string;
  access?: AccessContext;
  hasMoreQuotes?: boolean;
  loadingMoreQuotes?: boolean;
  onLoadMoreQuotes?: () => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部询价");
  const [query, setQuery] = useState("");

  const isAutonomous = propQuotes === undefined;
  const canReadQuotes = canReadWorkspaceResource(access, "quotes");
  const quotesQuery = usePlatformQuotesQuery(
    liveUserId,
    isAutonomous && canReadQuotes,
  );

  const quotes = useMemo(
    () => propQuotes ?? flattenInfinitePages(quotesQuery.data?.pages),
    [propQuotes, quotesQuery.data?.pages],
  );

  const quoteExpiryTimestamps = useMemo(
    () =>
      quotes.flatMap((quote) => {
        const status = resolveMerchantQuoteStatus(quote);
        return status === "待回复" ||
          status === "已报价" ||
          status === "已接受" ||
          status === "已接受 · 待下单"
          ? [quote.expiresAtIso, quote.lotExpiresAtIso]
          : [];
      }),
    [quotes],
  );
  const [quoteNowMs] = useExpiryClock(quoteExpiryTimestamps);

  const liveQuotes = useMemo(
    () =>
      quotes.map((quote) => ({
        ...quote,
        status: resolveMerchantQuoteStatus(quote, quoteNowMs),
      })),
    [quotes, quoteNowMs],
  );

  const visible = useMemo(
    () =>
      liveQuotes.filter(
        (quote) =>
          (tab === "全部询价" ||
            (tab === "已关闭"
              ? isClosedQuoteStatus(quote.status)
              : tab === "已接受"
                ? isAcceptedOrConsumedQuoteStatus(quote.status)
                : quote.status === tab)) &&
          (!query ||
            `${quote.product}${quote.buyer}${quote.id}`
              .toLowerCase()
              .includes(query.trim().toLowerCase())),
      ),
    [liveQuotes, tab, query],
  );

  const pendingCount = liveQuotes.filter((q) => q.status === "待回复").length;
  const issuedCount = liveQuotes.filter((q) => q.status === "已报价").length;
  const acceptedCount = liveQuotes.filter((q) =>
    isAcceptedOrConsumedQuoteStatus(q.status),
  ).length;
  const closedCount = liveQuotes.filter((q) =>
    isClosedQuoteStatus(q.status),
  ).length;

  const hasMoreQuotes = isAutonomous
    ? Boolean(quotesQuery.hasNextPage)
    : Boolean(propHasMore);
  const loadingMoreQuotes = isAutonomous
    ? quotesQuery.isFetchingNextPage
    : Boolean(propLoadingMore);
  const handleLoadMore = isAutonomous
    ? () => void quotesQuery.fetchNextPage()
    : onLoadMoreQuotes;

  const columns: TableProps<Quote>["columns"] = [
    {
      title: "询价商品",
      key: "product",
      render: (_, quote) => (
        <div>
          <div className="text-console font-semibold text-ink-primary">
            {quote.product}
          </div>
          <div className="mt-0.5 text-caption text-ink-muted">
            <CopyId id={quote.id} />
          </div>
        </div>
      ),
    },
    {
      title: "采购方",
      key: "buyer",
      render: (_, quote) => (
        <div className="flex items-center gap-2">
          <Avatar text={quote.buyer} />
          <span className="text-console text-ink-secondary">{quote.buyer}</span>
        </div>
      ),
    },
    {
      title: "意向数量",
      key: "quantity",
      align: "right",
      render: (_, quote) => (
        <span className="font-medium text-ink-primary">
          {quote.quantity} {quote.unit ?? "件"}
        </span>
      ),
    },
    {
      title: "目标单价",
      dataIndex: "target",
      key: "target",
      align: "right",
      render: (target: number) => (
        <strong className="font-semibold text-ink-primary">
          {money(target)}
        </strong>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      render: (status: Quote["status"]) => (
        <Tag color={QUOTE_TAG_COLOR[status] ?? "default"} className="m-0">
          {status}
        </Tag>
      ),
    },
    {
      title: "有效期",
      dataIndex: "expires",
      key: "expires",
      render: (expires: string) => (
        <span className="text-dense text-ink-muted">{expires}</span>
      ),
    },
  ];

  const loadError =
    isAutonomous &&
    quotesQuery.error &&
    !isForbiddenQueryError(quotesQuery.error)
      ? quotesQuery.error
      : null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="m-0 text-xl font-bold text-ink-primary">询价与报价</h1>
        <p className="mt-0.5 mb-0 text-dense text-ink-muted">
          监管清仓批次买家询盘议价、商家正式报价签发与时效状态
        </p>
      </div>

      {Boolean(loadError) && (
        <Alert
          type="error"
          showIcon
          title="询价记录读取失败"
          description={
            loadError instanceof Error ? loadError.message : "请稍后重试"
          }
          action={
            <Button size="small" onClick={() => void quotesQuery.refetch()}>
              重新加载
            </Button>
          }
        />
      )}

      {pendingCount > 0 && (
        <Alert
          type="warning"
          showIcon
          title={`当前有 ${pendingCount} 笔询价待商家报价`}
        />
      )}

      <ConsoleTableCard<Quote>
        header={
          <Tabs
            activeKey={tab}
            onChange={setTab}
            className="-mb-px"
            items={[
              { key: "全部询价", label: `全部询价 (${liveQuotes.length})` },
              { key: "待回复", label: `待回复 (${pendingCount})` },
              { key: "已报价", label: `已报价 (${issuedCount})` },
              { key: "已接受", label: `已接受 (${acceptedCount})` },
              { key: "已关闭", label: `已关闭 (${closedCount})` },
            ]}
          />
        }
        toolbar={
          <Input
            allowClear
            prefix={<SearchOutlined className="text-ink-placeholder" />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索询价商品、采购方或询价单号"
            className="w-72 sm:w-88"
          />
        }
        columns={columns}
        dataSource={visible}
        rowKey="id"
        loading={isAutonomous && quotesQuery.isPending}
        hasMore={hasMoreQuotes}
        loadingMore={loadingMoreQuotes}
        onLoadMore={handleLoadMore}
        loadMoreText="加载更多询价"
        emptyTitle="暂无匹配的询价记录"
      />
    </div>
  );
}
