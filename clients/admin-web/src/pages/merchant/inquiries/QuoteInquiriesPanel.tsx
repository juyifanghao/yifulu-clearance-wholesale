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
import { formatMoneyYuan } from "../../../domain/money";
import type { Product, Quote, ToastMessage } from "../../../types";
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
  loading: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  counts: Record<InquiryTab, number>;
  expiringSoon: number;
  filtered: ReadonlyArray<Quote>;
  selected: Quote | null;
  quoteProduct: Product | null;
  canReply: boolean;
  onTabChange: (tab: InquiryTab) => void;
  onQueryChange: (query: string) => void;
  onSelectQuote: (id: string | null) => void;
  onQuoteChange: (quote: Quote) => void;
  onLoadMore?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function QuoteInquiriesPanel({
  liveUserId,
  merchantId,
  tab,
  query,
  loading,
  hasMore = false,
  loadingMore = false,
  counts,
  expiringSoon,
  filtered,
  selected,
  quoteProduct,
  canReply,
  onTabChange,
  onQueryChange,
  onSelectQuote,
  onQuoteChange,
  onLoadMore,
  onNotify,
}: QuoteInquiriesPanelProps) {
  const columns: TableProps<Quote>["columns"] = [
    {
      title: "询价编号",
      key: "id",
      render: (_, quote) => <CopyId id={quote.id} />,
    },
    {
      title: "采购客户",
      dataIndex: "buyer",
      key: "buyer",
      render: (buyer: string) => (
        <span className="text-dense font-medium text-ink-primary">{buyer}</span>
      ),
    },
    {
      title: "商品与议价留言",
      key: "product",
      render: (_, quote) => (
        <div className="max-w-xs space-y-0.5">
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
      render: (_, quote) => (
        <strong className="text-dense text-ink-primary">
          {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
        </strong>
      ),
    },
    {
      title: tab === "WAIT" ? "期望单价" : "报价单价",
      key: "target",
      render: (_, quote) => (
        <div className="space-y-0.5">
          <strong className="text-console font-semibold text-ink-primary">
            {quote.target > 0 ? formatMoneyYuan(quote.target) : "待议价"}
          </strong>
          {quote.target > 0 && (
            <div className="text-caption text-ink-muted">
              合计 {formatMoneyYuan(quote.target * quote.quantity)}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "状态",
      key: "status",
      render: (_, quote) => {
        const tone = quoteStatusTone(quote.status);
        return (
          <Tag color={QUOTE_TONE_COLOR[tone] ?? "default"} className="m-0">
            {quote.status}
          </Tag>
        );
      },
    },
    {
      title: "时间 / 截止",
      key: "time",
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
      fixed: "right",
      render: (_, quote) => (
        <Button
          size="small"
          type={quote.status === "待回复" ? "primary" : "default"}
          onClick={(event) => {
            event.stopPropagation();
            onSelectQuote(quote.id);
          }}
        >
          {quote.status === "待回复" ? "去报价" : "查看报价"}
        </Button>
      ),
    },
  ];

  const kpis: Array<{
    key: string;
    label: string;
    value: number;
    active: boolean;
    highlight?: boolean;
    onClick: () => void;
  }> = [
    {
      key: "WAIT",
      label: "待报价询盘",
      value: counts.WAIT,
      active: tab === "WAIT",
      highlight: counts.WAIT > 0,
      onClick: () => onTabChange("WAIT"),
    },
    {
      key: "QUOTED",
      label: "已报价待确认",
      value: counts.QUOTED,
      active: tab === "QUOTED",
      onClick: () => onTabChange("QUOTED"),
    },
    {
      key: "DEAL",
      label: "议价已成交",
      value: counts.DEAL,
      active: tab === "DEAL",
      onClick: () => onTabChange("DEAL"),
    },
    {
      key: "EXPIRING",
      label: "48小时内临期",
      value: expiringSoon,
      active: false,
      highlight: expiringSoon > 0,
      onClick: () => onTabChange(counts.WAIT > 0 ? "WAIT" : "QUOTED"),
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
              { key: "WAIT", label: `待报价 (${counts.WAIT})` },
              { key: "QUOTED", label: `已报价 (${counts.QUOTED})` },
              { key: "DEAL", label: `已成交 (${counts.DEAL})` },
              { key: "CLOSED", label: `已关闭 (${counts.CLOSED})` },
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
          </>
        }
        columns={columns}
        dataSource={filtered}
        rowKey="id"
        loading={loading}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        emptyTitle="当前没有匹配的询盘"
        emptyDescription="切换状态标签或修改搜索词查看历史询盘"
      />

      {selected && quoteProduct && (
        <InquiryReplyDrawer
          key={`${selected.id}-${selected.status}`}
          liveUserId={liveUserId}
          merchantId={merchantId}
          quote={selected}
          product={quoteProduct}
          canReply={canReply}
          onChange={(quote) => {
            onQuoteChange(quote);
            if (quote.status === "已报价") onTabChange("QUOTED");
          }}
          onNotify={onNotify}
          onClose={() => onSelectQuote(null)}
        />
      )}
    </div>
  );
}
