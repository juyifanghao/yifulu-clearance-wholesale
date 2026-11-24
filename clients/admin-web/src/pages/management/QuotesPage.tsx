import { useState } from "react";
import type { Quote, ToastMessage } from "../../types";
import {
  Avatar,
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  money,
} from "../../components/ui";

export function QuotesPage({
  quotes,
  hasMoreQuotes = false,
  loadingMoreQuotes = false,
  onLoadMoreQuotes,
}: {
  quotes: Quote[];
  hasMoreQuotes?: boolean;
  loadingMoreQuotes?: boolean;
  onLoadMoreQuotes?: () => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部询价");
  const [query, setQuery] = useState("");
  const visible = quotes.filter(
    (quote) =>
      (tab === "全部询价" || quote.status === tab) &&
      (!query ||
        `${quote.product}${quote.buyer}${quote.id}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  const pendingCount = quotes.filter(
    (quote) => quote.status === "待回复",
  ).length;

  return (
    <div className="list-page">
      <PageTitle title="询价与报价" />
      <div className="quote-banner">
        <div className="quote-banner-icon">
          <Icon name="clipboard" size={22} />
        </div>
        <div>
          <b>有 {pendingCount} 个采购询价等待回复</b>
          <span>给出明确专项报价后，采购方确认即可直接生成清仓订单。</span>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setTab("待回复")}
        >
          查看待回复
        </button>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索询价商品、采购方或询价单号"
          />
        </div>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部询价", "待回复", "已报价", "已接受"].map((item) => (
            <button
              type="button"
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}{" "}
              <em>
                {item === "全部询价"
                  ? quotes.length
                  : quotes.filter((q) => q.status === item).length}
              </em>
            </button>
          ))}
        </div>
        {visible.length === 0 ? (
          <EmptyState title="暂无匹配的询价记录" />
        ) : (
          <div className="data-table quotes-table">
            <div className="data-thead">
              <span>询价商品</span>
              <span>采购方</span>
              <span>意向数量</span>
              <span>目标单价</span>
              <span>状态</span>
              <span>有效期</span>
            </div>
            {visible.map((quote) => (
              <div className="data-tr" key={quote.id}>
                <span>
                  <b>{quote.product}</b>
                  <small>
                    <CopyId id={quote.id} />
                  </small>
                </span>
                <span className="buyer-cell">
                  <Avatar text={quote.buyer} />
                  {quote.buyer}
                </span>
                <span>
                  {quote.quantity} {quote.unit ?? "件"}
                </span>
                <span className="price-text">{money(quote.target)}</span>
                <span>
                  <StatusBadge status={quote.status} />
                </span>
                <span className="muted-text">{quote.expires}</span>
              </div>
            ))}
          </div>
        )}
        {hasMoreQuotes && onLoadMoreQuotes && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreQuotes}
              onClick={onLoadMoreQuotes}
            >
              {loadingMoreQuotes ? "正在加载…" : "加载更多询价"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
