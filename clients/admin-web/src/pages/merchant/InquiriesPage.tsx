import { useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  CopyId,
  EmptyState,
  Icon,
  formatCategory,
  shortCode,
} from "../../components/ui";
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

const VALIDITY_PRESETS: Array<{ label: string; hours: number }> = [
  { label: "24小时", hours: 24 },
  { label: "3天", hours: 72 },
  { label: "7天", hours: 168 },
];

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
      product.id === quote.lotId ||
      product.title.includes(quote.product) ||
      quote.product.includes(product.title),
  );
  if (matched) return matched;
  return {
    id: quote.id,
    title: quote.product,
    mode: "clearance",
    status: "PUBLISHED",
    merchantId: quote.merchantId ?? "m-001",
    merchantName: merchantName || "当前商家",
    category: "清仓物资",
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
    ["询价编号", "采购客户", "商品", "数量", "期望/报价单价", "状态", "截止时间"],
    ...quotes.map((quote) => [
      quote.id,
      quote.buyer,
      quote.product,
      String(quote.quantity),
      quote.target > 0 ? quote.target.toFixed(2) : "待议价",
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
  link.download = `客户询盘-${new Date().toISOString().slice(0, 10)}.csv`;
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
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const canReply =
    !permissions || permissions.includes("merchant.quote.reply");

  const counts = {
    WAIT: quotes.filter((quote) => quote.status === "待回复").length,
    QUOTED: quotes.filter((quote) => quote.status === "已报价").length,
    DEAL: quotes.filter((quote) => quote.status === "已接受").length,
    CLOSED: quotes.filter((quote) => quote.status === "已过期").length,
  };

  const filtered = quotes.filter((quote) => {
    if (tabForQuote(quote) !== tab) return false;
    if (
      query &&
      !`${quote.id}${quote.buyer}${quote.product}${quote.message ?? ""}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const selected = selectedId
    ? (quotes.find((quote) => quote.id === selectedId) ?? null)
    : null;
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
        title="客户询盘与报价"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            onClick={() => exportQuotes(filtered)}
          >
            <Icon name="download" size={15} />
            导出询盘 CSV
          </button>
        }
      />
      <SupplierKpiStrip
        className="inquiry-kpis"
        items={[
          {
            label: "待报价询盘",
            value: counts.WAIT,
            dot: counts.WAIT > 0 ? "orange" : "gray",
            helper: counts.WAIT ? "点击优先回复议价" : "暂无待回复询盘",
            active: tab === "WAIT",
            onClick: () => setTab("WAIT"),
          },
          {
            label: "已报价待确认",
            value: counts.QUOTED,
            dot: "green",
            helper: "等待买家接受下单",
            active: tab === "QUOTED",
            onClick: () => setTab("QUOTED"),
          },
          {
            label: "议价已成交",
            value: counts.DEAL,
            dot: "blue",
            helper: "已锁定专属成交价",
            active: tab === "DEAL",
            onClick: () => setTab("DEAL"),
          },
          {
            label: "48小时内临期",
            value: expiringSoon,
            dot: expiringSoon > 0 ? "red" : "gray",
            helper: "建议尽快跟进",
            onClick: () => setTab(counts.WAIT > 0 ? "WAIT" : "QUOTED"),
          },
        ]}
      />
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
                placeholder="实时搜索询价单号 / 采购客户 / 商品 / 议价留言"
                aria-label="搜索询价"
              />
            </label>
            {query && (
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() => setQuery("")}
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
                  onClick={() => setSelectedId(quote.id)}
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
                      <small>
                        合计 {price(quote.target * quote.quantity)}
                      </small>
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
                  title="当前没有匹配的询盘"
                  desc="切换状态标签或修改搜索词查看历史询盘"
                />
              )}
            </div>
          )}
        </section>

        {selected && quoteProduct && (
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
  const referencePrice = product.price > 0 ? product.price : quote.target;
  const [unitPrice, setUnitPrice] = useState(
    quote.target > 0 ? String(quote.target) : referencePrice > 0 ? String(referencePrice) : "",
  );
  const [selectedHours, setSelectedHours] = useState<number | null>(72);
  const [expiresAt, setExpiresAt] = useState(() => {
    const parsed = new Date(quote.expires.replace(" ", "T"));
    const maximum = Date.now() + 7 * 86400_000 - 120_000;
    if (
      !Number.isNaN(parsed.getTime()) &&
      parsed.getTime() > Date.now() &&
      parsed.getTime() <= maximum
    ) {
      return formatDateTimeInput(parsed);
    }
    return formatDateTimeInput(
      new Date(Math.min(maximum, Date.now() + 3 * 86400_000)),
    );
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const readonly = quote.status !== "待回复";

  const parsedPrice = Number.parseFloat(unitPrice);
  const validPrice = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : 0;
  const total = validPrice * quote.quantity;
  const discountFold =
    referencePrice > 0 && validPrice > 0 && validPrice < referencePrice
      ? ((validPrice / referencePrice) * 10).toFixed(1).replace(/\.0$/, "")
      : "";

  useEffect(() => {
    if (!canReply && !readonly) setError("当前账号没有报价权限");
  }, [canReply, readonly]);

  const applyValidityHours = (hours: number) => {
    setSelectedHours(hours);
    const maxTs = Date.now() + 7 * 86400_000 - 120_000;
    const nextTs = Math.min(maxTs, Date.now() + hours * 3600_000);
    setExpiresAt(formatDateTimeInput(new Date(nextTs)));
  };

  const pricePresets = useMemo(() => {
    const list: Array<{ label: string; value: string }> = [];
    if (quote.target > 0) {
      list.push({
        label: `按客户期望价 ¥${quote.target.toFixed(2)}`,
        value: quote.target.toFixed(2),
      });
    }
    if (referencePrice > 0) {
      list.push(
        {
          label: "日常价98折",
          value: Math.max(0.01, referencePrice * 0.98).toFixed(2),
        },
        {
          label: "95折",
          value: Math.max(0.01, referencePrice * 0.95).toFixed(2),
        },
        {
          label: "9折",
          value: Math.max(0.01, referencePrice * 0.9).toFixed(2),
        },
      );
    }
    return list;
  }, [quote.target, referencePrice]);

  const submit = async () => {
    if (!canReply) {
      setError("当前账号没有报价权限");
      return;
    }
    const amount = Number.parseFloat(unitPrice);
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
      setError("报价有效期最长为 7 天");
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
      onNotify("专属报价已发送，等待买家确认下单", "success");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "报价提交失败，请重试",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title={readonly ? "报价详情" : "回复询价"}
      subtitle={`#${shortCode(quote.id)} · ${quote.buyer}`}
      onClose={onClose}
      className="inquiry-reply-drawer"
    >
      <div className="inquiry-reply-scroll">
        <div className="inquiry-product-summary">
          <MerchantProductVisual product={product} />
          <div>
            <b>{quote.product}</b>
            <span>
              {product.specs || formatCategory(product.category)}
              {referencePrice > 0 ? ` · 日常价 ${price(referencePrice)}` : ""}
            </span>
            <small>
              询购数量 {quote.quantity.toLocaleString()} {quote.unit ?? "件"}
              {quote.target > 0 ? ` · 期望单价 ${price(quote.target)}` : ""}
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

        <div className="inquiry-info-strip">
          <div>
            <span>交接与配送</span>
            <b>{quote.region || "物流直发 / 门店自提"}</b>
          </div>
          <div>
            <span>运费结算</span>
            <b>下单时按商品运费标准自动核算</b>
          </div>
        </div>

        {quote.message && (
          <div className="inquiry-message">
            <Icon name="inquiry" size={16} />
            <span>买家留言：{quote.message}</span>
          </div>
        )}

        <div className="inquiry-form-section">
          <h3>专属报价方案</h3>

          {!readonly && pricePresets.length > 0 && (
            <div className="quick-pill-bar">
              {pricePresets.map((preset) => (
                <button
                  type="button"
                  key={preset.label}
                  className={`quick-pill ${
                    unitPrice === preset.value ? "is-active" : ""
                  }`}
                  onClick={() => setUnitPrice(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          <label className="supplier-form-field">
            <span>
              含税报价单价（元/{quote.unit ?? "件"}） <em>*</em>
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

          <div className="supplier-form-field">
            <span>
              报价有效期（最长 7 天） <em>*</em>
            </span>
            {!readonly && (
              <div className="quick-pill-bar">
                {VALIDITY_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset.label}
                    className={`quick-pill ${
                      selectedHours === preset.hours ? "is-active" : ""
                    }`}
                    onClick={() => applyValidityHours(preset.hours)}
                  >
                    {preset.label}有效
                  </button>
                ))}
              </div>
            )}
            <input
              type="datetime-local"
              value={expiresAt}
              readOnly={readonly}
              onChange={(event) => {
                setSelectedHours(null);
                setExpiresAt(event.target.value);
              }}
            />
          </div>

          <div className="inquiry-estimate">
            <div>
              <span>货品总价试算（{quote.quantity.toLocaleString()} {quote.unit ?? "件"}）</span>
              {discountFold && (
                <em className="tier-discount-tag">相当于日常价 {discountFold}折</em>
              )}
            </div>
            <b>{price(total)}</b>
          </div>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer inquiry-footer">
        <button
          type="button"
          className="supplier-outline-button"
          onClick={onClose}
        >
          关闭
        </button>
        {!readonly && (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={busy || !canReply}
            onClick={() => void submit()}
          >
            {busy ? "提交中…" : "提交报价"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
