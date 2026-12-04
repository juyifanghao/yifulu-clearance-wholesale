import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nextExpiryDelayMs, resolveQuoteValidity } from "../../domain/clearanceValidity";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  hasAnyPermission,
  hasPermission,
} from "../../domain/accessControl";
import { Icon } from "../../components/ui";
import { api } from "../../services/api";
import type { Product, Quote, ToastMessage } from "../../types";
import { classifyQueryError, useRequestEpoch, type QueryErrorInfo } from "../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError, resolveCurrentMerchantId } from "./merchantApi";
import { loadMerchantAppointments, type MerchantAppointmentItem } from "./api/merchantClearanceApi";
import { SupplierPageHeading } from "./shared";
import { QuoteInquiriesPanel } from "./inquiries/QuoteInquiriesPanel";
import { ViewingAppointmentsPanel } from "./inquiries/ViewingAppointmentsPanel";
import {
  type AppointmentTab,
  type InquiryScene,
  type InquiryTab,
  computeAppointmentCounts,
  computeQuoteCounts,
  countExpiringSoonQuotes,
  exportAppointmentsCsv,
  exportQuotesCsv,
  filterAppointments,
  filterQuotes,
  quoteVisualProduct,
} from "./inquiries/inquiryHelpers";

interface AppointmentsFeedState {
  items: MerchantAppointmentItem[];
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: QueryErrorInfo | null;
}

type SelectedInquiryDrawer =
  | { kind: "quote"; id: string }
  | { kind: "appointment"; id: string }
  | null;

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
  const [selectedDrawer, setSelectedDrawer] = useState<SelectedInquiryDrawer>(null);
  const [resolvedMerchantId, setResolvedMerchantId] = useState("");
  const propMerchantId = merchantId || quotes[0]?.merchantId || products[0]?.merchantId || "";
  const effectiveMerchantId = propMerchantId || resolvedMerchantId || (api.isLive() ? "" : "m-001");
  const [appointmentsFeed, setAppointmentsFeed] = useState<AppointmentsFeedState>(() => ({
    items: [],
    nextCursor: null,
    loading: api.isLive(),
    loadingMore: false,
    error: null,
  }));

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
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    loadingMoreRef.current = false;
    setSelectedDrawer(null);
    setAppointmentsFeed({
      items: [],
      nextCursor: null,
      loading: Boolean(api.isLive() && effectiveMerchantId),
      loadingMore: false,
      error: null,
    });
  }, [effectiveMerchantId]);

  const reloadAppointments = useCallback(async () => {
    if (!effectiveMerchantId) {
      if (!api.isLive()) {
        setAppointmentsFeed((prev) => ({ ...prev, loading: false }));
      }
      return;
    }
    const { epoch, signal } = nextEpoch();
    loadingMoreRef.current = false;
    setAppointmentsFeed((prev) => ({
      ...prev,
      loading: true,
      loadingMore: false,
      error: null,
    }));
    try {
      const page = await loadMerchantAppointments(effectiveMerchantId, {
        lotTitleMap,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setAppointmentsFeed((prev) => ({
        ...prev,
        items: page.items,
        nextCursor: page.nextCursor,
        error: null,
      }));
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setAppointmentsFeed((prev) => ({
        ...prev,
        items: [],
        nextCursor: null,
        error: classifyQueryError(
          cause,
          "读取实地看货预约记录失败，请稍后重试",
        ),
      }));
    } finally {
      if (isCurrent(epoch)) {
        setAppointmentsFeed((prev) => ({ ...prev, loading: false }));
      }
    }
  }, [effectiveMerchantId, lotTitleMap, nextEpoch, isCurrent]);

  useEffect(() => {
    void reloadAppointments();
  }, [reloadAppointments]);

  const handleLoadMoreAppointments = async () => {
    if (
      loadingMoreRef.current ||
      appointmentsFeed.loading ||
      !appointmentsFeed.nextCursor ||
      appointmentsFeed.loadingMore ||
      !effectiveMerchantId
    ) {
      return;
    }
    const activeMerchant = effectiveMerchantId;
    const cursor = appointmentsFeed.nextCursor;
    const { epoch, signal } = nextEpoch();
    loadingMoreRef.current = true;
    setAppointmentsFeed((prev) => ({ ...prev, loadingMore: true }));
    try {
      const more = await loadMerchantAppointments(activeMerchant, {
        cursor,
        lotTitleMap,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setAppointmentsFeed((prev) => {
        const seen = new Set(prev.items.map((item) => item.id));
        return {
          ...prev,
          items: [
            ...prev.items,
            ...more.items.filter((item) => !seen.has(item.id)),
          ],
          nextCursor: more.nextCursor,
        };
      });
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      onNotify(formatMerchantError(cause, "加载更多看货预约失败"), "warning");
    } finally {
      if (isCurrent(epoch)) {
        loadingMoreRef.current = false;
        setAppointmentsFeed((prev) => ({ ...prev, loadingMore: false }));
      }
    }
  };

  const canReply = hasPermission(access, "merchant.quote.reply");
  const canReplyAppointment = hasAnyPermission(access, [
    "merchant.quote.reply",
    "merchant.clearance.edit",
  ]);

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

  const counts = computeQuoteCounts(resolvedQuotes);
  const aptCounts = useMemo(
    () => computeAppointmentCounts(appointmentsFeed.items),
    [appointmentsFeed.items],
  );
  const filtered = filterQuotes(resolvedQuotes, tab, query);
  const filteredAppointments = filterAppointments(appointmentsFeed.items, aptTab, query);
  const selectedQuote =
    selectedDrawer?.kind === "quote"
      ? (resolvedQuotes.find((q) => q.id === selectedDrawer.id) ?? null)
      : null;
  const quoteProduct = useMemo(
    () => (selectedQuote ? quoteVisualProduct(selectedQuote, products, merchantName) : null),
    [selectedQuote, products, merchantName],
  );
  const selectedAppointment =
    selectedDrawer?.kind === "appointment"
      ? (appointmentsFeed.items.find((i) => i.id === selectedDrawer.id) ?? null)
      : null;
  const expiringSoon = countExpiringSoonQuotes(resolvedQuotes, quoteNowMs);
  const csvDisabled =
    scene === "quotes"
      ? loading || filtered.length === 0
      : appointmentsFeed.loading ||
        Boolean(appointmentsFeed.error) ||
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
                disabled={appointmentsFeed.loading}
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

      <div
        className="inquiries-scene-switch"
        role="tablist"
        aria-label="询盘业务切换"
      >
        <button
          type="button"
          role="tab"
          aria-selected={scene === "quotes"}
          className={scene === "quotes" ? "is-active" : ""}
          onClick={() => {
            setScene("quotes");
            setSelectedDrawer((prev) =>
              prev?.kind === "appointment" ? null : prev,
            );
          }}
        >
          <Icon name="inquiry" size={16} />
          <span>清仓议价单 ({quotes.length})</span>
          {counts.WAIT > 0 && (
            <em className="scene-pending-badge">{counts.WAIT} 待报价</em>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={scene === "appointments"}
          className={scene === "appointments" ? "is-active" : ""}
          onClick={() => {
            setScene("appointments");
            setSelectedDrawer((prev) => (prev?.kind === "quote" ? null : prev));
          }}
        >
          <Icon name="warehouse" size={16} />
          <span>
            实地看货预约 (
            {appointmentsFeed.error ? "—" : appointmentsFeed.items.length})
          </span>
          {!appointmentsFeed.error && aptCounts.REQUESTED > 0 && (
            <em className="scene-pending-badge">
              {aptCounts.REQUESTED} 待确认
            </em>
          )}
        </button>
      </div>

      {scene === "quotes" ? (
        <QuoteInquiriesPanel
          tab={tab}
          query={query}
          loading={loading}
          counts={counts}
          expiringSoon={expiringSoon}
          filtered={filtered}
          selected={selectedQuote}
          quoteProduct={quoteProduct}
          canReply={canReply}
          onTabChange={setTab}
          onQueryChange={setQuery}
          onSelectQuote={(id) =>
            setSelectedDrawer(id ? { kind: "quote", id } : null)
          }
          onQuoteChange={onQuoteChange}
          onNotify={onNotify}
        />
      ) : (
        <ViewingAppointmentsPanel
          aptTab={aptTab}
          query={query}
          appointments={appointmentsFeed.items}
          filteredAppointments={filteredAppointments}
          aptCounts={aptCounts}
          nextCursor={appointmentsFeed.nextCursor}
          loading={appointmentsFeed.loading}
          loadingMore={appointmentsFeed.loadingMore}
          error={appointmentsFeed.error}
          selectedAppointment={selectedAppointment}
          canReply={canReplyAppointment}
          lotTitleMap={lotTitleMap}
          onTabChange={setAptTab}
          onQueryChange={setQuery}
          onSelectAppointment={(id) =>
            setSelectedDrawer(id ? { kind: "appointment", id } : null)
          }
          onReload={reloadAppointments}
          onLoadMore={handleLoadMoreAppointments}
          onReplied={(updated) => {
            setAppointmentsFeed((prev) => ({
              ...prev,
              items: prev.items.map((item) =>
                item.id === updated.id ? updated : item,
              ),
            }));
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
