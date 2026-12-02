import { multiplyYuanQtyToCents } from "../../domain/money";
import { formatShanghaiDate } from "../../domain/dateTime";
import {
  nextExpiryDelayMs,
  parseIsoTimestampMs,
  resolveQuoteValidity,
} from "../../domain/clearanceValidity";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, hasAnyPermission } from "../../domain/accessControl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatCategory,
  shortCode,
} from "../../components/ui";
import { api } from "../../services/api";
import type { Product, Quote, ToastMessage } from "../../types";
import { downloadCsvFile } from "../../utils/csv";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import {
  formatMerchantError,
  isAbortError,
  loadMerchantAppointments,
  replyMerchantAppointment,
  resolveCurrentMerchantId,
  type MerchantAppointmentItem,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  formatDateTimeInput,
  price,
} from "./shared";

type InquiryScene = "quotes" | "appointments";
type InquiryTab = "WAIT" | "QUOTED" | "DEAL" | "CLOSED";
type AppointmentTab = "ALL" | "REQUESTED" | "CONFIRMED" | "DECLINED";

const VALIDITY_PRESETS: Array<{ label: string; hours: number }> = [
  { label: "24小时", hours: 24 },
  { label: "3天", hours: 72 },
  { label: "7天", hours: 168 },
];

const APPOINTMENT_ACCEPT_PRESETS = [
  "已安排仓管接待，请携带身份证件准时到场",
  "现场已预留看货通道，支持通电验机与清点数量",
  "到场前 30 分钟可致电门店负责人协助指引车位",
];

const APPOINTMENT_DECLINE_PRESETS = [
  "该时段仓库盘点，建议改约次日上午 10:00",
  "本批次正在整仓移库，建议顺延 1 个工作日到场看货",
  "所约时段接待已满，请重新提交其他时段预约",
];

const APPOINTMENT_STATE_META: Record<
  string,
  {
    label: string;
    tone: "orange" | "green" | "red" | "gray";
    tab: Exclude<AppointmentTab, "ALL">;
  }
> = {
  REQUESTED: { label: "待确认接待", tone: "orange", tab: "REQUESTED" },
  ACCEPTED: { label: "已确认接待", tone: "green", tab: "CONFIRMED" },
  CONFIRMED: { label: "已确认接待", tone: "green", tab: "CONFIRMED" },
  DECLINED: { label: "已婉拒改期", tone: "red", tab: "DECLINED" },
  CANCELLED: { label: "已取消", tone: "gray", tab: "DECLINED" },
};

const liveQuoteStatus = (quote: Quote, nowMs: number): Quote["status"] => {
  if (
    quote.rawState ||
    quote.effectiveState ||
    quote.invalidReason !== undefined ||
    quote.expiresAtIso ||
    quote.lotExpiresAtIso
  ) {
    return resolveQuoteValidity(
      {
        rawState: quote.rawState,
        effectiveState: quote.effectiveState,
        invalidReason: quote.invalidReason,
        expired: quote.expired,
        actionable: quote.actionable,
        expiresAtIso: quote.expiresAtIso,
        lotVersion: quote.lotVersion,
        currentLotVersion: quote.currentLotVersion,
        lotExpiresAtIso: quote.lotExpiresAtIso,
      },
      nowMs,
    ).merchantStatus;
  }
  return quote.status;
};

const tabForQuoteStatus = (status: Quote["status"]): InquiryTab => {
  if (status === "待回复") return "WAIT";
  if (status === "已报价") return "QUOTED";
  if (status === "已接受") return "DEAL";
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

const formatAppointmentTime = (iso: string): string => {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 16);
};

const exportQuotesCsv = (quotes: Quote[]) => {
  const headers = [
    "询价编号",
    "采购客户",
    "商品",
    "数量",
    "期望/报价单价",
    "状态",
    "截止时间",
  ];
  const rows = quotes.map((quote) => [
    quote.id,
    quote.buyer,
    quote.product,
    quote.quantity,
    quote.target > 0 ? quote.target.toFixed(2) : "待议价",
    quote.status,
    quote.expires,
  ]);
  downloadCsvFile(
    `清仓议价单-${formatShanghaiDate()}.csv`,
    headers,
    rows,
  );
};

const exportAppointmentsCsv = (items: MerchantAppointmentItem[]) => {
  const headers = [
    "预约编号",
    "清仓批次号",
    "清仓物资名称",
    "预约客户与电话",
    "期望看货时间",
    "预约备注",
    "接待状态",
    "商家回复",
  ];
  const rows = items.map((item) => {
    const meta =
      APPOINTMENT_STATE_META[item.state] ?? APPOINTMENT_STATE_META.REQUESTED;
    return [
      item.id,
      item.lotId,
      item.lotTitle,
      item.buyerDisplay,
      formatAppointmentTime(item.requestedAt),
      item.message,
      meta.label,
      item.reply,
    ];
  });
  downloadCsvFile(
    `实地看货预约-${formatShanghaiDate()}.csv`,
    headers,
    rows,
  );
};

export function InquiriesPage({
  quotes,
  products,
  merchantId,
  access = ANONYMOUS_ACCESS,
  merchantName,
  loading = false,
  onQuoteChange,
  onNotify,
}: {
  quotes: Quote[];
  products: Product[];
  merchantId?: string;
  access?: AccessContext;
  merchantName?: string;
  loading?: boolean;
  onQuoteChange: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [scene, setScene] = useState<InquiryScene>("quotes");
  const [tab, setTab] = useState<InquiryTab>("WAIT");
  const [aptTab, setAptTab] = useState<AppointmentTab>("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedAppointmentId, setSelectedAppointmentId] = useState<
    string | null
  >(null);

  const [resolvedMerchantId, setResolvedMerchantId] = useState("");
  const propMerchantId =
    merchantId || quotes[0]?.merchantId || products[0]?.merchantId || "";
  const effectiveMerchantId =
    propMerchantId || resolvedMerchantId || (api.isLive() ? "" : "m-001");

  const [appointments, setAppointments] = useState<MerchantAppointmentItem[]>(
    [],
  );
  const [appointmentsNextCursor, setAppointmentsNextCursor] = useState<
    string | null
  >(null);
  const [appointmentsLoading, setAppointmentsLoading] = useState(() =>
    api.isLive(),
  );
  const [appointmentsLoadingMore, setAppointmentsLoadingMore] = useState(false);
  const [appointmentsError, setAppointmentsError] =
    useState<QueryErrorInfo | null>(null);

  useEffect(() => {
    if (propMerchantId || !api.isLive()) return;
    const controller = new AbortController();
    let cancelled = false;
    resolveCurrentMerchantId(controller.signal)
      .then((id) => {
        if (!cancelled && id) setResolvedMerchantId(id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [propMerchantId]);

  const lotTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      if (p.id && p.title) map.set(p.id, p.title);
      if (p.listingId && p.title) map.set(p.listingId, p.title);
    }
    for (const q of quotes) {
      if (q.lotId && q.product) map.set(q.lotId, q.product);
    }
    return map;
  }, [products, quotes]);

  const { nextEpoch, isCurrent } = useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setSelectedId(null);
    setSelectedAppointmentId(null);
    setAppointments([]);
    setAppointmentsNextCursor(null);
    setAppointmentsError(null);
    setAppointmentsLoading(Boolean(api.isLive() && effectiveMerchantId));
  }, [effectiveMerchantId]);

  const reloadAppointments = useCallback(async () => {
    if (!effectiveMerchantId) {
      if (!api.isLive()) setAppointmentsLoading(false);
      return;
    }
    const { epoch, signal } = nextEpoch();
    setAppointmentsLoading(true);
    setAppointmentsError(null);
    try {
      const page = await loadMerchantAppointments(effectiveMerchantId, {
        lotTitleMap,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setAppointments(page.items);
      setAppointmentsNextCursor(page.nextCursor);
      setAppointmentsError(null);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setAppointments([]);
      setAppointmentsNextCursor(null);
      setAppointmentsError(
        classifyQueryError(cause, "读取实地看货预约记录失败，请稍后重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setAppointmentsLoading(false);
      }
    }
  }, [effectiveMerchantId, lotTitleMap, nextEpoch, isCurrent]);

  useEffect(() => {
    void reloadAppointments();
  }, [reloadAppointments]);

  const handleLoadMoreAppointments = async () => {
    if (
      !appointmentsNextCursor ||
      appointmentsLoadingMore ||
      !effectiveMerchantId
    ) {
      return;
    }
    const activeMerchant = effectiveMerchantId;
    setAppointmentsLoadingMore(true);
    try {
      const more = await loadMerchantAppointments(activeMerchant, {
        cursor: appointmentsNextCursor,
        lotTitleMap,
      });
      if (activeMerchant !== effectiveMerchantId) return;
      setAppointments((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...more.items.filter((item) => !seen.has(item.id))];
      });
      setAppointmentsNextCursor(more.nextCursor);
    } catch (cause) {
      onNotify(formatMerchantError(cause, "加载更多看货预约失败"), "warning");
    } finally {
      setAppointmentsLoadingMore(false);
    }
  };

  const canReply =
    hasPermission(access, "merchant.quote.reply");
  const canReplyAppointment =
    hasAnyPermission(access, ["merchant.quote.reply", "merchant.clearance.edit"]);

  const [quoteNowMs, setQuoteNowMs] = useState(() => Date.now());

  useEffect(() => {
    setQuoteNowMs(Date.now());
  }, [quotes]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(
      quotes.flatMap((q) => {
        const s = liveQuoteStatus(q, quoteNowMs);
        return s === "待回复" || s === "已报价" || s === "已接受"
          ? [q.expiresAtIso, q.lotExpiresAtIso]
          : [];
      }),
      quoteNowMs,
    );
    if (delay === null) return;
    const timer = window.setTimeout(() => setQuoteNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [quotes, quoteNowMs]);

  const resolvedQuotes = useMemo(
    () =>
      quotes.map((quote) => ({
        ...quote,
        status: liveQuoteStatus(quote, quoteNowMs),
      })),
    [quotes, quoteNowMs],
  );

  const counts = {
    WAIT: resolvedQuotes.filter((q) => tabForQuoteStatus(q.status) === "WAIT")
      .length,
    QUOTED: resolvedQuotes.filter(
      (q) => tabForQuoteStatus(q.status) === "QUOTED",
    ).length,
    DEAL: resolvedQuotes.filter((q) => tabForQuoteStatus(q.status) === "DEAL")
      .length,
    CLOSED: resolvedQuotes.filter(
      (q) => tabForQuoteStatus(q.status) === "CLOSED",
    ).length,
  };

  const aptCounts = useMemo(() => {
    const res = {
      ALL: appointments.length,
      REQUESTED: 0,
      CONFIRMED: 0,
      DECLINED: 0,
    };
    for (const apt of appointments) {
      const meta =
        APPOINTMENT_STATE_META[apt.state] ?? APPOINTMENT_STATE_META.REQUESTED;
      res[meta.tab] += 1;
    }
    return res;
  }, [appointments]);

  const filtered = resolvedQuotes.filter((quote) => {
    if (tabForQuoteStatus(quote.status) !== tab) return false;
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

  const filteredAppointments = appointments.filter((apt) => {
    const meta =
      APPOINTMENT_STATE_META[apt.state] ?? APPOINTMENT_STATE_META.REQUESTED;
    if (aptTab !== "ALL" && meta.tab !== aptTab) return false;
    if (query) {
      const hay = `${apt.id}${apt.lotId}${apt.lotTitle}${apt.buyerDisplay}${apt.message}${apt.reply}`;
      if (!hay.toLowerCase().includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const selected = selectedId
    ? (resolvedQuotes.find((quote) => quote.id === selectedId) ?? null)
    : null;
  const quoteProduct = useMemo(
    () =>
      selected ? quoteVisualProduct(selected, products, merchantName) : null,
    [selected, products, merchantName],
  );

  const selectedAppointment = selectedAppointmentId
    ? (appointments.find((item) => item.id === selectedAppointmentId) ?? null)
    : null;

  const expiringSoon = resolvedQuotes.filter((quote) => {
    if (quote.status !== "已报价" && quote.status !== "待回复") return false;
    const end =
      parseIsoTimestampMs(quote.expiresAtIso) ??
      parseIsoTimestampMs(quote.expires.replace(" ", "T"));
    return end !== null && end > quoteNowMs && end - quoteNowMs <= 48 * 3600_000;
  }).length;

  const csvDisabled =
    scene === "quotes"
      ? loading || filtered.length === 0
      : appointmentsLoading ||
        Boolean(appointmentsError) ||
        filteredAppointments.length === 0;

  return (
    <div className="supplier-list-page inquiries-page">
      <SupplierPageHeading
        title="客户询盘与看货预约"
        action={
          <>
            {scene === "appointments" && (
              <button
                type="button"
                className="supplier-outline-button"
                disabled={appointmentsLoading}
                onClick={() => void reloadAppointments()}
              >
                <Icon name="refresh" size={15} />
                刷新预约
              </button>
            )}
            <button
              type="button"
              className="supplier-outline-button"
              disabled={csvDisabled}
              onClick={() =>
                scene === "quotes"
                  ? exportQuotesCsv(filtered)
                  : exportAppointmentsCsv(filteredAppointments)
              }
            >
              <Icon name="download" size={15} />
              {scene === "quotes" ? "导出议价单 CSV" : "导出预约单 CSV"}
            </button>
          </>
        }
      />

      <div className="inquiries-scene-switch" role="tablist" aria-label="询盘业务切换">
        <button
          type="button"
          role="tab"
          aria-selected={scene === "quotes"}
          className={scene === "quotes" ? "is-active" : ""}
          onClick={() => {
            setScene("quotes");
            setSelectedAppointmentId(null);
          }}
        >
          <Icon name="inquiry" size={16} />
          <span>清仓议价单 ({quotes.length})</span>
          {counts.WAIT > 0 && <em className="scene-pending-badge">{counts.WAIT} 待报价</em>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={scene === "appointments"}
          className={scene === "appointments" ? "is-active" : ""}
          onClick={() => {
            setScene("appointments");
            setSelectedId(null);
          }}
        >
          <Icon name="warehouse" size={16} />
          <span>
            实地看货预约 ({appointmentsError ? "—" : appointments.length})
          </span>
          {!appointmentsError && aptCounts.REQUESTED > 0 && (
            <em className="scene-pending-badge">{aptCounts.REQUESTED} 待确认</em>
          )}
        </button>
      </div>

      {scene === "quotes" ? (
        <>
          <SupplierKpiStrip
            className="inquiry-kpis"
            items={[
              {
                label: "待报价询盘",
                value: counts.WAIT,
                dot: counts.WAIT > 0 ? "orange" : "gray",
                active: tab === "WAIT",
                onClick: () => setTab("WAIT"),
              },
              {
                label: "已报价待确认",
                value: counts.QUOTED,
                dot: "green",
                active: tab === "QUOTED",
                onClick: () => setTab("QUOTED"),
              },
              {
                label: "议价已成交",
                value: counts.DEAL,
                dot: "blue",
                active: tab === "DEAL",
                onClick: () => setTab("DEAL"),
              },
              {
                label: "48小时内临期",
                value: expiringSoon,
                dot: expiringSoon > 0 ? "red" : "gray",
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
        </>
      ) : (
        <>
          <SupplierKpiStrip
            className="inquiry-kpis"
            items={[
              {
                label: "全部看货预约",
                value: appointmentsError ? "—" : aptCounts.ALL,
                active: aptTab === "ALL",
                onClick: () => setAptTab("ALL"),
              },
              {
                label: "待确认接待",
                value: appointmentsError ? "—" : aptCounts.REQUESTED,
                dot:
                  !appointmentsError && aptCounts.REQUESTED > 0
                    ? "orange"
                    : "gray",
                active: aptTab === "REQUESTED",
                onClick: () => setAptTab("REQUESTED"),
              },
              {
                label: "已确认接待",
                value: appointmentsError ? "—" : aptCounts.CONFIRMED,
                dot: "green",
                active: aptTab === "CONFIRMED",
                onClick: () => setAptTab("CONFIRMED"),
              },
              {
                label: "已婉拒 / 已改期",
                value: appointmentsError ? "—" : aptCounts.DECLINED,
                dot: "gray",
                active: aptTab === "DECLINED",
                onClick: () => setAptTab("DECLINED"),
              },
            ]}
          />
          <div className="inquiry-workspace">
            <section className="supplier-table-card inquiry-table-card">
              <SupplierTabs
                value={aptTab}
                onChange={setAptTab}
                items={[
                  { value: "ALL", label: "全部", count: aptCounts.ALL },
                  {
                    value: "REQUESTED",
                    label: "待确认接待",
                    count: aptCounts.REQUESTED,
                  },
                  {
                    value: "CONFIRMED",
                    label: "已确认接待",
                    count: aptCounts.CONFIRMED,
                  },
                  {
                    value: "DECLINED",
                    label: "已婉拒改期",
                    count: aptCounts.DECLINED,
                  },
                ]}
              />
              <div className="inquiry-filter-row">
                <label className="supplier-search">
                  <Icon name="search" size={17} />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索清仓物资名称 / 批次号 / 预约客户 / 联系电话 / 备注"
                    aria-label="搜索实地看货预约"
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
              {appointmentsError && (
                <div className="supplier-card-error-pad">
                  <QueryErrorBanner
                    error={appointmentsError}
                    onRetry={() => void reloadAppointments()}
                  />
                </div>
              )}
              {appointmentsLoading ? (
                <SupplierTableSkeleton rows={5} />
              ) : appointmentsError ? null : (
                <>
                  <div className="supplier-table appointments-table">
                    <div className="supplier-table-head">
                      <span>预约单 / 批次</span>
                      <span>预约清仓商品与备注</span>
                      <span>预约客户与电话</span>
                      <span>期望到场时间</span>
                      <span>接待状态</span>
                      <span>商家接待回复</span>
                      <span>操作</span>
                    </div>
                    {filteredAppointments.map((apt) => {
                      const meta =
                        APPOINTMENT_STATE_META[apt.state] ??
                        APPOINTMENT_STATE_META.REQUESTED;
                      return (
                        <div
                          className={`supplier-table-row ${
                            selectedAppointment?.id === apt.id
                              ? "is-selected"
                              : ""
                          }`}
                          key={apt.id}
                          onClick={() => setSelectedAppointmentId(apt.id)}
                        >
                          <span>
                            <CopyId id={apt.id} />
                            <small>
                              批次 <CopyId id={apt.lotId} />
                            </small>
                          </span>
                          <span className="inquiry-product">
                            <b>{apt.lotTitle}</b>
                            <small>{apt.message || "申请现场查验清仓实物"}</small>
                          </span>
                          <span>
                            <b>{apt.buyerDisplay}</b>
                          </span>
                          <span>
                            <b>{formatAppointmentTime(apt.requestedAt)}</b>
                          </span>
                          <span>
                            <i
                              className={`supplier-status-pill tone-${meta.tone}`}
                            >
                              {meta.label}
                            </i>
                          </span>
                          <span>
                            <small>{apt.reply || "等待商家确认回复"}</small>
                          </span>
                          <span className="inquiry-row-action">
                            <button
                              type="button"
                              className={
                                apt.state === "REQUESTED" ? "is-primary" : ""
                              }
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedAppointmentId(apt.id);
                              }}
                            >
                              {apt.state === "REQUESTED"
                                ? "回复接待"
                                : "查看详情"}
                            </button>
                          </span>
                        </div>
                      );
                    })}
                    {filteredAppointments.length === 0 && (
                      <EmptyState
                        title="当前没有匹配的实地看货预约"
                        desc="采购商在清仓商品详情页发起现场看货预约后，将实时同步至此处"
                      />
                    )}
                  </div>
                  {(appointments.length > 0 || appointmentsNextCursor) && (
                    <div className="supplier-table-footer">
                      <div>
                        <span>已加载 {appointments.length} 条预约记录</span>
                      </div>
                      <div className="supplier-pagination">
                        <span>当前筛选 {filteredAppointments.length} 条</span>
                        {appointmentsNextCursor && (
                          <button
                            type="button"
                            className="supplier-outline-button"
                            disabled={appointmentsLoadingMore}
                            onClick={() => void handleLoadMoreAppointments()}
                          >
                            {appointmentsLoadingMore ? "加载中…" : "加载更多"}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {selectedAppointment && (
              <AppointmentReplyDrawer
                key={`${selectedAppointment.id}-${selectedAppointment.state}-${selectedAppointment.version}`}
                appointment={selectedAppointment}
                canReply={canReplyAppointment}
                lotTitleMap={lotTitleMap}
                onReplied={(updated) => {
                  setAppointments((prev) =>
                    prev.map((item) =>
                      item.id === updated.id ? updated : item,
                    ),
                  );
                }}
                onNotify={onNotify}
                onClose={() => setSelectedAppointmentId(null)}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AppointmentReplyDrawer({
  appointment,
  canReply,
  lotTitleMap,
  onReplied,
  onNotify,
  onClose,
}: {
  appointment: MerchantAppointmentItem;
  canReply: boolean;
  lotTitleMap: Map<string, string>;
  onReplied: (updated: MerchantAppointmentItem) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const isRequested = appointment.state === "REQUESTED";
  const [replyText, setReplyText] = useState(() => appointment.reply || "");
  const [busyMode, setBusyMode] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState("");

  const meta =
    APPOINTMENT_STATE_META[appointment.state] ??
    APPOINTMENT_STATE_META.REQUESTED;
  const dirty = Boolean(isRequested && replyText.trim().length > 0);

  const submitReply = async (accept: boolean) => {
    if (!canReply) {
      setError("当前岗位无看货预约接待回复权限");
      return;
    }
    const effectiveReply =
      replyText.trim() ||
      (accept ? APPOINTMENT_ACCEPT_PRESETS[0] : "");
    if (!effectiveReply) {
      setError("婉拒或协商改期时请点选或填写说明原因，以便采购商调整行程");
      return;
    }
    setError("");
    setBusyMode(accept ? "accept" : "decline");
    try {
      let updated: MerchantAppointmentItem;
      if (api.isLive()) {
        updated = await replyMerchantAppointment(
          {
            appointmentId: appointment.id,
            accept,
            reply: effectiveReply,
          },
          lotTitleMap,
        );
      } else {
        updated = {
          ...appointment,
          version: appointment.version + 1,
          state: accept ? "ACCEPTED" : "DECLINED",
          reply: effectiveReply,
        };
      }
      onReplied(updated);
      onNotify(
        accept
          ? "已确认接待该场实地看货预约"
          : "已回复采购商婉拒并建议改期",
        "success",
      );
      onClose();
    } catch (cause) {
      setError(formatMerchantError(cause, "提交看货预约回复失败"));
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <SupplierDrawer
      title={isRequested ? "处理实地看货预约" : "看货预约详情"}
      subtitle={`#${shortCode(appointment.id)} · ${meta.label}`}
      dirty={dirty}
      busy={busyMode !== null}
      onClose={onClose}
      className="inquiry-reply-drawer appointment-reply-drawer"
    >
      <div className="inquiry-reply-scroll">
        <dl className="order-info-list">
          <div>
            <dt>清仓物资</dt>
            <dd>
              <b>{appointment.lotTitle}</b>
            </dd>
          </div>
          <div>
            <dt>清仓批次号</dt>
            <dd>
              <CopyId id={appointment.lotId} />
            </dd>
          </div>
          <div>
            <dt>预约客户</dt>
            <dd>{appointment.buyerDisplay}</dd>
          </div>
          <div>
            <dt>期望到场时间</dt>
            <dd>
              <b>{formatAppointmentTime(appointment.requestedAt)}</b>
            </dd>
          </div>
          <div>
            <dt>当前状态</dt>
            <dd>
              <i className={`supplier-status-pill tone-${meta.tone}`}>
                {meta.label}
              </i>
            </dd>
          </div>
        </dl>

        <div className="order-section-title">采购商预约留言与联系方式</div>
        <div className="merchant-reason-box">
          <p>{appointment.message || "客户申请现场查验清仓实物"}</p>
        </div>

        {isRequested ? (
          <div className="inquiry-form-section">
            <h3>安排现场接待或协商改期</h3>

            <div className="preset-chip-section">
              <small>确认接待常用回复：</small>
              <div className="quick-pill-bar">
                {APPOINTMENT_ACCEPT_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill ${
                      replyText === preset ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="preset-chip-section">
              <small>婉拒 / 建议改期说明：</small>
              <div className="quick-pill-bar">
                {APPOINTMENT_DECLINE_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill is-reject-pill ${
                      replyText === preset ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setError("");
                      setReplyText(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <label className="supplier-form-field">
              <span>
                接待指引 / 改期说明（采购商可见） <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={3}
                value={replyText}
                onChange={(event) => {
                  setError("");
                  setReplyText(event.target.value);
                }}
                placeholder="点选上方快捷回复，或填写仓库门岗指引、接待人电话及改期建议"
                aria-label="看货预约回复内容"
              />
            </label>
          </div>
        ) : (
          <>
            <div className="order-section-title">商家回复记录</div>
            <div className="merchant-reason-box">
              <p>{appointment.reply || "—"}</p>
            </div>
          </>
        )}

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
          disabled={busyMode !== null}
          onClick={onClose}
        >
          关闭
        </button>
        {isRequested && (
          <>
            <button
              type="button"
              className="supplier-outline-button is-danger-outline"
              disabled={!canReply || busyMode !== null}
              onClick={() => void submitReply(false)}
            >
              {busyMode === "decline" ? "提交中…" : "婉拒改期"}
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canReply || busyMode !== null}
              onClick={() => void submitReply(true)}
            >
              {busyMode === "accept" ? "确认中…" : "确认接待"}
            </button>
          </>
        )}
      </div>
    </SupplierDrawer>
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
  const initialUnitPrice =
    quote.target > 0
      ? String(quote.target)
      : referencePrice > 0
        ? String(referencePrice)
        : "";
  const [unitPrice, setUnitPrice] = useState(initialUnitPrice);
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

  const dirty = !readonly && unitPrice !== initialUnitPrice;

  const parsedPrice = Number.parseFloat(unitPrice);
  const validPrice =
    Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : 0;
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
    const goodsCents = multiplyYuanQtyToCents(unitPrice, quote.quantity);
    if (goodsCents === null || goodsCents <= 0) {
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
        unitPrice,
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
      dirty={dirty}
      busy={busy}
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
              <span>
                货品总价试算（{quote.quantity.toLocaleString()}{" "}
                {quote.unit ?? "件"}）
              </span>
              {discountFold && (
                <em className="tier-discount-tag">
                  相当于日常价 {discountFold}折
                </em>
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
          disabled={busy}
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
