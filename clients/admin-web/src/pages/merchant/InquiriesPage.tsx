import { useEffect, useMemo, useState } from "react";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { Button, Space, Tabs, Tag } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasAnyPermission,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import {
  nextExpiryDelayMs,
  resolveQuoteValidity,
} from "../../domain/clearanceValidity";
import {
  flattenInfinitePages,
  flattenMerchantClearancePages,
  useMerchantAppointmentsQuery,
  useMerchantClearanceLotsQuery,
  useMerchantQuotesQuery,
  type MerchantAppointmentItem,
} from "../../queries/merchantQueries";
import type { LiveUser, Product, Quote, ToastMessage } from "../../types";
import { classifyQueryError } from "../../utils/useRequestEpoch";
import { lotVisualProduct } from "./clearance/clearanceHelpers";
import { QuoteInquiriesPanel } from "./inquiries/QuoteInquiriesPanel";
import { ViewingAppointmentsPanel } from "./inquiries/ViewingAppointmentsPanel";
import {
  computeAppointmentCounts,
  computeQuoteCounts,
  countExpiringSoonQuotes,
  exportAppointmentsCsv,
  exportQuotesCsv,
  filterAppointments,
  filterQuotes,
  quoteVisualProduct,
  type AppointmentTab,
  type InquiryScene,
  type InquiryTab,
} from "./inquiries/inquiryHelpers";
import { httpClient } from "../../services/httpClient";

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

export interface InquiriesPageProps {
  liveUserId?: string;
  quotes?: Quote[];
  products?: Product[];
  merchantId?: string;
  access?: AccessContext;
  merchantName?: string;
  loading?: boolean;
  onQuoteChange?: (quote: Quote) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function InquiriesPage({
  liveUserId,
  quotes: propQuotes,
  products: propProducts,
  merchantId,
  access = ANONYMOUS_ACCESS,
  merchantName,
  loading: propLoading = false,
  onQuoteChange,
  onNotify,
}: InquiriesPageProps) {
  const [scene, setScene] = useState<InquiryScene>("quotes");
  const [tab, setTab] = useState<InquiryTab>("WAIT");
  const [aptTab, setAptTab] = useState<AppointmentTab>("ALL");
  const [query, setQuery] = useState("");
  const [selectedDrawer, setSelectedDrawer] =
    useState<SelectedInquiryDrawer>(null);
  const [resolvedMerchantId, setResolvedMerchantId] = useState("");
  const [localQuotes, setLocalQuotes] = useState<Record<string, Quote>>({});
  const [localAppointments, setLocalAppointments] = useState<
    Record<string, MerchantAppointmentItem>
  >({});

  const propMerchantId =
    merchantId ||
    propQuotes?.[0]?.merchantId ||
    propProducts?.[0]?.merchantId ||
    "";
  const effectiveMerchantId = propMerchantId || resolvedMerchantId;

  useEffect(() => {
    if (propMerchantId) return;
    const controller = new AbortController();
    let cancelled = false;
    httpClient
      .request<LiveUser>(
        "/api/me",
        { signal: controller.signal },
        { surface: "merchant" },
      )
      .then((user) => {
        const firstId = user?.merchants?.[0]?.id
          ? String(user.merchants[0].id)
          : "";
        if (!cancelled && firstId) setResolvedMerchantId(firstId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [propMerchantId]);

  useEffect(() => {
    setSelectedDrawer(null);
    setLocalQuotes({});
    setLocalAppointments({});
  }, [effectiveMerchantId]);

  const canReadQuotes = canReadWorkspaceResource(access, "quotes");
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReply = hasPermission(access, "merchant.quote.reply");
  const canReplyAppointment = hasAnyPermission(access, [
    "merchant.quote.reply",
    "merchant.clearance.edit",
  ]);

  const quotesQuery = useMerchantQuotesQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(effectiveMerchantId && propQuotes === undefined && canReadQuotes),
  );

  const clearanceLotsQuery = useMerchantClearanceLotsQuery(
    liveUserId,
    effectiveMerchantId,
    {
      canReadInventory: false,
      enabled: Boolean(
        effectiveMerchantId && propProducts === undefined && canReadProducts,
      ),
    },
  );

  const products = useMemo(() => {
    if (propProducts !== undefined) return propProducts;
    return flattenMerchantClearancePages(clearanceLotsQuery.data?.pages).map(
      (lot) => lotVisualProduct(lot),
    );
  }, [propProducts, clearanceLotsQuery.data?.pages]);

  const quotes = useMemo(() => {
    const base =
      propQuotes ?? flattenInfinitePages(quotesQuery.data?.pages);
    if (Object.keys(localQuotes).length === 0) return base;
    return base.map((item) => localQuotes[item.id] ?? item);
  }, [propQuotes, quotesQuery.data?.pages, localQuotes]);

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

  const appointmentsQuery = useMerchantAppointmentsQuery(
    liveUserId,
    effectiveMerchantId,
    lotTitleMap,
    Boolean(effectiveMerchantId),
  );

  const appointments = useMemo(() => {
    const base = flattenInfinitePages(appointmentsQuery.data?.pages);
    if (Object.keys(localAppointments).length === 0) return base;
    return base.map((item) => localAppointments[item.id] ?? item);
  }, [appointmentsQuery.data?.pages, localAppointments]);

  const appointmentsError = useMemo(
    () =>
      appointmentsQuery.error
        ? classifyQueryError(
            appointmentsQuery.error,
            "读取实地看货预约记录失败，请稍后重试",
          )
        : null,
    [appointmentsQuery.error],
  );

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

  const counts = useMemo(
    () => computeQuoteCounts(resolvedQuotes),
    [resolvedQuotes],
  );
  const aptCounts = useMemo(
    () => computeAppointmentCounts(appointments),
    [appointments],
  );
  const filtered = useMemo(
    () => filterQuotes(resolvedQuotes, tab, query),
    [resolvedQuotes, tab, query],
  );
  const filteredAppointments = useMemo(
    () => filterAppointments(appointments, aptTab, query),
    [appointments, aptTab, query],
  );

  const selectedQuote =
    selectedDrawer?.kind === "quote"
      ? (resolvedQuotes.find((q) => q.id === selectedDrawer.id) ?? null)
      : null;
  const quoteProduct = useMemo(
    () =>
      selectedQuote
        ? quoteVisualProduct(selectedQuote, products, merchantName)
        : null,
    [selectedQuote, products, merchantName],
  );
  const selectedAppointment =
    selectedDrawer?.kind === "appointment"
      ? (appointments.find((i) => i.id === selectedDrawer.id) ?? null)
      : null;

  const expiringSoon = useMemo(
    () => countExpiringSoonQuotes(resolvedQuotes, quoteNowMs),
    [resolvedQuotes, quoteNowMs],
  );

  const quotesLoading =
    propLoading || (propQuotes === undefined && quotesQuery.isLoading);
  const appointmentsLoading =
    appointmentsQuery.isLoading && appointments.length === 0;

  const csvDisabled =
    scene === "quotes"
      ? quotesLoading || filtered.length === 0
      : appointmentsLoading ||
        Boolean(appointmentsError) ||
        filteredAppointments.length === 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-semibold text-ink-primary">
            客户询盘与看货预约
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            处理采购商清仓批量议价单与现场实物看货预约，支持快捷折扣报价与接待排期回复
          </p>
        </div>

        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={
              scene === "quotes"
                ? quotesQuery.isFetching
                : appointmentsQuery.isFetching
            }
            onClick={() => {
              if (scene === "quotes") {
                void quotesQuery.refetch();
              } else {
                void appointmentsQuery.refetch();
              }
            }}
          >
            {scene === "quotes" ? "刷新询盘" : "刷新预约"}
          </Button>
          <Button
            icon={<DownloadOutlined />}
            disabled={csvDisabled}
            onClick={() =>
              scene === "quotes"
                ? exportQuotesCsv(filtered)
                : exportAppointmentsCsv(filteredAppointments)
            }
          >
            {scene === "quotes" ? "导出议价单 CSV" : "导出预约单 CSV"}
          </Button>
        </Space>
      </div>

      <Tabs
        activeKey={scene}
        onChange={(nextKey) => {
          const nextScene = nextKey as InquiryScene;
          setScene(nextScene);
          setSelectedDrawer((prev) =>
            nextScene === "quotes"
              ? prev?.kind === "appointment"
                ? null
                : prev
              : prev?.kind === "quote"
                ? null
                : prev,
          );
        }}
        items={[
          {
            key: "quotes",
            label: (
              <Space size={6}>
                <span>清仓议价单 ({quotes.length})</span>
                {counts.WAIT > 0 && (
                  <Tag color="orange" variant="filled" className="m-0 text-2xs">
                    {counts.WAIT} 待报价
                  </Tag>
                )}
              </Space>
            ),
          },
          {
            key: "appointments",
            label: (
              <Space size={6}>
                <span>
                  实地看货预约 ({appointmentsError ? "—" : appointments.length})
                </span>
                {!appointmentsError && aptCounts.REQUESTED > 0 && (
                  <Tag color="orange" variant="filled" className="m-0 text-2xs">
                    {aptCounts.REQUESTED} 待确认
                  </Tag>
                )}
              </Space>
            ),
          },
        ]}
      />

      {scene === "quotes" ? (
        <QuoteInquiriesPanel
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          tab={tab}
          query={query}
          loading={quotesLoading}
          hasMore={Boolean(propQuotes === undefined && quotesQuery.hasNextPage)}
          loadingMore={quotesQuery.isFetchingNextPage}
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
          onQuoteChange={(updated) => {
            setLocalQuotes((prev) => ({ ...prev, [updated.id]: updated }));
            onQuoteChange?.(updated);
          }}
          onLoadMore={() => void quotesQuery.fetchNextPage()}
          onNotify={onNotify}
        />
      ) : (
        <ViewingAppointmentsPanel
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          aptTab={aptTab}
          query={query}
          appointments={appointments}
          filteredAppointments={filteredAppointments}
          aptCounts={aptCounts}
          hasMore={Boolean(appointmentsQuery.hasNextPage)}
          loading={appointmentsLoading}
          loadingMore={appointmentsQuery.isFetchingNextPage}
          error={appointmentsError}
          selectedAppointment={selectedAppointment}
          canReply={canReplyAppointment}
          lotTitleMap={lotTitleMap}
          onTabChange={setAptTab}
          onQueryChange={setQuery}
          onSelectAppointment={(id) =>
            setSelectedDrawer(id ? { kind: "appointment", id } : null)
          }
          onReload={() => appointmentsQuery.refetch().then(() => undefined)}
          onLoadMore={() =>
            appointmentsQuery.fetchNextPage().then(() => undefined)
          }
          onReplied={(updated) => {
            setLocalAppointments((prev) => ({
              ...prev,
              [updated.id]: updated,
            }));
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
