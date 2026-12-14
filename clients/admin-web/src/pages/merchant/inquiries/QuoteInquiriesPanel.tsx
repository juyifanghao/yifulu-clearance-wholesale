import { SearchOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Col,
  Input,
  Row,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { CopyId } from "../../../components/primitives";
import { formatMoneyFromCents, formatMoneyYuan } from "../../../domain/money";
import type { Product, Quote, ToastMessage } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/queryError";
import { InquiryReplyDrawer } from "./InquiryReplyDrawer";
import { type InquiryTab, quoteStatusTone } from "./inquiryHelpers";

const QUOTE_TONE_COLOR: Readonly<
  Record<string, "warning" | "success" | "processing" | "default">
> = {
  orange: "warning",
  green: "success",
  blue: "processing",
  gray: "default",
};

export interface QuoteInquiriesPanelProps {
  liveUserId?: string;
  merchantId?: string;
  tab: InquiryTab;
  query: string;
  expiringOnly?: boolean;
  loading: boolean;
  totalQuotes?: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  error?: QueryErrorInfo | null;
  hideCountsForEmptyError?: boolean;
  counts: Record<InquiryTab, number>;
  resolvedQuotes?: ReadonlyArray<Quote>;
  expiringSoon: number;
  filtered: ReadonlyArray<Quote>;
  selected: Quote | null;
  quoteProduct: Product | null;
  canReply: boolean;
  isMerchantActive?: boolean;
  onTabChange: (tab: InquiryTab) => void;
  onSelectExpiringSoon?: () => void;
  onClearExpiringOnly?: () => void;
  onQueryChange: (query: string) => void;
  onSelectQuote: (id: string | null) => void;
  onQuoteChange: (quote: Quote) => void;
  onOpenOrder?: (orderId: string) => void;
  onReload?: () => Promise<void> | void;
  onLoadMore?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function QuoteInquiriesPanel({
  liveUserId,
  merchantId,
  tab,
  query,
  expiringOnly = false,
  loading,
  totalQuotes,
  hasMore = false,
  loadingMore = false,
  error = null,
  hideCountsForEmptyError,
  counts,
  resolvedQuotes,
  expiringSoon,
  filtered,
  selected,
  quoteProduct,
  canReply,
  isMerchantActive = true,
  onTabChange,
  onSelectExpiringSoon,
  onClearExpiringOnly,
  onQueryChange,
  onSelectQuote,
  onQuoteChange,
  onOpenOrder,
  onReload,
  onLoadMore,
  onNotify,
}: QuoteInquiriesPanelProps) {
  const loadedCount =
    totalQuotes ??
    resolvedQuotes?.length ??
    counts.WAIT + counts.QUOTED + counts.DEAL + counts.CLOSED;
  const isEmptyError =
    hideCountsForEmptyError ?? Boolean(error && loadedCount === 0);
  const consumedCount = resolvedQuotes
    ? resolvedQuotes.filter((q) => q.status === "已下单成交").length
    : 0;
  const acceptedPendingCount = resolvedQuotes
    ? resolvedQuotes.filter(
        (q) => q.status === "已接受 · 待下单" || q.status === "已接受",
      ).length
    : 0;
  const columns: TableProps<Quote>["columns"] = [
    {
      title: "询价编号",
      key: "id",
      width: 112,
      render: (_, quote) => <CopyId id={quote.id} />,
    },
    {
      title: "采购客户",
      dataIndex: "buyer",
      key: "buyer",
      width: 120,
      render: (buyer: string) => (
        <span className="text-dense font-medium text-ink-primary">{buyer}</span>
      ),
    },
    {
      title: "商品与议价留言",
      key: "product",
      width: 220,
      render: (_, quote) => (
        <div className="max-w-[210px] space-y-0.5">
          <div className="truncate text-dense font-semibold text-ink-primary">
            {quote.product}
          </div>
          <div
            className="line-clamp-2 break-all whitespace-normal text-caption text-ink-muted"
            title={quote.message || "客户申请批量专享价"}
          >
            {quote.message || "客户申请批量专享价"}
          </div>
        </div>
      ),
    },
    {
      title: "采购数量",
      key: "quantity",
      width: 88,
      render: (_, quote) => (
        <strong className="text-dense text-ink-primary">
          {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
        </strong>
      ),
    },
    {
      title: !expiringOnly && tab === "WAIT" ? "期望单价" : "已报单价",
      key: "target",
      width: 116,
      render: (_, quote) => {
        const totalDisplay =
          typeof quote.goodsTotalCents === "number" && quote.goodsTotalCents > 0
            ? formatMoneyFromCents(quote.goodsTotalCents)
            : formatMoneyYuan(quote.target * quote.quantity);
        return (
          <div className="space-y-0.5">
            <strong className="text-console font-semibold text-ink-primary">
              {quote.target > 0 ? formatMoneyYuan(quote.target) : "待议价"}
            </strong>
            {quote.target > 0 && (
              <div className="text-caption text-ink-muted">
                合计 {totalDisplay}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "状态",
      key: "status",
      width: 132,
      render: (_, quote) => {
        const tone = quoteStatusTone(quote.status);
        return (
          <div className="space-y-0.5">
            <Tag color={QUOTE_TONE_COLOR[tone] ?? "default"} className="m-0">
              {quote.status}
            </Tag>
            {quote.status === "已下单成交" && quote.orderId && (
              <div className="text-caption text-ink-muted">
                订单 <CopyId id={quote.orderId} len={6} />
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "时间 / 截止",
      key: "time",
      width: 132,
      render: (_, quote) => (
        <div className="space-y-0.5 text-caption">
          <div className="text-ink-secondary">
            {quote.createdAt ?? "近期提交"}
          </div>
          {quote.expires && quote.expires !== "—" && (
            <div className="text-ink-muted">截止 {quote.expires}</div>
          )}
        </div>
      ),
    },
    {
      title: "操作",
      key: "action",
      width: 96,
      fixed: "right",
      render: (_, quote) => (
        <Button
          size="small"
          type={
            quote.status === "待回复" && canReply && isMerchantActive
              ? "primary"
              : "default"
          }
          onClick={(event) => {
            event.stopPropagation();
            onSelectQuote(quote.id);
          }}
        >
          {quote.status === "待回复"
            ? canReply && isMerchantActive
              ? "去报价"
              : "查看报价"
            : quote.status === "已报价" && canReply && isMerchantActive
              ? "改报 / 详情"
              : "查看报价"}
        </Button>
      ),
    },
  ];

  const kpis: Array<{
    key: string;
    label: string;
    value: string | number;
    caption?: string;
    active: boolean;
    highlight?: boolean;
    onClick: () => void;
  }> = [
    {
      key: "WAIT",
      label: "待报价询盘",
      value: isEmptyError ? "—" : counts.WAIT,
      active: !expiringOnly && tab === "WAIT",
      highlight: !isEmptyError && counts.WAIT > 0,
      onClick: () => onTabChange("WAIT"),
    },
    {
      key: "QUOTED",
      label: "已报价待确认",
      value: isEmptyError ? "—" : counts.QUOTED,
      active: !expiringOnly && tab === "QUOTED",
      onClick: () => onTabChange("QUOTED"),
    },
    {
      key: "DEAL",
      label: "已接受 / 已成交",
      value: isEmptyError ? "—" : counts.DEAL,
      caption:
        !isEmptyError && counts.DEAL > 0 && resolvedQuotes
          ? `已下单 ${consumedCount} · 待下单 ${acceptedPendingCount}`
          : undefined,
      active: !expiringOnly && tab === "DEAL",
      onClick: () => onTabChange("DEAL"),
    },
    {
      key: "EXPIRING",
      label: "48小时内临期",
      value: isEmptyError ? "—" : expiringSoon,
      active: expiringOnly,
      highlight: !isEmptyError && expiringSoon > 0,
      onClick: () => {
        if (onSelectExpiringSoon) {
          onSelectExpiringSoon();
        } else {
          onTabChange("QUOTED");
        }
      },
    },
  ];

  return (
    <div className="space-y-4">
      <Row gutter={[12, 12]}>
        {kpis.map((item) => (
          <Col xs={12} sm={6} key={item.key}>
            <Card
              size="small"
              hoverable
              onClick={item.onClick}
              className={
                item.active
                  ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                  : "border-line bg-surface shadow-card"
              }
            >
              <Statistic
                title={
                  <span className="text-caption text-ink-secondary">
                    {item.label}
                  </span>
                }
                value={item.value}
                styles={{
                  content: {
                    color: item.highlight ? "#ff5000" : undefined,
                    fontSize: 22,
                    fontWeight: 700,
                  },
                }}
              />
              {item.caption && (
                <div className="mt-0.5 text-2xs text-ink-muted">
                  {item.caption}
                </div>
              )}
            </Card>
          </Col>
        ))}
      </Row>

      <ConsoleTableCard<Quote>
        header={
          <Tabs
            activeKey={tab}
            onChange={(key) => onTabChange(key as InquiryTab)}
            className="mb-0"
            items={[
              {
                key: "WAIT",
                label: `待报价 (${isEmptyError ? "—" : counts.WAIT})`,
              },
              {
                key: "QUOTED",
                label: `已报价 (${isEmptyError ? "—" : counts.QUOTED})`,
              },
              {
                key: "DEAL",
                label: `已接受 / 已成交 (${isEmptyError ? "—" : counts.DEAL})`,
              },
              {
                key: "CLOSED",
                label: `已关闭 (${isEmptyError ? "—" : counts.CLOSED})`,
              },
            ]}
          />
        }
        toolbar={
          <>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="实时搜索询价单号 / 采购客户 / 商品 / 议价留言"
              aria-label="搜索询价"
              className="w-80"
            />
            {query && (
              <Button size="small" onClick={() => onQueryChange("")}>
                清空搜索
              </Button>
            )}
            {expiringOnly && (
              <Tag color="warning" className="m-0 inline-flex items-center gap-1.5 py-0.5">
                <span>已筛选：48小时内临期 ({filtered.length})</span>
                {onClearExpiringOnly && (
                  <Button
                    type="link"
                    size="small"
                    className="h-auto p-0 text-xs"
                    onClick={onClearExpiringOnly}
                  >
                    清除临期筛选
                  </Button>
                )}
              </Tag>
            )}
          </>
        }
        error={
          error
            ? {
                title: "读取清仓议价单失败",
                message: error.message,
                retryText: "重试",
                onRetry: onReload ? () => void onReload() : undefined,
              }
            : null
        }
        columns={columns}
        dataSource={isEmptyError ? [] : filtered}
        rowKey="id"
        loading={loading}
        scroll={{ x: 980 }}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        loadedSummary={`已加载 ${loadedCount} 条议价单（当前筛选 ${filtered.length} 条）`}
        loadMoreText="加载更多议价单"
        emptyTitle={
          expiringOnly ? "当前没有 48 小时内临期的询盘" : "当前没有匹配的询盘"
        }
        emptyDescription={
          expiringOnly
            ? "点击「清除临期筛选」或切换状态标签查看全部询盘"
            : "切换状态标签或修改搜索词查看历史询盘"
        }
      />

      {selected && quoteProduct && (
        <InquiryReplyDrawer
          key={`${selected.id}-${selected.status}-${selected.version ?? 0}`}
          liveUserId={liveUserId}
          merchantId={merchantId}
          quote={selected}
          product={quoteProduct}
          canReply={canReply}
          isMerchantActive={isMerchantActive}
          onChange={(quote) => {
            onQuoteChange(quote);
            if (quote.status === "已报价") {
              onTabChange("QUOTED");
            } else if (quote.status === "已撤回") {
              onTabChange("CLOSED");
            }
          }}
          onOpenOrder={onOpenOrder}
          onNotify={onNotify}
          onClose={() => onSelectQuote(null)}
        />
      )}
    </div>
  );
}
