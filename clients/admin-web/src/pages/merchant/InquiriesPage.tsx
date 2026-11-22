import { useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { EmptyState, Icon } from "../../components/ui";
import { api } from "../../services/api";
import type { Product, Quote, ToastMessage } from "../../types";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  formatDateTimeInput,
  price,
} from "./shared";

type InquiryTab = "WAIT" | "QUOTED" | "DEAL" | "CLOSED";

const tabForQuote = (quote: Quote): InquiryTab => {
  if (quote.status === "待回复") return "WAIT";
  if (quote.status === "已报价") return "QUOTED";
  if (quote.status === "已接受") return "DEAL";
  return "CLOSED";
};

const quoteStatusTone = (status: Quote["status"]) => {
  if (status === "待回复") return "orange";
  if (status === "已报价") return "green";
  if (status === "已接受") return "blue";
  return "gray";
};

const quoteVisualProduct = (
  quote: Quote,
  products: Product[],
  merchantName?: string,
): Product => {
  const matched = products.find(
    (product) =>
      product.title.includes(quote.product) ||
      quote.product.includes(product.title),
  );
  if (matched) return matched;
  return {
    id: quote.id,
    title: quote.product,
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: quote.merchantId ?? "m-001",
    merchantName: merchantName || "当前商家",
    category: "工程材料",
    price: quote.target,
    stock: quote.quantity,
    sold: 0,
    updatedAt: "—",
    cover: "询",
    accent: "steel",
  };
};

const exportQuotes = (quotes: Quote[]) => {
  const rows = [
    ["询价编号", "采购企业", "商品", "数量", "期望单价", "状态", "报价截止"],
    ...quotes.map((quote) => [
      quote.id,
      quote.buyer,
      quote.product,
      String(quote.quantity),
      String(quote.target),
      quote.status,
      quote.expires,
    ]),
  ];
  const csv = rows
    .map((row) =>
      row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `供应商询价-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

export function InquiriesPage({
  quotes,
  products,
  permissions,
  merchantName,
  loading = false,
  onQuoteChange,
  onNotify,
}: {
  quotes: Quote[];
  products: Product[];
  permissions?: string[];
  merchantName?: string;
  loading?: boolean;
  onQuoteChange: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<InquiryTab>("WAIT");
  const [query, setQuery] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    quotes.find((quote) => quote.status === "待回复")?.id ?? quotes[0]?.id ?? null,
  );
  const canReply =
    !permissions ||
    permissions.includes("merchant.quote.reply");
  const counts = {
    WAIT: quotes.filter((quote) => quote.status === "待回复").length,
    QUOTED: quotes.filter((quote) => quote.status === "已报价").length,
    DEAL: quotes.filter((quote) => quote.status === "已接受").length,
    CLOSED: quotes.filter((quote) => quote.status === "已过期").length,
  };
  const filtered = quotes.filter((quote) => {
    if (tabForQuote(quote) !== tab) return false;
    if (
      committedQuery &&
      !`${quote.id}${quote.buyer}${quote.product}`.includes(committedQuery)
    )
      return false;
    return true;
  });
  const selected =
    quotes.find((quote) => quote.id === selectedId) ?? filtered[0] ?? null;
  const quoteProduct = useMemo(
    () =>
      selected ? quoteVisualProduct(selected, products, merchantName) : null,
    [selected, products, merchantName],
  );
  const expiringSoon = quotes.filter((quote) => {
    if (quote.status !== "已报价" && quote.status !== "待回复") return false;
    const end = new Date(quote.expires.replace(" ", "T")).getTime();
    const now = Date.now();
    return end > now && end - now <= 48 * 3600_000;
  }).length;

  return (
    <div className="supplier-list-page inquiries-page">
      <SupplierPageHeading
        title="询价与报价"
        description="集中回复客户需求，管理报价版本与有效期。"
        action={
          <button
            className="supplier-outline-button"
            onClick={() => exportQuotes(filtered)}
          >
            <Icon name="external" size={15} />
            导出询价记录
          </button>
        }
      />
      <SupplierKpiStrip
        className="inquiry-kpis"
        items={[
          {
            label: "待报价",
            value: counts.WAIT,
            helper: counts.WAIT ? "优先处理临近截止的询价" : "暂无待处理",
          },
          {
            label: "已报价待确认",
            value: counts.QUOTED,
            helper: "等待采购方确认",
          },
          {
            label: "本周报价成交",
            value: counts.DEAL,
            helper: "报价接受后进入订单履约",
          },
          {
            label: "即将过期报价",
            value: expiringSoon,
            helper: "48 小时内失效",
          },
        ]}
      />
      {api.isLive() && (
        <div className="supplier-api-gap-banner">
          <Icon name="alert" size={16} />
          <span>
            当前后端仅开放清仓商品议价询价；批发商品询价所需的商品、可供数量与预计发货 DTO
            尚未实现。本页不会把未持久化的字段伪装为报价成功。
          </span>
        </div>
      )}
      <div className="inquiry-workspace">
        <section className="supplier-table-card inquiry-table-card">
          <SupplierTabs
            value={tab}
            onChange={setTab}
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
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") setCommittedQuery(query.trim());
                }}
                placeholder="搜索询价编号 / 采购企业 / 商品"
                aria-label="搜索询价"
              />
            </label>
            <select
              value={tab}
              onChange={(event) => setTab(event.target.value as InquiryTab)}
              aria-label="询价状态"
            >
              <option value="WAIT">待报价</option>
              <option value="QUOTED">已报价</option>
              <option value="DEAL">已成交</option>
              <option value="CLOSED">已关闭</option>
            </select>
            <select
              defaultValue="全部时间"
              aria-label="提交时间"
              disabled
              title="询价接口暂未返回提交时间戳"
            >
              <option>全部时间</option>
            </select>
            <button
              className="supplier-primary-button"
              onClick={() => setCommittedQuery(query.trim())}
            >
              搜索
            </button>
          </div>
          {loading ? (
            <SupplierTableSkeleton rows={6} />
          ) : (
            <div className="supplier-table inquiry-table">
              <div className="supplier-table-head">
                <span>询价编号</span>
                <span>采购企业</span>
                <span>商品需求</span>
                <span>采购数量</span>
                <span>期望交付</span>
                <span>状态</span>
                <span>收到时间</span>
                <span>操作</span>
              </div>
              {filtered.map((quote) => (
                <div
                  className={`supplier-table-row ${
                    selected?.id === quote.id ? "is-selected" : ""
                  }`}
                  key={quote.id}
                  onClick={() => setSelectedId(quote.id)}
                >
                  <span className="inquiry-id">{quote.id}</span>
                  <span className="inquiry-buyer">{quote.buyer}</span>
                  <span className="inquiry-product">
                    <b>{quote.product}</b>
                    <small>{quote.message || "查看询价详情"}</small>
                  </span>
                  <span>
                    {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
                  </span>
                  <span>{quote.expectedDelivery ?? quote.expires}</span>
                  <span>
                    <i
                      className={`supplier-status-pill tone-${quoteStatusTone(
                        quote.status,
                      )}`}
                    >
                      {quote.status}
                    </i>
                  </span>
                  <span>{quote.createdAt ?? quote.expires}</span>
                  <span className="inquiry-row-action">
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedId(quote.id);
                      }}
                    >
                      {quote.status === "待回复" ? "去报价" : "查看报价"}
                    </button>
                  </span>
                </div>
              ))}
              {filtered.length === 0 && (
                <EmptyState
                  title="当前没有匹配的询价"
                  desc="切换状态或调整关键词后再试"
                />
              )}
            </div>
          )}
        </section>
        {selected && quoteProduct ? (
          <InquiryReply
            key={`${selected.id}-${selected.status}`}
            quote={selected}
            product={quoteProduct}
            canReply={canReply}
            onChange={(quote) => {
              onQuoteChange(quote);
              if (quote.status === "已报价") setTab("QUOTED");
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        ) : (
          <aside className="supplier-drawer inquiry-empty-drawer">
            <EmptyState
              title="选择一条询价"
              desc="在左侧列表选择询价后查看详情和报价操作"
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function InquiryReply({
  quote,
  product,
  canReply,
  onChange,
  onNotify,
  onClose,
}: {
  quote: Quote;
  product: Product;
  canReply: boolean;
  onChange: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const [unitPrice, setUnitPrice] = useState(String(quote.target || ""));
  const [expiresAt, setExpiresAt] = useState(() => {
    const parsed = new Date(quote.expires.replace(" ", "T"));
    const maximum = Date.now() + 7 * 86400_000 - 60_000;
    if (
      !Number.isNaN(parsed.getTime()) &&
      parsed.getTime() > Date.now() &&
      parsed.getTime() <= maximum
    ) {
      return formatDateTimeInput(parsed);
    }
    return formatDateTimeInput(new Date(Math.min(maximum, Date.now() + 3 * 86400_000)));
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const readonly = quote.status !== "待回复";
  const total = Math.max(0, Number(unitPrice) || 0) * quote.quantity;

  useEffect(() => {
    if (!canReply) setError("当前账号没有报价权限");
  }, [canReply]);

  const submit = async () => {
    if (!canReply) {
      setError("当前账号没有报价权限");
      return;
    }
    const amount = Number(unitPrice);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("请填写有效的含税单价");
      return;
    }
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError("报价有效期必须晚于当前时间");
      return;
    }
    if (expiry.getTime() > Date.now() + 7 * 86400_000) {
      setError("报价有效期不能超过 7 天");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const updated = await api.issueQuote(quote, {
        unitPrice: amount,
        expiresAt: expiry.toISOString(),
      });
      onChange(updated);
      onNotify("报价已提交，等待采购方确认", "success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "报价提交失败，请重试");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SupplierDrawer
      title={readonly ? "报价详情" : "回复询价"}
      subtitle={`${quote.id} · ${quote.buyer}`}
      onClose={onClose}
      className="inquiry-reply-drawer"
    >
      <div className="inquiry-reply-scroll">
        <div className="inquiry-product-summary">
          <MerchantProductVisual product={product} />
          <div>
            <b>{quote.product}</b>
            <span>{product.specs || product.category}</span>
            <small>
              需求量 {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
            </small>
          </div>
          <i
            className={`supplier-status-pill tone-${quoteStatusTone(
              quote.status,
            )}`}
          >
            {quote.status}
          </i>
        </div>
        <div className="inquiry-meta-grid">
          <label>
            <span>期望交付</span>
            <input value={quote.expectedDelivery ?? "待确认"} readOnly />
          </label>
          <label>
            <span>收货地区</span>
            <input value={quote.region ?? "待确认"} readOnly />
          </label>
        </div>
        {quote.message && (
          <div className="inquiry-message">
            <Icon name="inquiry" size={16} />
            <span>{quote.message}</span>
          </div>
        )}
        <div className="inquiry-form-section">
          <h3>报价内容</h3>
          <label className="supplier-form-field">
            <span>
              含税单价（元/{quote.unit ?? "件"}） <em>*</em>
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={unitPrice}
                inputMode="decimal"
                readOnly={readonly}
                onChange={(event) => setUnitPrice(event.target.value)}
                placeholder="请输入含税单价"
              />
            </div>
          </label>
          <div className="supplier-form-grid-2">
            <label className="supplier-form-field">
              <span>可供数量</span>
              <div className="supplier-suffix-input">
                <input
                  value={quote.quantity}
                  readOnly
                  aria-label="可供数量"
                />
                <i>{quote.unit ?? "件"}</i>
              </div>
              <small className="supplier-field-gap">接口暂未提供可供数量字段</small>
            </label>
            <label className="supplier-form-field">
              <span>预计发货</span>
              <input
                value={quote.expectedDelivery ?? "3天内"}
                readOnly
                aria-label="预计发货"
              />
              <small className="supplier-field-gap">接口暂未提供交期字段</small>
            </label>
          </div>
          <label className="supplier-form-field">
            <span>运费</span>
            <input value="单独核算（当前报价不含运费）" readOnly />
          </label>
          <label className="supplier-form-field">
            <span>
              报价有效期 <em>*</em>
            </span>
            <input
              type="datetime-local"
              value={expiresAt}
              readOnly={readonly}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
            <small>服务端限制为未来 7 天内有效</small>
          </label>
          <div className="inquiry-estimate">
            <span>预计货品金额</span>
            <b>{price(total)}</b>
          </div>
        </div>
        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
        <div className="supplier-readonly-note">
          <Icon name="shield" size={16} />
          <span>
            提交后生成正式报价版本并绑定当前商品披露版本。采购方确认报价后仍需完成库存与交付确认，才可进入下单。
          </span>
        </div>
      </div>
      <div className="supplier-drawer-footer inquiry-footer">
        {readonly ? (
          <button className="supplier-outline-button" onClick={onClose}>
            关闭
          </button>
        ) : (
          <>
            <button
              className="supplier-outline-button"
              disabled
              title="后端暂无报价草稿命令"
              onClick={() => onNotify("后端暂无报价草稿命令", "warning")}
            >
              保存草稿
            </button>
            <button
              className="supplier-primary-button"
              disabled={busy || !canReply}
              onClick={() => void submit()}
            >
              {busy ? "提交中…" : "提交报价"}
            </button>
          </>
        )}
      </div>
    </SupplierDrawer>
  );
}
