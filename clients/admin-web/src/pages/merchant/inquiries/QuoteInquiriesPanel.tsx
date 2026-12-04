import { CopyId, EmptyState, Icon } from "../../../components/ui";
import type { Product, Quote, ToastMessage } from "../../../types";
import {
  SupplierKpiStrip,
  SupplierTableSkeleton,
  SupplierTabs,
  price,
} from "../shared";
import { InquiryReplyDrawer } from "./InquiryReplyDrawer";
import { type InquiryTab, quoteStatusTone } from "./inquiryHelpers";

export interface QuoteInquiriesPanelProps {
  tab: InquiryTab;
  query: string;
  loading: boolean;
  counts: Record<InquiryTab, number>;
  expiringSoon: number;
  filtered: Quote[];
  selected: Quote | null;
  quoteProduct: Product | null;
  canReply: boolean;
  onTabChange: (tab: InquiryTab) => void;
  onQueryChange: (query: string) => void;
  onSelectQuote: (id: string | null) => void;
  onQuoteChange: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function QuoteInquiriesPanel({
  tab,
  query,
  loading,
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
  onNotify,
}: QuoteInquiriesPanelProps) {
  return (
    <>
      <SupplierKpiStrip
        className="inquiry-kpis"
        items={[
          {
            label: "待报价询盘",
            value: counts.WAIT,
            dot: counts.WAIT > 0 ? "orange" : "gray",
            active: tab === "WAIT",
            onClick: () => onTabChange("WAIT"),
          },
          {
            label: "已报价待确认",
            value: counts.QUOTED,
            dot: "green",
            active: tab === "QUOTED",
            onClick: () => onTabChange("QUOTED"),
          },
          {
            label: "议价已成交",
            value: counts.DEAL,
            dot: "blue",
            active: tab === "DEAL",
            onClick: () => onTabChange("DEAL"),
          },
          {
            label: "48小时内临期",
            value: expiringSoon,
            dot: expiringSoon > 0 ? "red" : "gray",
            onClick: () => onTabChange(counts.WAIT > 0 ? "WAIT" : "QUOTED"),
          },
        ]}
      />
      <div className="inquiry-workspace">
        <section className="supplier-table-card inquiry-table-card">
          <SupplierTabs
            value={tab}
            onChange={onTabChange}
            items={[
              { value: "WAIT", label: "待报价", count: counts.WAIT },
              { value: "QUOTED", label: "已报价", count: counts.QUOTED },
              { value: "DEAL", label: "已成交", count: counts.DEAL },
              { value: "CLOSED", label: "已关闭", count: counts.CLOSED },
            ]}
          />
          <div className="inquiry-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="实时搜索询价单号 / 采购客户 / 商品 / 议价留言"
                aria-label="搜索询价"
              />
            </label>
            {query && (
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() => onQueryChange("")}
              >
                清空搜索
              </button>
            )}
          </div>
          {loading ? (
            <SupplierTableSkeleton rows={6} />
          ) : (
            <div className="supplier-table inquiry-table">
              <div className="supplier-table-head">
                <span>询价编号</span>
                <span>采购客户</span>
                <span>商品与议价留言</span>
                <span>采购数量</span>
                <span>{tab === "WAIT" ? "期望单价" : "报价单价"}</span>
                <span>状态</span>
                <span>时间 / 截止</span>
                <span>操作</span>
              </div>
              {filtered.map((quote) => (
                <div
                  className={`supplier-table-row ${
                    selected?.id === quote.id ? "is-selected" : ""
                  }`}
                  key={quote.id}
                  onClick={() => onSelectQuote(quote.id)}
                >
                  <span className="inquiry-id">
                    <CopyId id={quote.id} />
                  </span>
                  <span className="inquiry-buyer">{quote.buyer}</span>
                  <span className="inquiry-product">
                    <b>{quote.product}</b>
                    <small>{quote.message || "客户申请批量专享价"}</small>
                  </span>
                  <span>
                    <b>
                      {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
                    </b>
                  </span>
                  <span className="inquiry-price-col">
                    <b>{quote.target > 0 ? price(quote.target) : "待议价"}</b>
                    {quote.target > 0 && (
                      <small>合计 {price(quote.target * quote.quantity)}</small>
                    )}
                  </span>
                  <span>
                    <i
                      className={`supplier-status-pill tone-${quoteStatusTone(
                        quote.status,
                      )}`}
                    >
                      {quote.status}
                    </i>
                  </span>
                  <span>
                    <b>{quote.createdAt ?? "近期提交"}</b>
                    {quote.expires && quote.expires !== "—" && (
                      <small>截止 {quote.expires}</small>
                    )}
                  </span>
                  <span className="inquiry-row-action">
                    <button
                      type="button"
                      className={quote.status === "待回复" ? "is-primary" : ""}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectQuote(quote.id);
                      }}
                    >
                      {quote.status === "待回复" ? "去报价" : "查看报价"}
                    </button>
                  </span>
                </div>
              ))}
              {filtered.length === 0 && (
                <EmptyState
                  title="当前没有匹配的询盘"
                  desc="切换状态标签或修改搜索词查看历史询盘"
                />
              )}
            </div>
          )}
        </section>

        {selected && quoteProduct && (
          <InquiryReplyDrawer
            key={`${selected.id}-${selected.status}`}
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
    </>
  );
}
