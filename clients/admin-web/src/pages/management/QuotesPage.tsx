import { useState } from "react";
import type {
  Quote,
  ToastMessage,
} from "../../types";
import {
  Avatar,
  CopyId,
  Icon,
  PageTitle,
  StatusBadge,
  money,
} from "../../components/ui";

export function QuotesPage({
  quotes,
}: {
  quotes: Quote[];
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部询价");
  const visible = quotes.filter(
    (quote) => tab === "全部询价" || quote.status === tab,
  );
  return (
    <div className="list-page">
      <PageTitle title="询价与报价" />
      <div className="quote-banner">
        <div className="quote-banner-icon">
          <Icon name="clipboard" size={22} />
        </div>
        <div>
          <b>
            有 {quotes.filter((quote) => quote.status === "待回复").length}{" "}
            个询价等待回复
          </b>
          <span>建议及时给出明确阶梯报价，买家确认后可直接转采购订单。</span>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => setTab("待回复")}
        >
          查看待回复
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部询价", "待回复", "已报价", "已接受"].map((item) => (
            <button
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
              <span>{quote.quantity} 件</span>
              <span className="price-text">{money(quote.target)}</span>
              <span>
                <StatusBadge status={quote.status} />
              </span>
              <span className="muted-text">{quote.expires}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
