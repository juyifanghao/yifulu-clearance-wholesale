import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Alert, Button, Space, Tabs, Tag } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasAnyPermission,
  hasPermission,
  resolveMerchantActionPolicy,
  type AccessContext,
} from "../../domain/accessControl";
import { nextExpiryDelayMs } from "../../domain/clearanceValidity";
import type {
  ClearanceLotResponseDTO,
  EnrichedAPPOINTMENTSStaff,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import {
  flattenInfinitePages,
  flattenMerchantClearancePages,
  merchantOpsQueryKeys,
  useMerchantClearanceLotsQuery,
  useMerchantQuotesQuery,
} from "../../queries/merchantQueries";
import { httpClient, type PagedResponse } from "../../services/httpClient";
import type { Product, Quote, ToastMessage } from "../../types";
import {
  extractMainlandMobile,
  formatBuyerContact,
  shortCode,
} from "../../utils/format";
import { classifyQueryError } from "../../utils/queryError";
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
  isQuoteExpiringSoon,
  quoteVisualProduct,
  resolveMerchantAppointmentMeta,
  resolveMerchantInquiryQuoteStatus,
  type AppointmentTab,
  type EnrichedMerchantAppointmentItem,
  type InquiryScene,
  type InquiryTab,
} from "./inquiries/inquiryHelpers";

type SelectedInquiryDrawer =
  | { kind: "quote"; id: string }
  | { kind: "appointment"; id: string }
  | null;

function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { name?: unknown }).name === "AbortError";
}

function mapEnrichedMerchantAppointment(
  raw: EnrichedAPPOINTMENTSStaff,
  fallbackMerchantId: string,
  lotTitleMap?: ReadonlyMap<string, string>,
): EnrichedMerchantAppointmentItem {
  const ownerId = String(raw?.ownerId ?? "");
  const lotId = String(raw?.lotId ?? "");
  const msg = String(raw?.message ?? "");
  const contactPhone = String(
    (raw as { contactPhone?: string | null })?.contactPhone ?? "",
  ).trim();
  const extractedPhone = contactPhone || extractMainlandMobile(msg);
  const fallbackBuyer = ownerId
    ? `采购商 #${shortCode(ownerId, 6)}`
    : "采购客户";
  const buyerDisplay = extractedPhone
    ? formatBuyerContact("", extractedPhone, fallbackBuyer)
    : fallbackBuyer;
  const enrichedLotTitle = String(raw?._lotTitle ?? "").trim();
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    ownerId,
    buyerDisplay,
    contactPhone: extractedPhone || undefined,
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    lotId,
    lotTitle:
      enrichedLotTitle ||
      lotTitleMap?.get(lotId) ||
      (lotId ? `清仓批次 #${shortCode(lotId, 6)}` : "清仓物资批次"),
    requestedAt: String(raw?.requestedAt ?? ""),
    message: msg,
    state: String(raw?.state ?? "REQUESTED"),
    reply: String(raw?.reply ?? ""),
    _lotTitle: enrichedLotTitle || undefined,
    _effectiveState: raw?._effectiveState,
    _expired: raw?._expired,
    _invalidReason: raw?._invalidReason,
    _actionable: raw?._actionable,
  };
}

async function fetchEnrichedMerchantAppointmentsPage(options: {
  merchantId: string;
  cursor?: string | null;
  lotTitleMap?: ReadonlyMap<string, string>;
  canFetchLotDetail?: boolean;
  signal?: AbortSignal;
}): Promise<PagedResponse<EnrichedMerchantAppointmentItem>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await httpClient.queryPage<EnrichedAPPOINTMENTSStaff>({
    view: "appointments",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });

  const resolvedTitles = new Map<string, string>(options.lotTitleMap ?? []);
  const missingLotIds =
    options.canFetchLotDetail === false
      ? []
      : Array.from(
          new Set(
            page.items
              .filter((r) => !String(r?._lotTitle ?? "").trim())
              .map((r) => String(r?.lotId ?? ""))
              .filter((id) => id && !resolvedTitles.has(id)),
          ),
        );
  if (missingLotIds.length > 0) {
    await Promise.all(
      missingLotIds.map(async (lotId) => {
        const lot = await httpClient
          .request<ClearanceLotResponseDTO>(
            `/api/resources/lots/${encodeURIComponent(lotId)}`,
            { signal: options.signal },
            { surface: "merchant" },
          )
          .catch((err: unknown) => {
            if (isAbortLikeError(err)) throw err;
            return null;
          });
        if (lot?.title) {
          resolvedTitles.set(lotId, String(lot.title));
        }
      }),
    );
  }

  return {
    items: page.items.map((raw) =>
      mapEnrichedMerchantAppointment(raw, options.merchantId, resolvedTitles),
    ),
    nextCursor: page.nextCursor ?? null,
  };
}

export interface InquiriesPageProps {
  liveUserId?: string;
  quotes?: Quote[];
  products?: Product[];
  merchantId?: string;
  merchantState?: string;
  navSeed?: {
    seq: number;
    scene?: "quotes" | "appointments";
    aptTab?: string;
  } | null;
  access?: AccessContext;
  merchantName?: string;
  loading?: boolean;
  onQuoteChange?: (quote: Quote) => void;
  onOpenOrder?: (orderId: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function InquiriesPage({
  liveUserId,
  quotes: propQuotes,
  products: propProducts,
  merchantId,
  merchantState,
  navSeed,
  access = ANONYMOUS_ACCESS,
  merchantName,
  loading: propLoading = false,
  onQuoteChange,
  onOpenOrder,
  onNotify,
}: InquiriesPageProps) {
  const queryClient = useAppQueryClient();
  const hasQuoteReadGrant = canReadWorkspaceResource(access, "quotes");
  const canReadQuotesTab = propQuotes !== undefined || hasQuoteReadGrant;
  const canReadAppointments =
    access.kind !== "authenticated" ||
    canReadWorkspaceResource(access, "appointments");
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const policy = resolveMerchantActionPolicy(access, merchantState);
  const canReply = hasPermission(access, "merchant.quote.reply");
  const canReplyAppointment = hasAnyPermission(access, [
    "merchant.quote.reply",
    "merchant.clearance.edit",
  ]);

  const isMerchantActive = policy.isMerchantActive;

  const [scene, setScene] = useState<InquiryScene>(() =>
    navSeed?.scene === "appointments"
      ? "appointments"
      : canReadQuotesTab
        ? "quotes"
        : "appointments",
  );
  const [tab, setTab] = useState<InquiryTab>("WAIT");
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [aptTab, setAptTab] = useState<AppointmentTab>(() =>
    navSeed?.aptTab === "REQUESTED" ||
    navSeed?.aptTab === "CONFIRMED" ||
    navSeed?.aptTab === "DECLINED" ||
    navSeed?.aptTab === "ALL"
      ? navSeed.aptTab
      : "ALL",
  );
  const [quoteQuery, setQuoteQuery] = useState("");
  const [appointmentQuery, setAppointmentQuery] = useState("");
  const [selectedDrawer, setSelectedDrawer] =
    useState<SelectedInquiryDrawer>(null);
  const [localQuotes, setLocalQuotes] = useState<Record<string, Quote>>({});
  const [localAppointments, setLocalAppointments] = useState<
    Record<string, EnrichedMerchantAppointmentItem>
  >({});
  const lastNavSeedSeqRef = useRef<number | null>(navSeed?.seq ?? null);

  useEffect(() => {
    if (!navSeed) return;
    if (lastNavSeedSeqRef.current === navSeed.seq) return;
    lastNavSeedSeqRef.current = navSeed.seq;
    if (navSeed.scene === "appointments") {
      setScene("appointments");
      setSelectedDrawer((prev) => (prev?.kind === "quote" ? null : prev));
    } else if (navSeed.scene === "quotes" && canReadQuotesTab) {
      setScene("quotes");
      setSelectedDrawer((prev) => (prev?.kind === "appointment" ? null : prev));
    }
    if (
      navSeed.aptTab === "ALL" ||
      navSeed.aptTab === "REQUESTED" ||
      navSeed.aptTab === "CONFIRMED" ||
      navSeed.aptTab === "DECLINED"
    ) {
      setAptTab(navSeed.aptTab);
    }
  }, [navSeed, canReadQuotesTab]);

  const effectiveScene: InquiryScene = canReadQuotesTab
    ? scene
    : "appointments";

  const effectiveMerchantId =
    merchantId ||
    propQuotes?.[0]?.merchantId ||
    propProducts?.[0]?.merchantId ||
    "";

  useEffect(() => {
    setSelectedDrawer(null);
    setExpiringOnly(false);
    setQuoteQuery("");
    setAppointmentQuery("");
    setLocalQuotes({});
    setLocalAppointments({});
  }, [effectiveMerchantId]);

  const quotesQuery = useMerchantQuotesQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(
      effectiveMerchantId && propQuotes === undefined && hasQuoteReadGrant,
    ),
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
    const base = propQuotes ?? flattenInfinitePages(quotesQuery.data?.pages);
    if (Object.keys(localQuotes).length === 0) return base;
    return base.map((item) => localQuotes[item.id] ?? item);
  }, [propQuotes, quotesQuery.data?.pages, localQuotes]);

  const lotByKey = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.id) map.set(p.id, p);
      if (p.listingId) map.set(p.listingId, p);
    }
    return map;
  }, [products]);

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

  const lotTitleMapRef = useRef<ReadonlyMap<string, string>>(lotTitleMap);
  useEffect(() => {
    lotTitleMapRef.current = lotTitleMap;
  }, [lotTitleMap]);

  const appointmentsQuery = useInfiniteQuery(
    {
      queryKey: merchantOpsQueryKeys.appointments(
        liveUserId,
        effectiveMerchantId,
      ),
      enabled: Boolean(effectiveMerchantId && canReadAppointments),
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchEnrichedMerchantAppointmentsPage({
          merchantId: effectiveMerchantId,
          cursor: pageParam,
          lotTitleMap: lotTitleMapRef.current,
          canFetchLotDetail: canReadProducts,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    queryClient,
  );

  const appointments = useMemo(() => {
    const base = flattenInfinitePages(appointmentsQuery.data?.pages);
    return base.map((rawItem) => {
      const item = localAppointments[rawItem.id] ?? rawItem;
      const matchedProduct = lotByKey.get(item.lotId);
      const resolvedTitle =
        item._lotTitle?.trim() ||
        matchedProduct?.title ||
        lotTitleMap.get(item.lotId) ||
        item.lotTitle;
      if (
        item._effectiveState === undefined &&
        item._actionable === undefined &&
        matchedProduct &&
        item.state === "REQUESTED"
      ) {
        if (matchedProduct.status !== "PUBLISHED") {
          return {
            ...item,
            lotTitle: resolvedTitle,
            _effectiveState: "INVALIDATED",
            _invalidReason: "LOT_UNAVAILABLE",
            _actionable: false,
          };
        }
        if (!matchedProduct.stockRestricted && matchedProduct.stock <= 0) {
          return {
            ...item,
            lotTitle: resolvedTitle,
            _effectiveState: "INVALIDATED",
            _invalidReason: "OUT_OF_STOCK",
            _actionable: false,
          };
        }
      }
      return resolvedTitle !== item.lotTitle
        ? { ...item, lotTitle: resolvedTitle }
        : item;
    });
  }, [appointmentsQuery.data?.pages, localAppointments, lotByKey, lotTitleMap]);

  const quotesError = useMemo(
    () =>
      propQuotes === undefined && quotesQuery.error
        ? classifyQueryError(quotesQuery.error, "读取清仓议价单失败，请重试")
        : null,
    [propQuotes, quotesQuery.error],
  );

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
  }, [quotes, appointments]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(
      [
        ...quotes.flatMap((q) => {
          const s = resolveMerchantInquiryQuoteStatus(q, quoteNowMs);
          return s === "待回复" ||
            s === "已报价" ||
            s === "已接受" ||
            s === "已接受 · 待下单"
            ? [q.expiresAtIso, q.lotExpiresAtIso]
            : [];
        }),
        ...appointments.flatMap((apt) =>
          resolveMerchantAppointmentMeta(apt, quoteNowMs).actionable
            ? [apt.requestedAt]
            : [],
        ),
      ],
      quoteNowMs,
    );
    if (delay === null) return;
    const timer = window.setTimeout(() => setQuoteNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [quotes, appointments, quoteNowMs]);

  const resolvedQuotes = useMemo(
    () =>
      quotes.map((quote) => ({
        ...quote,
        status: resolveMerchantInquiryQuoteStatus(quote, quoteNowMs),
      })),
    [quotes, quoteNowMs],
  );

  const counts = useMemo(
    () => computeQuoteCounts(resolvedQuotes),
    [resolvedQuotes],
  );
  const aptCounts = useMemo(
    () => computeAppointmentCounts(appointments, quoteNowMs),
    [appointments, quoteNowMs],
  );
  const filtered = useMemo(
    () =>
      filterQuotes(resolvedQuotes, tab, quoteQuery, {
        expiringOnly,
        nowMs: quoteNowMs,
      }),
    [resolvedQuotes, tab, quoteQuery, expiringOnly, quoteNowMs],
  );
  const filteredAppointments = useMemo(
    () => filterAppointments(appointments, aptTab, appointmentQuery, quoteNowMs),
    [appointments, aptTab, appointmentQuery, quoteNowMs],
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

  const showQuotesErrorEmpty = Boolean(quotesError && quotes.length === 0);
  const showAppointmentsErrorEmpty = Boolean(
    appointmentsError && appointments.length === 0,
  );

  const csvDisabled =
    effectiveScene === "quotes"
      ? quotesLoading || showQuotesErrorEmpty || filtered.length === 0
      : appointmentsLoading ||
        showAppointmentsErrorEmpty ||
        filteredAppointments.length === 0;

  const handleSelectQuoteTab = (nextTab: InquiryTab) => {
    setExpiringOnly(false);
    setTab(nextTab);
  };

  const handleSelectExpiringSoon = () => {
    const hasExpiringQuoted = resolvedQuotes.some(
      (q) => q.status === "已报价" && isQuoteExpiringSoon(q, quoteNowMs),
    );
    const hasExpiringWait = resolvedQuotes.some(
      (q) => q.status === "待回复" && isQuoteExpiringSoon(q, quoteNowMs),
    );
    if (hasExpiringQuoted) {
      setTab("QUOTED");
    } else if (hasExpiringWait) {
      setTab("WAIT");
    } else {
      setTab("QUOTED");
    }
    setExpiringOnly(true);
  };

  const tabItems = [
    ...(canReadQuotesTab
      ? [
          {
            key: "quotes",
            label: (
              <Space size={6}>
                <span>
                  清仓议价单 ({showQuotesErrorEmpty ? "—" : quotes.length})
                </span>
                {!showQuotesErrorEmpty && counts.WAIT > 0 && (
                  <Tag color="orange" variant="filled" className="m-0 text-2xs">
                    {counts.WAIT} 待报价
                  </Tag>
                )}
              </Space>
            ),
          },
        ]
      : []),
    {
      key: "appointments",
      label: (
        <Space size={6}>
          <span>
            实地看货预约 (
            {showAppointmentsErrorEmpty ? "—" : appointments.length})
          </span>
          {!showAppointmentsErrorEmpty && aptCounts.REQUESTED > 0 && (
            <Tag color="orange" variant="filled" className="m-0 text-2xs">
              {aptCounts.REQUESTED} 待确认
            </Tag>
          )}
        </Space>
      ),
    },
  ];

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
              effectiveScene === "quotes"
                ? quotesQuery.isFetching
                : appointmentsQuery.isFetching
            }
            onClick={() => {
              if (effectiveScene === "quotes") {
                void quotesQuery.refetch();
              } else {
                void appointmentsQuery.refetch();
              }
            }}
          >
            {effectiveScene === "quotes" ? "刷新询盘" : "刷新预约"}
          </Button>
          <Button
            icon={<DownloadOutlined />}
            disabled={csvDisabled}
            onClick={() =>
              effectiveScene === "quotes"
                ? exportQuotesCsv(filtered)
                : exportAppointmentsCsv(filteredAppointments, quoteNowMs)
            }
          >
            {effectiveScene === "quotes" ? "导出议价单 CSV" : "导出预约单 CSV"}
          </Button>
        </Space>
      </div>

      {!isMerchantActive && (
        <Alert
          type="warning"
          showIcon
          title="当前店铺未处于营业状态，询盘报价与看货预约写操作已暂停"
          description="店铺暂停营业或审核期间仅支持查看历史询盘与看货预约，暂不可提交报价、二次改报、撤回议价、确认接待、婉拒或取消预约。"
        />
      )}

      <Tabs
        activeKey={effectiveScene}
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
        items={tabItems}
      />

      {effectiveScene === "quotes" ? (
        <QuoteInquiriesPanel
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          tab={tab}
          query={quoteQuery}
          expiringOnly={expiringOnly}
          loading={quotesLoading}
          totalQuotes={quotes.length}
          hasMore={Boolean(propQuotes === undefined && quotesQuery.hasNextPage)}
          loadingMore={quotesQuery.isFetchingNextPage}
          error={quotesError}
          hideCountsForEmptyError={showQuotesErrorEmpty}
          counts={counts}
          resolvedQuotes={resolvedQuotes}
          expiringSoon={expiringSoon}
          filtered={filtered}
          selected={selectedQuote}
          quoteProduct={quoteProduct}
          canReply={canReply}
          isMerchantActive={isMerchantActive}
          onTabChange={handleSelectQuoteTab}
          onSelectExpiringSoon={handleSelectExpiringSoon}
          onClearExpiringOnly={() => setExpiringOnly(false)}
          onQueryChange={setQuoteQuery}
          onSelectQuote={(id) =>
            setSelectedDrawer(id ? { kind: "quote", id } : null)
          }
          onQuoteChange={(updated) => {
            setLocalQuotes((prev) => ({ ...prev, [updated.id]: updated }));
            onQuoteChange?.(updated);
          }}
          onOpenOrder={onOpenOrder}
          onReload={() => quotesQuery.refetch().then(() => undefined)}
          onLoadMore={() => void quotesQuery.fetchNextPage()}
          onNotify={onNotify}
        />
      ) : (
        <ViewingAppointmentsPanel
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          aptTab={aptTab}
          query={appointmentQuery}
          appointments={appointments}
          filteredAppointments={filteredAppointments}
          aptCounts={aptCounts}
          nowMs={quoteNowMs}
          hasMore={Boolean(appointmentsQuery.hasNextPage)}
          loading={appointmentsLoading}
          loadingMore={appointmentsQuery.isFetchingNextPage}
          error={appointmentsError}
          selectedAppointment={selectedAppointment}
          canReply={canReplyAppointment}
          isMerchantActive={isMerchantActive}
          lotTitleMap={lotTitleMap}
          onTabChange={setAptTab}
          onQueryChange={setAppointmentQuery}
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
