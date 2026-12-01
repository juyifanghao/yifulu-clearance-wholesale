import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { InvoiceHistory } from "../../components/InvoiceHistory";
import { QueryErrorBanner } from "../../components/ui";
import { copyTextToClipboard } from "../../utils/clipboard";
import { isAbortError } from "../merchant/merchantApi";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import type {
  BuyerAfterSales,
  BuyerAppointment,
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrder,
  BuyerOrderBucket,
  BuyerPayment,
  BuyerQuote,
  BuyerShipment,
  BuyerVoucher,
  CheckoutSelection,
  InvoiceProfileItem,
  InvoiceRequestItem,
  ShopDetail,
  TrackingResultView,
} from "./storefrontTypes";
import {
  afterSalesStateInfo,
  afterSalesTimelineLabel,
  afterSalesTypeLabelOf,
  appointmentStateInfo,
  formatDateTime,
  formatYuan,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  orderRefundedCents,
  orderStatusInfo,
  quoteStateLabelOf,
  shipmentStatusLabelOf,
  shortDocNo,
} from "./storefrontFormat";
import {
  getCachedListingImage,
  getCachedListingMeta,
  storefrontApi,
  translateStorefrontError,
} from "./storefrontApi";
import {
  OrderPhoto,
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";
import { InlinePopconfirm, MultiImageUploadGrid } from "./StorefrontWidgets";
import {
  InvoiceRequestModal,
  TrackingDetailModal,
} from "./BuyerCenterModals";
import { BuyerAddressBookPanel } from "./BuyerAddressBookPanel";
import {
  TabCacheController,
  hydrateOrderAssociations,
} from "./buyerCenterLoader";

function receiptQuantities(order: BuyerOrder, parcels: BuyerShipment[], parcel: BuyerShipment) {
  const cumulative: Record<string, number> = {};
  const blocked: string[] = [];
  for (const [line, sent] of Object.entries(parcel.quantities)) {
    let net = sent - (parcel.inTransitRefunded?.[line] ?? 0);
    if (net <= (parcel.received?.[line] ?? 0)) continue;
    const historicTotal = order.refundBudget?.inTransitRefundedQty?.[line] ?? 0;
    if (historicTotal > 0) {
      const assigned = parcels.reduce((sum, p) => sum + (p.inTransitRefunded?.[line] ?? 0), 0);
      const missing = historicTotal - assigned;
      if (missing > 0) {
        const sentTotal = parcels.reduce((sum, p) => sum + (p.quantities[line] ?? 0), 0);
        const candidates = parcels.filter(p => (p.quantities[line] ?? 0) >
          (p.received?.[line] ?? 0) + (p.inTransitRefunded?.[line] ?? 0));
        if (candidates.length !== 1 || sentTotal !== order.shipped?.[line]) {
          blocked.push(line);
          continue;
        }
        net -= missing;
      }
    }
    const frozen = order.refundBudget?.frozenByShipment?.[parcel.id]?.[line] ?? 0;
    if (frozen > 0) {
      blocked.push(line);
      net -= frozen;
    }
    if (net > (parcel.received?.[line] ?? 0)) cumulative[line] = net;
  }
  return { cumulative, blocked };
}

function formatSpacedCode(code: string): string {
  const clean = code.trim();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  }
  return clean;
}

function allocationYuan(af: BuyerAfterSales): string {
  const lineSum = Object.values(af.allocation?.cents ?? {}).reduce(
    (s, n) => s + Number(n ?? 0),
    0,
  );
  const total = lineSum + Number(af.allocation?.freightCents ?? 0);
  return formatYuan(total);
}

export function BuyerCenterView({
  userId,
  activeTab,
  initialOrderBucket = "ALL",
  initialInquirySubTab = "quotes",
  highlightOrderId,
  onTabChange,
  onBackToMarket,
  onOpenShop,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onReorder,
  onDataChanged,
  onNotify,
}: {
  userId?: string;
  activeTab: BuyerCenterTab;
  initialOrderBucket?: BuyerOrderBucket;
  initialInquirySubTab?: BuyerInquirySubTab;
  highlightOrderId?: string;
  onTabChange: (next: BuyerCenterTab) => void;
  onBackToMarket: () => void;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const { nextEpoch, branchRequest, isCurrent } = useRequestEpoch(
    `${userId ?? "buyer-center"}:${activeTab}`,
  );
  const [tabCache] = useState(() => new TabCacheController());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ordersError, setOrdersError] = useState<QueryErrorInfo | null>(null);
  const [associationNotice, setAssociationNotice] = useState("");
  const [vouchersNextCursor, setVouchersNextCursor] = useState<string | null>(
    null,
  );
  const [quotesError, setQuotesError] = useState<QueryErrorInfo | null>(null);
  const [appointmentsError, setAppointmentsError] =
    useState<QueryErrorInfo | null>(null);
  const [afterSalesError, setAfterSalesError] =
    useState<QueryErrorInfo | null>(null);
  const [invoicesError, setInvoicesError] = useState<QueryErrorInfo | null>(
    null,
  );
  const [profilesError, setProfilesError] = useState<QueryErrorInfo | null>(
    null,
  );
  const [orders, setOrders] = useState<BuyerOrder[]>([]);
  const [shipments, setShipments] = useState<BuyerShipment[]>([]);
  const [payments, setPayments] = useState<BuyerPayment[]>([]);
  const [vouchers, setVouchers] = useState<BuyerVoucher[]>([]);
  const [quotes, setQuotes] = useState<BuyerQuote[]>([]);
  const [appointments, setAppointments] = useState<BuyerAppointment[]>([]);
  const [afterSales, setAfterSales] = useState<BuyerAfterSales[]>([]);
  const [profiles, setProfiles] = useState<InvoiceProfileItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRequestItem[]>([]);
  const [nextCursors, setNextCursors] = useState<{
    orders: string | null;
    quotes: string | null;
    appointments: string | null;
    aftersales: string | null;
    invoices: string | null;
  }>({
    orders: null,
    quotes: null,
    appointments: null,
    aftersales: null,
    invoices: null,
  });
  const [loadingMoreKind, setLoadingMoreKind] = useState<string | null>(null);
  const [shopsById, setShopsById] = useState<Record<string, ShopDetail>>({});
  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});

  const [orderBucket, setOrderBucket] =
    useState<BuyerOrderBucket>(initialOrderBucket);
  const [orderSearch, setOrderSearch] = useState("");
  const [inquirySubTab, setInquirySubTab] =
    useState<BuyerInquirySubTab>(initialInquirySubTab);
  const [actionBusyId, setActionBusyId] = useState("");

  useEffect(() => {
    setOrderBucket(initialOrderBucket);
  }, [initialOrderBucket]);

  useEffect(() => {
    setInquirySubTab(initialInquirySubTab);
  }, [initialInquirySubTab]);

  // Sub-modals
  const [trackingTarget, setTrackingTarget] = useState<BuyerShipment | null>(
    null,
  );
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingData, setTrackingData] = useState<TrackingResultView | null>(
    null,
  );
  const [trackingNotice, setTrackingNotice] = useState("");

  const [invoiceModalTarget, setInvoiceModalTarget] = useState<{
    order: BuyerOrder;
    existingInvoice?: InvoiceRequestItem | null;
  } | null>(null);
  const [afOrder, setAfOrder] = useState<BuyerOrder | null>(null);

  // After-sales follow-up state (return goods / dispute)
  const [returnTargetId, setReturnTargetId] = useState("");
  const [returnCarrier, setReturnCarrier] = useState("顺丰速运");
  const [returnTracking, setReturnTracking] = useState("");
  const [disputeTargetId, setDisputeTargetId] = useState("");
  const [disputeReason, setDisputeReason] = useState("");

  // Standalone profile form in invoices tab
  const [showProfileCreator, setShowProfileCreator] = useState(false);
  const [invType, setInvType] = useState<"NORMAL" | "SPECIAL">("NORMAL");
  const [invBuyerKind, setInvBuyerKind] = useState<"ENTERPRISE" | "PERSONAL">(
    "ENTERPRISE",
  );
  const [invTitle, setInvTitle] = useState("");
  const [invTaxId, setInvTaxId] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invBankName, setInvBankName] = useState("");
  const [invBankAccount, setInvBankAccount] = useState("");
  const [invRegAddress, setInvRegAddress] = useState("");
  const [invRegPhone, setInvRegPhone] = useState("");
  const [invProfileError, setInvProfileError] = useState("");
  const [invProfileBusy, setInvProfileBusy] = useState(false);

  const hydrateLinkedMetadata = useCallback(
    async (
      epoch: number,
      merchantIds: string[],
      lotIds: string[],
      loadedShipments: BuyerShipment[],
    ) => {
      const uniqueMerchants = Array.from(new Set(merchantIds)).filter(Boolean);
      if (uniqueMerchants.length > 0) {
        const shopEntries = await Promise.allSettled(
          uniqueMerchants.map(
            async (id) => [id, await storefrontApi.loadShop(id)] as const,
          ),
        );
        if (!isCurrent(epoch)) return;
        const map: Record<string, ShopDetail> = {};
        for (const entry of shopEntries) {
          if (entry.status === "fulfilled") {
            map[entry.value[0]] = entry.value[1];
          }
        }
        setShopsById((prev) => ({ ...prev, ...map }));
      }

      const uniqueLots = Array.from(new Set(lotIds)).filter(Boolean);
      if (uniqueLots.length > 0) {
        await storefrontApi.ensureListingImages(uniqueLots);
        if (!isCurrent(epoch)) return;
      }

      const readyPickupShipments = loadedShipments.filter(
        (s) => s.method === "PICKUP" && s.state === "READY",
      );
      if (readyPickupShipments.length > 0) {
        const codeEntries = await Promise.allSettled(
          readyPickupShipments.map(
            async (s) =>
              [s.id, await storefrontApi.loadPickupCode(s.id)] as const,
          ),
        );
        if (!isCurrent(epoch)) return;
        const codeMap: Record<string, string> = {};
        for (const entry of codeEntries) {
          if (entry.status === "fulfilled" && entry.value[1]) {
            codeMap[entry.value[0]] = entry.value[1];
          }
        }
        setPickupCodes((prev) => ({ ...prev, ...codeMap }));
      }
    },
    [isCurrent],
  );

  const loadTab = useCallback(
    async (targetTab: BuyerCenterTab, force = false) => {
      if (tabCache.shouldSkipLoad(targetTab, force)) {
        setLoading(false);
        return;
      }
      const { epoch, signal } = nextEpoch();
      setLoading(true);
      setLoadingMoreKind(null);
      setError("");
      try {
        if (targetTab === "orders") {
          setPickupCodes({});
          setAssociationNotice("");
          const [ordRes, shipRes, payRes, vouRes, invRes] =
            await Promise.allSettled([
              storefrontApi.loadBuyerOrdersPage({ signal }),
              storefrontApi.loadBuyerShipmentsPage({ signal }),
              storefrontApi.loadBuyerPaymentsPage({ signal }),
              storefrontApi.loadBuyerVouchersPage({ signal }),
              storefrontApi.loadBuyerInvoicesPage({ signal }),
            ]);
          if (!isCurrent(epoch)) return;

          let loadedOrders: BuyerOrder[] = [];
          if (ordRes.status === "fulfilled") {
            loadedOrders = ordRes.value.items;
            setOrders(loadedOrders);
            setNextCursors((prev) => ({ ...prev, orders: ordRes.value.nextCursor }));
            setOrdersError(null);
          } else {
            setOrdersError(
              classifyQueryError(ordRes.reason, "采购订单加载失败，请稍后重试"),
            );
          }

          let curShipments =
            shipRes.status === "fulfilled" ? shipRes.value.items : [];
          let curPayments =
            payRes.status === "fulfilled" ? payRes.value.items : [];
          let curVouchers =
            vouRes.status === "fulfilled" ? vouRes.value.items : [];
          let curInvoices =
            invRes.status === "fulfilled" ? invRes.value.items : [];
          let curVoucherCursor =
            vouRes.status === "fulfilled" ? vouRes.value.nextCursor : null;

          if (invRes.status === "fulfilled") {
            setNextCursors((prev) => ({
              ...prev,
              invoices: invRes.value.nextCursor,
            }));
            setInvoicesError(null);
          }

          const linkedFailure =
            shipRes.status === "rejected" ||
            payRes.status === "rejected" ||
            vouRes.status === "rejected" ||
            invRes.status === "rejected";

          if (loadedOrders.length > 0) {
            const hydrated = await hydrateOrderAssociations({
              orders: loadedOrders,
              existingShipments: curShipments,
              existingPayments: curPayments,
              existingVouchers: curVouchers,
              existingInvoices: curInvoices,
              shipmentsNextCursor:
                shipRes.status === "fulfilled" ? shipRes.value.nextCursor : null,
              paymentsNextCursor:
                payRes.status === "fulfilled" ? payRes.value.nextCursor : null,
              invoicesNextCursor:
                invRes.status === "fulfilled" ? invRes.value.nextCursor : null,
              vouchersNextCursor: curVoucherCursor,
              forceHydrateAll: false,
              fetchShipmentsByOrder: (orderId) =>
                storefrontApi.loadBuyerShipmentsPage({ orderId, signal }),
              fetchPaymentsByOrder: (orderId) =>
                storefrontApi.loadBuyerPaymentsPage({ orderId, signal }),
              fetchInvoicesByOrder: (orderId) =>
                storefrontApi.loadBuyerInvoicesPage({ orderId, signal }),
              fetchVouchersPage: (cursor) =>
                storefrontApi.loadBuyerVouchersPage({ cursor, signal }),
            });
            if (!isCurrent(epoch)) return;
            curShipments = hydrated.shipments;
            curPayments = hydrated.payments;
            curVouchers = hydrated.vouchers;
            curInvoices = hydrated.invoices;
            curVoucherCursor = hydrated.vouchersNextCursor;
            if (hydrated.vouchersIncomplete) {
              setAssociationNotice(
                "历史银行水单记录较多，部分订单的回单审核状态未完全加载，可点击刷新重试或联系平台核对",
              );
            } else if (linkedFailure || hydrated.hadAssociationError) {
              setAssociationNotice(
                "部分订单的物流、支付或发票关联状态加载失败，请点击刷新重试",
              );
            }
          } else if (linkedFailure) {
            setAssociationNotice(
              "部分关联单据加载失败，请稍后刷新重试",
            );
          }

          setShipments(curShipments);
          setPayments(curPayments);
          setVouchers(curVouchers);
          setInvoices(curInvoices);
          setVouchersNextCursor(curVoucherCursor);

          tabCache.markLoadResult(
            "orders",
            ordRes.status === "fulfilled" && !linkedFailure,
          );
          await hydrateLinkedMetadata(
            epoch,
            loadedOrders.map((o) => o.merchantId),
            [],
            curShipments,
          );
        } else if (targetTab === "quotes") {
          const [quoRes, aptRes] = await Promise.allSettled([
            storefrontApi.loadBuyerQuotesPage({ signal }),
            storefrontApi.loadBuyerAppointmentsPage({ signal }),
          ]);
          if (!isCurrent(epoch)) return;

          if (quoRes.status === "fulfilled") {
            setQuotes(quoRes.value.items);
            setNextCursors((prev) => ({ ...prev, quotes: quoRes.value.nextCursor }));
            setQuotesError(null);
          } else {
            setQuotesError(
              classifyQueryError(quoRes.reason, "清仓议价单加载失败，请稍后重试"),
            );
          }
          if (aptRes.status === "fulfilled") {
            setAppointments(aptRes.value.items);
            setNextCursors((prev) => ({
              ...prev,
              appointments: aptRes.value.nextCursor,
            }));
            setAppointmentsError(null);
          } else {
            setAppointmentsError(
              classifyQueryError(aptRes.reason, "预约看货记录加载失败，请稍后重试"),
            );
          }
          tabCache.markLoadResult(
            "quotes",
            quoRes.status === "fulfilled" && aptRes.status === "fulfilled",
          );
          const loadedQuotes = quoRes.status === "fulfilled" ? quoRes.value.items : [];
          const loadedApts = aptRes.status === "fulfilled" ? aptRes.value.items : [];
          await hydrateLinkedMetadata(
            epoch,
            [
              ...loadedQuotes.map((q) => q.merchantId),
              ...loadedApts.map((a) => a.merchantId),
            ],
            [...loadedQuotes.map((q) => q.lotId), ...loadedApts.map((a) => a.lotId)],
            [],
          );
        } else if (targetTab === "aftersales") {
          const afRes = await storefrontApi.loadBuyerAfterSalesPage({ signal }).then(
            (value) => ({ status: "fulfilled" as const, value }),
            (reason) => ({ status: "rejected" as const, reason }),
          );
          if (!isCurrent(epoch)) return;
          if (afRes.status === "fulfilled") {
            setAfterSales(afRes.value.items);
            setNextCursors((prev) => ({
              ...prev,
              aftersales: afRes.value.nextCursor,
            }));
            setAfterSalesError(null);
            tabCache.markLoadResult("aftersales", true);
            await hydrateLinkedMetadata(
              epoch,
              afRes.value.items.map((a) => a.merchantId),
              [],
              [],
            );
          } else {
            tabCache.markLoadResult("aftersales", false);
            setAfterSalesError(
              classifyQueryError(afRes.reason, "售后与退款单加载失败，请稍后重试"),
            );
          }
        } else if (targetTab === "invoices") {
          const needsOrders = !tabCache.hasLoaded("orders");
          const [profRes, invRes, ordRes] = await Promise.allSettled([
            storefrontApi.loadInvoiceProfilesPage({ signal }),
            storefrontApi.loadBuyerInvoicesPage({ signal }),
            needsOrders
              ? storefrontApi.loadBuyerOrdersPage({ signal })
              : Promise.resolve(null),
          ]);
          if (!isCurrent(epoch)) return;
          if (profRes.status === "fulfilled") {
            setProfiles(profRes.value.items);
            setProfilesError(null);
          } else {
            setProfilesError(
              classifyQueryError(profRes.reason, "开票抬头加载失败，请稍后重试"),
            );
          }
          if (invRes.status === "fulfilled") {
            setInvoices(invRes.value.items);
            setNextCursors((prev) => ({
              ...prev,
              invoices: invRes.value.nextCursor,
            }));
            setInvoicesError(null);
          } else {
            setInvoicesError(
              classifyQueryError(invRes.reason, "开票记录加载失败，请稍后重试"),
            );
          }
          if (ordRes.status === "fulfilled" && ordRes.value) {
            setOrders(ordRes.value.items);
            setNextCursors((prev) => ({
              ...prev,
              orders: ordRes.value!.nextCursor,
            }));
          }
          tabCache.markLoadResult(
            "invoices",
            profRes.status === "fulfilled" && invRes.status === "fulfilled",
          );
        } else if (targetTab === "addresses") {
          let ok = true;
          if (!tabCache.hasLoaded("orders")) {
            const ordPage = await storefrontApi
              .loadBuyerOrdersPage({ signal })
              .catch(() => null);
            if (!isCurrent(epoch)) return;
            if (ordPage) {
              setOrders(ordPage.items);
              setNextCursors((prev) => ({ ...prev, orders: ordPage.nextCursor }));
            } else {
              ok = false;
            }
          }
          tabCache.markLoadResult("addresses", ok);
        }
      } catch (cause) {
        if (isAbortError(cause) || !isCurrent(epoch)) return;
        tabCache.markLoadResult(targetTab, false);
        setError(translateStorefrontError(cause, "采购单据加载失败"));
      } finally {
        if (isCurrent(epoch)) {
          setLoading(false);
        }
      }
    },
    [hydrateLinkedMetadata, isCurrent, nextEpoch, tabCache],
  );

  const loadAll = useCallback(
    () => loadTab(activeTab, true),
    [activeTab, loadTab],
  );

  useEffect(() => {
    tabCache.reset();
    setOrders([]);
    setShipments([]);
    setPayments([]);
    setVouchers([]);
    setQuotes([]);
    setAppointments([]);
    setAfterSales([]);
    setProfiles([]);
    setInvoices([]);
    setShopsById({});
    setPickupCodes({});
    setVouchersNextCursor(null);
    setAssociationNotice("");
    setOrdersError(null);
    setQuotesError(null);
    setAppointmentsError(null);
    setAfterSalesError(null);
    setInvoicesError(null);
    setProfilesError(null);
    setNextCursors({
      orders: null,
      quotes: null,
      appointments: null,
      aftersales: null,
      invoices: null,
    });
  }, [tabCache, userId]);

  useEffect(() => {
    void loadTab(activeTab, false);
  }, [activeTab, loadTab]);

  const handleLoadMore = useCallback(
    async (
      kind: "orders" | "quotes" | "appointments" | "aftersales" | "invoices",
    ) => {
      const cursor = nextCursors[kind];
      if (!cursor || loadingMoreKind) return;
      const { epoch, signal, finish } = branchRequest();
      setLoadingMoreKind(kind);
      try {
        if (kind === "orders") {
          const page = await storefrontApi.loadBuyerOrdersPage({ cursor, signal });
          if (!isCurrent(epoch)) return;
          setOrders((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
          });
          setNextCursors((prev) => ({ ...prev, orders: page.nextCursor }));
          const hydrated = await hydrateOrderAssociations({
            orders: page.items,
            existingShipments: shipments,
            existingPayments: payments,
            existingVouchers: vouchers,
            existingInvoices: invoices,
            vouchersNextCursor,
            forceHydrateAll: true,
            fetchShipmentsByOrder: (orderId) =>
              storefrontApi.loadBuyerShipmentsPage({ orderId, signal }),
            fetchPaymentsByOrder: (orderId) =>
              storefrontApi.loadBuyerPaymentsPage({ orderId, signal }),
            fetchInvoicesByOrder: (orderId) =>
              storefrontApi.loadBuyerInvoicesPage({ orderId, signal }),
            fetchVouchersPage: (vCursor) =>
              storefrontApi.loadBuyerVouchersPage({ cursor: vCursor, signal }),
          });
          if (!isCurrent(epoch)) return;
          setShipments(hydrated.shipments);
          setPayments(hydrated.payments);
          setVouchers(hydrated.vouchers);
          setInvoices(hydrated.invoices);
          setVouchersNextCursor(hydrated.vouchersNextCursor);
          if (hydrated.vouchersIncomplete) {
            setAssociationNotice(
              "历史银行水单记录较多，部分订单的回单审核状态未完全加载，可点击刷新重试或联系平台核对",
            );
          } else if (hydrated.hadAssociationError) {
            setAssociationNotice(
              "部分新增页订单的物流、支付或发票关联状态加载失败，请点击刷新重试",
            );
          }
          await hydrateLinkedMetadata(
            epoch,
            page.items.map((o) => o.merchantId),
            [],
            hydrated.newShipments,
          );
        } else if (kind === "quotes") {
          const page = await storefrontApi.loadBuyerQuotesPage({ cursor, signal });
          if (!isCurrent(epoch)) return;
          setQuotes((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
          });
          setNextCursors((prev) => ({ ...prev, quotes: page.nextCursor }));
          await hydrateLinkedMetadata(
            epoch,
            page.items.map((q) => q.merchantId),
            page.items.map((q) => q.lotId),
            [],
          );
        } else if (kind === "appointments") {
          const page = await storefrontApi.loadBuyerAppointmentsPage({
            cursor,
            signal,
          });
          if (!isCurrent(epoch)) return;
          setAppointments((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
          });
          setNextCursors((prev) => ({ ...prev, appointments: page.nextCursor }));
          await hydrateLinkedMetadata(
            epoch,
            page.items.map((a) => a.merchantId),
            page.items.map((a) => a.lotId),
            [],
          );
        } else if (kind === "aftersales") {
          const page = await storefrontApi.loadBuyerAfterSalesPage({
            cursor,
            signal,
          });
          if (!isCurrent(epoch)) return;
          setAfterSales((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
          });
          setNextCursors((prev) => ({ ...prev, aftersales: page.nextCursor }));
          await hydrateLinkedMetadata(
            epoch,
            page.items.map((a) => a.merchantId),
            [],
            [],
          );
        } else {
          const page = await storefrontApi.loadBuyerInvoicesPage({
            cursor,
            signal,
          });
          if (!isCurrent(epoch)) return;
          setInvoices((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
          });
          setNextCursors((prev) => ({ ...prev, invoices: page.nextCursor }));
        }
      } catch (cause) {
        if (isAbortError(cause) || !isCurrent(epoch)) return;
        onNotify(translateStorefrontError(cause, "加载更多记录失败"), "warning");
      } finally {
        finish();
        if (isCurrent(epoch)) setLoadingMoreKind(null);
      }
    },
    [
      branchRequest,
      hydrateLinkedMetadata,
      invoices,
      isCurrent,
      loadingMoreKind,
      nextCursors,
      onNotify,
      payments,
      shipments,
      vouchers,
      vouchersNextCursor,
    ],
  );

  const copyText = (value: string, label: string) => {
    void copyTextToClipboard(value).then((ok) => {
      onNotify(
        ok
          ? `${label}已复制到剪贴板`
          : "当前浏览器限制自动复制，请手动选中复制",
        ok ? "success" : "warning",
      );
    });
  };

  const latestVoucherByOrderId = useMemo(() => {
    const latestByPayment = new Map<string, BuyerVoucher>();
    for (const v of vouchers) {
      const prev = latestByPayment.get(v.paymentId);
      if (
        !prev ||
        (v.state === "SUBMITTED" && prev.state !== "SUBMITTED") ||
        (prev.state !== "SUBMITTED" &&
          (String(v.submittedAt ?? "") > String(prev.submittedAt ?? "") ||
            v.version >= prev.version))
      ) {
        latestByPayment.set(v.paymentId, v);
      }
    }
    const orderMap = new Map<string, BuyerVoucher>();
    for (const p of payments) {
      const matched = latestByPayment.get(p.id);
      if (matched) {
        orderMap.set(p.orderId, matched);
      }
    }
    return orderMap;
  }, [payments, vouchers]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    const sorted = [...orders].sort((a, b) =>
      String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
    );
    return sorted.filter((o) => {
      if (orderBucket !== "ALL" && orderStatusInfo(o).bucket !== orderBucket) {
        return false;
      }
      if (q) {
        const shopName = shopsById[o.merchantId]?.shopName ?? "";
        const lineTitles = o.lines.map((l) => l.title).join(" ");
        const docShort = shortDocNo(o.id).toLowerCase();
        const hay = `${o.id} ${docShort} ${shopName} ${lineTitles}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, orderBucket, orderSearch, shopsById]);

  const ordersById = useMemo(() => {
    const map = new Map<string, BuyerOrder>();
    for (const order of orders) {
      map.set(order.id, order);
    }
    return map;
  }, [orders]);

  const invoicesByOrder = useMemo(() => {
    const map = new Map<string, InvoiceRequestItem>();
    for (const inv of invoices) {
      map.set(inv.orderId, inv);
    }
    return map;
  }, [invoices]);

  const handleCancelOrder = async (orderId: string) => {
    setActionBusyId(orderId);
    try {
      await storefrontApi.cancelOrder(orderId);
      onNotify("订单已取消，预占库存已释放", "info");
      await loadAll();
      onDataChanged?.();
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "取消订单失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const handleConfirmReceive = async (shipment: BuyerShipment, cumulative: Record<string, number>) => {
    setActionBusyId(shipment.id);
    try {
      await storefrontApi.receiveShipment(shipment.id, cumulative);
      onNotify("已登记本次签收", "success");
      await loadAll();
      onDataChanged?.();
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "确认收货失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const handleReorder = async (order: BuyerOrder) => {
    setActionBusyId(`reorder_${order.id}`);
    try {
      await onReorder(
        order.lines.map((l) => ({
          listingId: l.listingId,
          quantity: l.quantity,
        })),
      );
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "再次加购失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const openTrackingModal = async (shipment: BuyerShipment) => {
    setTrackingTarget(shipment);
    setTrackingData(null);
    setTrackingNotice("");
    setTrackingLoading(true);
    try {
      const result = await storefrontApi.loadTracking(shipment.id);
      setTrackingData(result);
    } catch (cause) {
      setTrackingNotice(
        translateStorefrontError(
          cause,
          "包裹已由承运商揽收发出，可凭上方运单号查询实时物流动态",
        ),
      );
    } finally {
      setTrackingLoading(false);
    }
  };

  const submitSaveStandaloneProfile = async (event: FormEvent) => {
    event.preventDefault();
    setInvProfileBusy(true);
    setInvProfileError("");
    try {
      await storefrontApi.saveInvoiceProfile({
        invoiceType: invType,
        buyerKind: invType === "SPECIAL" ? "ENTERPRISE" : invBuyerKind,
        title: invTitle.trim(),
        taxId: invTaxId.trim(),
        email: invEmail.trim(),
        bankName: invBankName.trim(),
        bankAccount: invBankAccount.trim(),
        registerAddress: invRegAddress.trim(),
        registerPhone: invRegPhone.trim(),
      });
      onNotify("开票抬头已保存", "success");
      setShowProfileCreator(false);
      setInvTitle("");
      setInvTaxId("");
      setInvEmail("");
      await loadAll();
    } catch (cause) {
      setInvProfileError(translateStorefrontError(cause, "保存开票抬头失败"));
    } finally {
      setInvProfileBusy(false);
    }
  };

  const handleAcceptAndOrderQuote = async (quote: BuyerQuote) => {
    setActionBusyId(quote.id);
    try {
      if (quote.state === "ISSUED" || quote.state === "QUOTED") {
        await storefrontApi.acceptQuotation(quote.id);
        await loadAll();
        onDataChanged?.();
      }
      onCheckoutWithQuote([
        {
          listingId: quote.lotId,
          quantity: quote.quantity,
          quotationId: quote.id,
        },
      ]);
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "确认报价失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const handleWithdrawQuote = async (quoteId: string) => {
    setActionBusyId(quoteId);
    try {
      await storefrontApi.withdrawQuote(quoteId);
      onNotify("已撤回该清仓议价单", "info");
      await loadAll();
      onDataChanged?.();
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "撤回询价失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const handleCancelAppointment = async (appointmentId: string) => {
    setActionBusyId(appointmentId);
    try {
      await storefrontApi.cancelAppointment(appointmentId);
      onNotify("已取消该看货预约", "info");
      await loadAll();
      onDataChanged?.();
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "取消预约失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const pendingPayCount = orders.filter(
    (o) => orderStatusInfo(o).bucket === "PENDING_PAY",
  ).length;
  const pendingReceiveCount = orders.filter(
    (o) => orderStatusInfo(o).bucket === "PENDING_RECEIVE",
  ).length;
  const issuedQuoteCount = quotes.filter((q) => q.state === "ISSUED").length;
  const acceptedAptCount = appointments.filter(
    (a) => a.state === "ACCEPTED",
  ).length;

  return (
    <div className="sf-buyer-center sf-container">
      <div className="sf-subpage-nav">
        <button
          type="button"
          className="sf-back-btn"
          onClick={onBackToMarket}
        >
          <SfIcon name="chevronLeft" size={18} />
          返回采购商城
        </button>
        <button
          type="button"
          className="sf-btn sf-btn-ghost sf-btn-sm"
          onClick={() => void loadAll()}
        >
          <SfIcon name="refresh" size={15} />
          刷新状态
        </button>
      </div>

      <div className="sf-center-layout">
        <aside className="sf-center-nav">
          <h3>买家采购中心</h3>
          <button
            type="button"
            className={activeTab === "orders" ? "is-active" : ""}
            onClick={() => onTabChange("orders")}
          >
            <SfIcon name="truck" size={17} />
            <span>我的订单</span>
            {pendingPayCount + pendingReceiveCount > 0 && (
              <em>{pendingPayCount + pendingReceiveCount}</em>
            )}
          </button>
          <button
            type="button"
            className={activeTab === "quotes" ? "is-active" : ""}
            onClick={() => onTabChange("quotes")}
          >
            <SfIcon name="gavel" size={17} />
            <span>议价与看货</span>
            {issuedQuoteCount + acceptedAptCount > 0 && (
              <em>{issuedQuoteCount + acceptedAptCount}</em>
            )}
          </button>
          <button
            type="button"
            className={activeTab === "aftersales" ? "is-active" : ""}
            onClick={() => onTabChange("aftersales")}
          >
            <SfIcon name="shield" size={17} />
            <span>售后与退款</span>
          </button>
          <button
            type="button"
            className={activeTab === "invoices" ? "is-active" : ""}
            onClick={() => onTabChange("invoices")}
          >
            <SfIcon name="invoice" size={17} />
            <span>我的发票</span>
          </button>
          <button
            type="button"
            className={activeTab === "addresses" ? "is-active" : ""}
            onClick={() => onTabChange("addresses")}
          >
            <SfIcon name="location" size={17} />
            <span>收货地址</span>
          </button>
        </aside>

        <div className="sf-center-main">
          {error && <div className="sf-inline-alert">{error}</div>}

          {loading ? (
            <div className="sf-state-box">
              <div className="sf-spinner" />
              <p>正在同步订单与单据…</p>
            </div>
          ) : activeTab === "orders" ? (
            <section className="sf-center-panel">
              <div className="sf-order-toolbar">
                <div className="sf-order-filter-tabs" role="tablist">
                  {(
                    [
                      ["ALL", "全部订单", orders.length],
                      ["PENDING_PAY", "待付款", pendingPayCount],
                      [
                        "PENDING_SHIP",
                        "待发货",
                        orders.filter(
                          (o) => orderStatusInfo(o).bucket === "PENDING_SHIP",
                        ).length,
                      ],
                      ["PENDING_RECEIVE", "待收货·待自提", pendingReceiveCount],
                      [
                        "DONE",
                        "已完成",
                        orders.filter(
                          (o) => orderStatusInfo(o).bucket === "DONE",
                        ).length,
                      ],
                    ] as const
                  ).map(([bucket, label, cnt]) => (
                    <button
                      key={bucket}
                      type="button"
                      role="tab"
                      aria-selected={orderBucket === bucket}
                      className={orderBucket === bucket ? "is-active" : ""}
                      onClick={() => setOrderBucket(bucket)}
                    >
                      {label}
                      {cnt > 0 && <em>{cnt}</em>}
                    </button>
                  ))}
                </div>

                <div className="sf-order-search-box">
                  <SfIcon name="search" size={15} />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="搜商品名称 / 订单号 / 店铺…"
                    aria-label="搜索采购订单"
                  />
                  {orderSearch && (
                    <button
                      type="button"
                      className="sf-search-clear"
                      onClick={() => setOrderSearch("")}
                      aria-label="清空订单搜索"
                    >
                      <SfIcon name="close" size={13} />
                    </button>
                  )}
                </div>
              </div>

              {ordersError && (
                <QueryErrorBanner
                  error={ordersError}
                  title="采购订单加载失败"
                  onRetry={() => void loadAll()}
                />
              )}
              {associationNotice && !ordersError && (
                <div className="sf-inline-notice warning">
                  <span>{associationNotice}</span>
                  <button
                    type="button"
                    className="sf-btn-link"
                    onClick={() => void loadAll()}
                  >
                    重新加载
                  </button>
                </div>
              )}

              {ordersError && filteredOrders.length === 0 ? null : filteredOrders.length === 0 ? (
                <div className="sf-state-box">
                  <h3>
                    {orderSearch.trim()
                      ? "没有匹配的采购订单"
                      : "当前状态下暂无采购订单"}
                  </h3>
                  <p>
                    {orderSearch.trim()
                      ? "请尝试更换关键词或切换到“全部订单”"
                      : "前往源头大市场选购批发好货或企业清仓设备"}
                  </p>
                  {orderSearch.trim() ? (
                    <button
                      type="button"
                      className="sf-btn sf-btn-outline"
                      onClick={() => {
                        setOrderSearch("");
                        setOrderBucket("ALL");
                      }}
                    >
                      清空订单筛选
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sf-btn sf-btn-primary"
                      onClick={onBackToMarket}
                    >
                      前往采购商城
                    </button>
                  )}
                </div>
              ) : (
                <div className="sf-order-list">
                  {filteredOrders.map((order) => {
                    const status = orderStatusInfo(order);
                    const shop = shopsById[order.merchantId];
                    const shopName = shop?.shopName || "认证源头商家";
                    const isSelfOperated =
                      (order.sellerType || shop?.sellerType) === "SELF_OPERATED";
                    const orderShipments = shipments.filter(
                      (s) => s.orderId === order.id,
                    );
                    const isPickup = order.delivery?.method === "PICKUP";
                    const existingInv = invoicesByOrder.get(order.id);
                    const invStatus = existingInv
                      ? invoiceStateLabelOf(existingInv.state)
                      : null;
                    const refundedCents = orderRefundedCents(order);
                    const heldRefundCents = orderHeldRefundCents(order);
                    const netPaidCents = Math.max(
                      0,
                      order.totalCents - refundedCents,
                    );
                    const canResubmitRedFlushed =
                      existingInv?.state === "RED_FLUSHED" && !existingInv.redAmountVerificationRequired &&
                      netPaidCents > 0 &&
                      heldRefundCents === 0;
                    const redFlushedBadgeLabel = existingInv?.redAmountVerificationRequired ? "红冲金额待核" :
                      existingInv?.state === "RED_FLUSHED"
                        ? canResubmitRedFlushed
                          ? "已红冲 · 可重开"
                          : netPaidCents > 0 && heldRefundCents > 0
                            ? "已红冲 · 售后完结后可重开"
                            : "已红冲"
                        : null;
                    const highlighted = highlightOrderId === order.id;
                    const latestVoucher = latestVoucherByOrderId.get(order.id);
                    const voucherPending =
                      order.paymentState !== "PAID" &&
                      latestVoucher?.state === "SUBMITTED";
                    const voucherRejected =
                      order.paymentState !== "PAID" &&
                      order.state === "PENDING_PAYMENT" &&
                      latestVoucher?.state === "REJECTED";
                    const voucherRejectReason = voucherRejected
                      ? (latestVoucher?.bankReference ?? "")
                          .replace(/^REJECT:\s*/i, "")
                          .trim() || "请核实转账流水后重新上传清晰回单"
                      : "";

                    const stepLabels = [
                      "提交订单",
                      "付款确认",
                      isPickup ? "门店备货" : "商家发货",
                      "签收完结",
                    ];

                    return (
                      <article
                        key={order.id}
                        className={`sf-order-card ${highlighted ? "is-highlighted" : ""}`}
                      >
                        <div className="sf-order-card-head">
                          <div className="sf-order-head-left">
                            <button
                              type="button"
                              className="sf-order-shop-btn"
                              onClick={() => onOpenShop(order.merchantId)}
                            >
                              <SellerBadge sellerType={shop?.sellerType} short />
                              <b>{shopName}</b>
                              <span>&gt;</span>
                            </button>
                            <span className="sf-order-no">
                              订单号 <b>{shortDocNo(order.id)}</b>
                              <button
                                type="button"
                                className="sf-copy-mini"
                                onClick={() => copyText(order.id, "订单编号")}
                                title="复制完整订单编号"
                              >
                                <SfIcon name="copy" size={12} />
                                复制
                              </button>
                            </span>
                            <span className="sf-order-time">
                              {formatDateTime(order.createdAt)}
                            </span>
                          </div>
                          <div className="sf-order-head-badges">
                            {voucherPending && (
                              <span className="sf-order-status sf-tone-blue">
                                水单审核中
                              </span>
                            )}
                            {voucherRejected && (
                              <span className="sf-order-status sf-tone-red">
                                水单已驳回
                              </span>
                            )}
                            <span
                              className={`sf-order-status sf-tone-${status.tone}`}
                            >
                              {status.label}
                            </span>
                          </div>
                        </div>

                        {voucherRejected && (
                          <div className="sf-inline-alert">
                            水单已驳回：{voucherRejectReason}（请点击下方「重新上传水单」重新提交）
                          </div>
                        )}

                        {order.state !== "CANCELLED" &&
                          order.state !== "CLOSED" && (
                            <div
                              className="sf-order-stepper"
                              aria-label="订单进度"
                            >
                              {stepLabels.map((lbl, idx) => {
                                const done = idx < status.stepIndex || order.state === "COMPLETED";
                                const current =
                                  idx === status.stepIndex &&
                                  order.state !== "COMPLETED";
                                return (
                                  <div
                                    key={lbl}
                                    className={`sf-order-step-item ${done ? "is-done" : ""} ${current ? "is-current" : ""}`}
                                  >
                                    <span className="sf-order-step-dot">
                                      {done ? "✓" : idx + 1}
                                    </span>
                                    <span className="sf-order-step-label">
                                      {lbl}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                        <div className="sf-order-card-body">
                          <div className="sf-order-lines">
                            {order.lines.map((line) => (
                              <div key={line.lineId} className="sf-order-line-row">
                                <OrderPhoto
                                  orderId={order.id}
                                  listingId={line.listingId}
                                  disclosureSnapshot={line.disclosureSnapshot}
                                  title={line.title}
                                />
                                <div className="sf-order-line-title">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenProductById(line.listingId)
                                    }
                                  >
                                    {line.title}
                                  </button>
                                  <small>数量 × {line.quantity}</small>
                                </div>
                                <div className="sf-order-line-subtotal">
                                  ¥{formatYuan(line.goodsCents)}
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="sf-order-total-col">
                            <PriceDisplay cents={order.totalCents} size="md" />
                            <small>
                              {order.freightCents === 0
                                ? "免运费"
                                : `含运费 ¥${formatYuan(order.freightCents)}`}
                            </small>
                            <span className="sf-delivery-chip">
                              {isPickup ? "门店自提" : "快递寄送"}
                            </span>
                          </div>
                        </div>

                        <div className="sf-order-delivery-bar">
                          <SfIcon
                            name={isPickup ? "location" : "truck"}
                            size={15}
                          />
                          {isPickup ? (
                            <span>
                              自提门店：
                              <b>
                                {order.delivery?.pickupPointName || "指定自提点"}
                              </b>
                              {order.delivery?.address
                                ? ` · ${order.delivery.address}`
                                : ""}
                              {order.delivery?.pickupPointHours
                                ? `（营业 ${order.delivery.pickupPointHours}）`
                                : ""}
                            </span>
                          ) : (
                            <span>
                              收货人：{order.delivery?.receiver}（
                              {order.delivery?.phone}） ·{" "}
                              {order.delivery?.address}
                            </span>
                          )}
                        </div>

                        {orderShipments.map((sh) => {
                          const code = pickupCodes[sh.id];
                          const receipt = receiptQuantities(order, orderShipments, sh);
                          const pickupQty = heldRefundCents > 0 ? 0 : Object.entries(receipt.cumulative)
                            .reduce((sum, [line, qty]) => sum + qty - (sh.received?.[line] ?? 0), 0);
                          return (
                            <div key={sh.id} className="sf-shipment-strip">
                              {sh.method === "PICKUP" && sh.state === "READY" ? (
                                <div className="sf-pickup-code-card">
                                  <div className="sf-pickup-code-left">
                                    <span className="sf-pickup-code-badge">
                                      {code && pickupQty > 0 ? `本次可提 ${pickupQty} 件`
                                        : pickupQty > 0 ? "取码核实本次可提数量" : "当前暂无可提数量"}
                                    </span>
                                    <p>
                                      提货点：
                                      {sh.pickupLocation ||
                                        order.delivery?.pickupPointName ||
                                        order.delivery?.address}
                                    </p>
                                    {receipt.blocked.length > 0 && <small>其余待核实件数暂不可提</small>}
                                    {sh.pickupExpiresAt && (
                                      <small>
                                        请在{" "}
                                        {formatDateTime(sh.pickupExpiresAt)}{" "}
                                        前到店核销
                                      </small>
                                    )}
                                  </div>
                                  <div className="sf-pickup-code-right">
                                    <span className="sf-pickup-code-label">
                                      8位自提核销码
                                    </span>
                                    {pickupQty === 0 ? null : code ? (
                                      <div className="sf-pickup-digits">
                                        <strong>{formatSpacedCode(code)}</strong>
                                        <button
                                          type="button"
                                          className="sf-btn sf-btn-outline sf-btn-sm"
                                          onClick={() =>
                                            copyText(code, "8位自提码")
                                          }
                                        >
                                          复制提货码
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-primary sf-btn-sm"
                                        onClick={() =>
                                          void storefrontApi
                                            .loadPickupCode(sh.id)
                                            .then((c) =>
                                              setPickupCodes((prev) => ({
                                                ...prev,
                                                [sh.id]: c,
                                              })),
                                            )
                                            .catch((cause) => setError(translateStorefrontError(cause, "读取提货码失败")))
                                        }
                                      >
                                        查看自提码
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <div className="sf-ship-row">
                                  <div>
                                    <b>
                                      {shipmentStatusLabelOf(
                                        sh.method,
                                        sh.state,
                                      )}
                                    </b>
                                    {sh.method === "SHIP" && sh.trackingNo && (
                                      <span>
                                        {" "}
                                        · {sh.carrier} {sh.trackingNo}
                                      </span>
                                    )}
                                  </div>
                                  <div className="sf-ship-row-actions">
                                    {sh.method === "SHIP" && (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          void openTrackingModal(sh)
                                        }
                                      >
                                        物流轨迹
                                      </button>
                                    )}
                                    {receipt.blocked.length > 0 && <small>部分商品的历史退款正在核实包裹归属</small>}
                                    {sh.method === "SHIP" && Object.keys(receipt.cumulative).length > 0 && (
                                      <InlinePopconfirm
                                        prompt={receipt.blocked.length ? "仅确认无争议商品已验收？" : "确认已验收无误？"}
                                        disabled={actionBusyId === sh.id}
                                        triggerClassName="sf-btn sf-btn-primary sf-btn-sm"
                                        onConfirm={() =>
                                          void handleConfirmReceive(sh, receipt.cumulative)
                                        }
                                      >
                                        {actionBusyId === sh.id
                                          ? "确认中…"
                                          : "确认收货"}
                                      </InlinePopconfirm>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {isPickup &&
                          order.paymentState === "PAID" &&
                          orderShipments.length === 0 &&
                          order.state === "ACTIVE" && (
                            <div className="sf-pickup-waiting-bar">
                              <SfIcon name="clock" size={15} />
                              <span>待门店备货，完成后显示提货码</span>
                            </div>
                          )}

                        <div className="sf-order-card-foot">
                          <div className="sf-order-foot-left">
                            {existingInv && invStatus && (
                              <span
                                className={`sf-inv-status-pill sf-tone-${canResubmitRedFlushed ? "orange" : invStatus.tone}`}
                              >
                                <SfIcon name="invoice" size={13} />
                                {redFlushedBadgeLabel ?? invStatus.label}
                                {existingInv.invoiceNo
                                  ? ` · ${existingInv.state === "RED_FLUSHED" ? "原票号" : "发票号"} ${existingInv.invoiceNo}`
                                  : ""}
                              </span>
                            )}
                          </div>

                          <div className="sf-order-foot-actions">
                            {order.scene === "WHOLESALE" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                disabled={actionBusyId === `reorder_${order.id}`}
                                onClick={() => void handleReorder(order)}
                              >
                                <SfIcon name="cart" size={14} />
                                {actionBusyId === `reorder_${order.id}`
                                  ? "正在加购…"
                                  : "再次采购"}
                              </button>
                            )}

                            {order.state === "PENDING_PAYMENT" &&
                              order.paymentState !== "PAID" && (
                                <>
                                  <InlinePopconfirm
                                    prompt="确认取消？"
                                    disabled={actionBusyId === order.id}
                                    triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                                    onConfirm={() =>
                                      void handleCancelOrder(order.id)
                                    }
                                  >
                                    取消订单
                                  </InlinePopconfirm>
                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-primary sf-btn-sm"
                                    onClick={() => onPayOrder(order)}
                                  >
                                    {voucherRejected
                                      ? "重新上传水单"
                                      : voucherPending
                                        ? "查看收银台"
                                        : "立即付款"}
                                  </button>
                                </>
                              )}

                            {order.paymentState === "PAID" &&
                              order.state !== "CANCELLED" &&
                              order.state !== "CLOSED" && (
                                <>
                                  {isSelfOperated &&
                                    (existingInv?.state === "ISSUED" &&
                                    existingInv.evidenceId ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          void storefrontApi.downloadEvidenceFile(
                                            existingInv.evidenceId!,
                                            `电子发票-${existingInv.invoiceNo || shortDocNo(order.id)}.pdf`,
                                          )
                                        }
                                      >
                                        下载电子发票
                                      </button>
                                    ) : canResubmitRedFlushed ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          setInvoiceModalTarget({
                                            order,
                                            existingInvoice: existingInv,
                                          })
                                        }
                                      >
                                        重新开票
                                      </button>
                                    ) : !existingInv ||
                                      existingInv.state === "REJECTED" ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          setInvoiceModalTarget({
                                            order,
                                            existingInvoice:
                                              existingInv ?? null,
                                          })
                                        }
                                      >
                                        {existingInv?.state === "REJECTED"
                                          ? "重新申请开票"
                                          : "申请开票"}
                                      </button>
                                    ) : null)}

                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-ghost sf-btn-sm"
                                    onClick={() => setAfOrder(order)}
                                  >
                                    申请售后
                                  </button>
                                </>
                              )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                  {nextCursors.orders && (
                    <div className="sf-load-more-bar">
                      <button
                        type="button"
                        className="sf-btn sf-btn-outline"
                        disabled={loadingMoreKind === "orders"}
                        onClick={() => void handleLoadMore("orders")}
                      >
                        {loadingMoreKind === "orders" ? "加载中…" : "加载更多订单"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : activeTab === "quotes" ? (
            <section className="sf-center-panel">
              <div className="sf-inquiry-subtabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={inquirySubTab === "quotes"}
                  className={inquirySubTab === "quotes" ? "is-active" : ""}
                  onClick={() => setInquirySubTab("quotes")}
                >
                  <SfIcon name="gavel" size={16} />
                  <span>我的议价单</span>
                  <em>{quotes.length}</em>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inquirySubTab === "appointments"}
                  className={inquirySubTab === "appointments" ? "is-active" : ""}
                  onClick={() => setInquirySubTab("appointments")}
                >
                  <SfIcon name="calendar" size={16} />
                  <span>预约看货记录</span>
                  <em>{appointments.length}</em>
                </button>
              </div>

              {inquirySubTab === "quotes" ? (
                <>
                  {quotesError && (
                    <QueryErrorBanner
                      error={quotesError}
                      title="清仓议价单加载失败"
                      onRetry={() => void loadAll()}
                    />
                  )}
                  {quotesError && quotes.length === 0 ? null : quotes.length ===
                    0 ? (
                    <div className="sf-state-box">
                      <h3>暂无清仓议价单</h3>
                      <p>
                        在“企业清仓”频道带“可议价”标识的商品详情页可发起出价
                      </p>
                      <button
                        type="button"
                        className="sf-btn sf-btn-primary"
                        onClick={onBackToMarket}
                      >
                        去逛清仓好货
                      </button>
                    </div>
                  ) : (
                    <div className="sf-quote-list">
                      {quotes.map((q) => {
                        const meta = getCachedListingMeta(q.lotId);
                        const shop = shopsById[q.merchantId];
                        const st = quoteStateLabelOf(q.state);
                        const hasPrice = Number(q.goodsTotalCents) > 0;
                        const canWithdrawQuote =
                          q.state === "REQUESTED" ||
                          q.state === "ISSUED" ||
                          q.state === "QUOTED";
                        const canOrderQuote =
                          q.state === "ISSUED" ||
                          q.state === "QUOTED" ||
                          q.state === "ACCEPTED";
                        return (
                          <article key={q.id} className="sf-quote-card">
                            <div className="sf-quote-card-head">
                              <div className="sf-order-head-left">
                                <SellerBadge
                                  sellerType={
                                    shop?.sellerType ?? meta?.sellerType
                                  }
                                  short
                                />
                                <b>
                                  {shop?.shopName ??
                                    meta?.merchantName ??
                                    "清仓卖家"}
                                </b>
                                <span className="sf-order-no">
                                  议价单 {shortDocNo(q.id)}
                                </span>
                              </div>
                              <span
                                className={`sf-order-status sf-tone-${st.tone}`}
                              >
                                {st.label}
                              </span>
                            </div>

                            <div className="sf-quote-card-body">
                              <ProductPhoto
                                listingId={q.lotId}
                                imageId={getCachedListingImage(q.lotId)}
                                title={meta?.title ?? "清仓批次商品"}
                                className="sf-order-thumb"
                              />
                              <div className="sf-quote-info">
                                <button
                                  type="button"
                                  className="sf-quote-title-btn"
                                  onClick={() => onOpenProductById(q.lotId)}
                                >
                                  {meta?.title ?? "企业清仓商品批次"}
                                </button>
                                <small>
                                  意向数量：{q.quantity}{" "}
                                  {q.saleMode === "TAKE_ALL" ? "整批" : "件"}
                                  {q.message ? ` · 留言：${q.message}` : ""}
                                </small>
                                {q.expiresAt && (
                                  <small>
                                    报价有效期至：{formatDateTime(q.expiresAt)}
                                  </small>
                                )}
                              </div>

                              <div className="sf-quote-price-col">
                                {hasPrice ? (
                                  <>
                                    <span>商家正式报价</span>
                                    <PriceDisplay
                                      cents={q.goodsTotalCents}
                                      size="lg"
                                    />
                                  </>
                                ) : (
                                  <span className="sf-muted-note">
                                    等待商家回复报价
                                  </span>
                                )}
                              </div>
                            </div>

                            {(canWithdrawQuote || canOrderQuote) && (
                              <div className="sf-quote-card-foot">
                                {canWithdrawQuote && (
                                  <InlinePopconfirm
                                    prompt="确认撤回该询价单？"
                                    disabled={actionBusyId === q.id}
                                    triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                                    onConfirm={() =>
                                      void handleWithdrawQuote(q.id)
                                    }
                                  >
                                    撤回询价
                                  </InlinePopconfirm>
                                )}
                                {canOrderQuote && (
                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-primary"
                                    disabled={actionBusyId === q.id}
                                    onClick={() =>
                                      void handleAcceptAndOrderQuote(q)
                                    }
                                  >
                                    {actionBusyId === q.id
                                      ? "正在锁定报价…"
                                      : q.state === "ISSUED" ||
                                          q.state === "QUOTED"
                                        ? "接受报价并下单"
                                        : "按议价立即下单"}
                                  </button>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                      {nextCursors.quotes && (
                        <div className="sf-load-more-bar">
                          <button
                            type="button"
                            className="sf-btn sf-btn-outline"
                            disabled={loadingMoreKind === "quotes"}
                            onClick={() => void handleLoadMore("quotes")}
                          >
                            {loadingMoreKind === "quotes" ? "加载中…" : "加载更多议价单"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {appointmentsError && (
                    <QueryErrorBanner
                      error={appointmentsError}
                      title="预约看货记录加载失败"
                      onRetry={() => void loadAll()}
                    />
                  )}
                  {appointmentsError && appointments.length === 0 ? null : appointments.length ===
                    0 ? (
                    <div className="sf-state-box">
                      <h3>暂无预约看货记录</h3>
                      <p>
                        在清仓商品详情页点击“预约看货”即可免费预约到仓实地查验
                      </p>
                      <button
                        type="button"
                        className="sf-btn sf-btn-primary"
                        onClick={onBackToMarket}
                      >
                        去逛清仓设备
                      </button>
                    </div>
                  ) : (
                    <div className="sf-quote-list">
                      {appointments.map((apt) => {
                        const meta = getCachedListingMeta(apt.lotId);
                        const shop = shopsById[apt.merchantId];
                        const st = appointmentStateInfo(apt.state);
                        return (
                          <article key={apt.id} className="sf-quote-card">
                            <div className="sf-quote-card-head">
                              <div className="sf-order-head-left">
                                <SellerBadge
                                  sellerType={
                                    shop?.sellerType ?? meta?.sellerType
                                  }
                                  short
                                />
                                <b>
                                  {shop?.shopName ??
                                    meta?.merchantName ??
                                    "清仓卖家"}
                                </b>
                                <span className="sf-order-no">
                                  预约号 {shortDocNo(apt.id)}
                                </span>
                              </div>
                              <span
                                className={`sf-order-status sf-tone-${st.tone}`}
                              >
                                {st.label}
                              </span>
                            </div>

                            <div className="sf-quote-card-body">
                              <ProductPhoto
                                listingId={apt.lotId}
                                imageId={getCachedListingImage(apt.lotId)}
                                title={meta?.title ?? "清仓看货商品"}
                                className="sf-order-thumb"
                              />
                              <div className="sf-quote-info">
                                <button
                                  type="button"
                                  className="sf-quote-title-btn"
                                  onClick={() => onOpenProductById(apt.lotId)}
                                >
                                  {meta?.title ?? "企业清仓商品批次"}
                                </button>
                                <small>
                                  预约到场时间：
                                  <b>{formatDateTime(apt.requestedAt)}</b>
                                </small>
                                {apt.message && (
                                  <small>预约备注：{apt.message}</small>
                                )}
                                {apt.reply && (
                                  <div className="sf-apt-reply-box">
                                    <b>商家回复：</b>
                                    <span>{apt.reply}</span>
                                  </div>
                                )}
                              </div>
                              <div className="sf-quote-price-col">
                                {(apt.state === "REQUESTED" ||
                                  apt.state === "ACCEPTED") && (
                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-ghost sf-btn-sm"
                                    disabled={actionBusyId === apt.id}
                                    onClick={() =>
                                      void handleCancelAppointment(apt.id)
                                    }
                                  >
                                    取消预约
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="sf-btn sf-btn-outline sf-btn-sm"
                                  onClick={() => onOpenProductById(apt.lotId)}
                                >
                                  查看商品
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                      {nextCursors.appointments && (
                        <div className="sf-load-more-bar">
                          <button
                            type="button"
                            className="sf-btn sf-btn-outline"
                            disabled={loadingMoreKind === "appointments"}
                            onClick={() => void handleLoadMore("appointments")}
                          >
                            {loadingMoreKind === "appointments" ? "加载中…" : "加载更多预约记录"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          ) : activeTab === "aftersales" ? (
            <section className="sf-center-panel">
              <div className="sf-panel-heading">
                <h2>售后与退款</h2>
              </div>

              {afterSalesError && (
                <QueryErrorBanner
                  error={afterSalesError}
                  title="售后退款记录加载失败"
                  onRetry={() => void loadAll()}
                />
              )}

              {afterSalesError && afterSales.length === 0 ? null : afterSales.length ===
                0 ? (
                <div className="sf-state-box">
                  <h3>暂无售后退款单</h3>
                  <p>已付款订单如需退换或退款，可在“我的订单”点击“申请售后”</p>
                </div>
              ) : (
                <div className="sf-quote-list">
                  {afterSales.map((af) => {
                    const shop = shopsById[af.merchantId];
                    const st = afterSalesStateInfo(af.state);
                    const timeline = af.timeline ?? [];

                    return (
                      <article key={af.id} className="sf-quote-card">
                        <div className="sf-quote-card-head">
                          <div className="sf-order-head-left">
                            <b>{shop?.shopName ?? "交易店铺"}</b>
                            <span className="sf-order-no">
                              售后单 {shortDocNo(af.id)} · 关联订单{" "}
                              {shortDocNo(af.orderId)}
                            </span>
                          </div>
                          <span className={`sf-order-status sf-tone-${st.tone}`}>
                            {st.label}
                          </span>
                        </div>

                        <div className="sf-af-card-body">
                          <div>
                            <p>
                              <b>服务类型：</b>
                              {afterSalesTypeLabelOf(af.type)} ·{" "}
                              <b>申请退款金额：</b>¥{allocationYuan(af)}
                            </p>
                            <p>
                              <b>申请原因：</b>
                              {af.reason}
                            </p>
                            {af.returnTracking && (
                              <p>
                                <b>退货物流：</b>
                                {af.returnCarrier} {af.returnTracking}
                              </p>
                            )}
                            {af.decisionReason && (
                              <p className="sf-af-reply">
                                <b>审核说明：</b>
                                {af.decisionReason}
                              </p>
                            )}
                          </div>

                          <div className="sf-af-actions">
                            {(af.state === "APPLIED" ||
                              af.state === "REJECTED" ||
                              af.state === "DISPUTED" || af.state === "RETURN_REQUIRED" || af.state === "APPROVED") && (
                              <InlinePopconfirm
                                prompt="确认撤回售后？"
                                triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                                onConfirm={() =>
                                  void storefrontApi
                                    .withdrawAfterSales(af.id)
                                    .then(() => {
                                      onNotify("已撤回售后申请", "info");
                                      return loadAll();
                                    })
                                    .catch((c) =>
                                      onNotify(
                                        translateStorefrontError(c),
                                        "warning",
                                      ),
                                    )
                                }
                              >
                                撤回申请
                              </InlinePopconfirm>
                            )}
                            {af.state === "RETURN_REQUIRED" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                                onClick={() => setReturnTargetId(af.id)}
                              >
                                填写退货运单号
                              </button>
                            )}
                            {af.state === "REJECTED" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                onClick={() => setDisputeTargetId(af.id)}
                              >
                                申请平台客服介入
                              </button>
                            )}
                          </div>
                        </div>

                        {timeline.length > 0 && (
                          <div className="sf-af-timeline-box">
                            <span className="sf-af-timeline-title">
                              协商处理记录
                            </span>
                            <ul className="sf-af-timeline-list">
                              {timeline.map((item, idx) => {
                                const { actorLabel, actionLabel } =
                                  afterSalesTimelineLabel(
                                    item.actorRole,
                                    item.action,
                                  );
                                return (
                                  <li key={`${item.occurredAt}-${idx}`}>
                                    <span className="sf-af-tl-role">
                                      {actorLabel}
                                    </span>
                                    <b>{actionLabel}</b>
                                    {item.note && (
                                      <span className="sf-af-tl-note">
                                        {item.note}
                                      </span>
                                    )}
                                    <time>{formatDateTime(item.occurredAt)}</time>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        )}

                        {returnTargetId === af.id && (
                          <form
                            className="sf-action-drawer sf-af-inline-drawer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void storefrontApi
                                .returnAfterSales(
                                  af.id,
                                  returnCarrier.trim(),
                                  returnTracking.trim(),
                                )
                                .then(() => {
                                  onNotify("退货物流单号已提交", "success");
                                  setReturnTargetId("");
                                  setReturnTracking("");
                                  return loadAll();
                                })
                                .catch((c) =>
                                  onNotify(
                                    translateStorefrontError(c),
                                    "warning",
                                  ),
                                );
                            }}
                          >
                            <div className="sf-form-row-2">
                              <label>
                                <span>快递公司 *</span>
                                <input
                                  type="text"
                                  value={returnCarrier}
                                  onChange={(e) =>
                                    setReturnCarrier(e.target.value)
                                  }
                                  required
                                />
                              </label>
                              <label>
                                <span>退货运单号 *</span>
                                <input
                                  type="text"
                                  value={returnTracking}
                                  onChange={(e) =>
                                    setReturnTracking(e.target.value)
                                  }
                                  placeholder="请输入快递单号"
                                  required
                                />
                              </label>
                            </div>
                            <div className="sf-action-drawer-foot">
                              <button
                                type="button"
                                className="sf-btn sf-btn-ghost sf-btn-sm"
                                onClick={() => setReturnTargetId("")}
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                              >
                                提交退货物流
                              </button>
                            </div>
                          </form>
                        )}

                        {disputeTargetId === af.id && (
                          <form
                            className="sf-action-drawer sf-af-inline-drawer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void storefrontApi
                                .disputeAfterSales(
                                  af.id,
                                  disputeReason.trim(),
                                )
                                .then(() => {
                                  onNotify("已提交平台客服仲裁", "success");
                                  setDisputeTargetId("");
                                  setDisputeReason("");
                                  return loadAll();
                                })
                                .catch((c) =>
                                  onNotify(
                                    translateStorefrontError(c),
                                    "warning",
                                  ),
                                );
                            }}
                          >
                            <label>
                              <span>补充申诉说明 *</span>
                              <input
                                type="text"
                                value={disputeReason}
                                onChange={(e) =>
                                  setDisputeReason(e.target.value)
                                }
                                placeholder="请说明需要平台客服核实的情况"
                                required
                              />
                            </label>
                            <div className="sf-action-drawer-foot">
                              <button
                                type="button"
                                className="sf-btn sf-btn-ghost sf-btn-sm"
                                onClick={() => setDisputeTargetId("")}
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                              >
                                确认提交介入
                              </button>
                            </div>
                          </form>
                        )}
                      </article>
                    );
                  })}
                  {nextCursors.aftersales && (
                    <div className="sf-load-more-bar">
                      <button
                        type="button"
                        className="sf-btn sf-btn-outline"
                        disabled={loadingMoreKind === "aftersales"}
                        onClick={() => void handleLoadMore("aftersales")}
                      >
                        {loadingMoreKind === "aftersales" ? "加载中…" : "加载更多售后记录"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : activeTab === "addresses" ? (
            <BuyerAddressBookPanel
              userId={userId}
              orders={orders}
              onNotify={onNotify}
            />
          ) : (
            <section className="sf-center-panel">
              <div className="sf-panel-heading sf-panel-heading-flex">
                <div>
                  <h2>我的发票</h2>
                </div>
                <button
                  type="button"
                  className="sf-btn sf-btn-primary sf-btn-sm"
                  onClick={() => {
                    setInvProfileError("");
                    setShowProfileCreator((prev) => !prev);
                  }}
                >
                  {showProfileCreator ? "收起新增表单" : "+ 新增开票抬头"}
                </button>
              </div>

              {(invoicesError || profilesError) && (
                <QueryErrorBanner
                  error={invoicesError ?? profilesError}
                  title="发票与开票抬头加载失败"
                  onRetry={() => void loadAll()}
                />
              )}

              {showProfileCreator && (
                <form
                  className="sf-action-drawer sf-invoice-profile-form"
                  onSubmit={submitSaveStandaloneProfile}
                >
                  <div className="sf-form-row-2">
                    <label>
                      <span>发票类型</span>
                      <select
                        value={invType}
                        onChange={(e) =>
                          setInvType(e.target.value as "NORMAL" | "SPECIAL")
                        }
                      >
                        <option value="NORMAL">增值税普通发票（电子）</option>
                        <option value="SPECIAL">增值税专用发票</option>
                      </select>
                    </label>
                    {invType === "NORMAL" && (
                      <label>
                        <span>抬头类型</span>
                        <select
                          value={invBuyerKind}
                          onChange={(e) =>
                            setInvBuyerKind(
                              e.target.value as "ENTERPRISE" | "PERSONAL",
                            )
                          }
                        >
                          <option value="ENTERPRISE">企业 / 机构单位</option>
                          <option value="PERSONAL">个人</option>
                        </select>
                      </label>
                    )}
                  </div>

                  <div className="sf-form-row-2">
                    <label>
                      <span>发票抬头名称 *</span>
                      <input
                        type="text"
                        value={invTitle}
                        onChange={(e) => setInvTitle(e.target.value)}
                        placeholder="如：杭州某某商业管理有限公司"
                        required
                      />
                    </label>
                    {(invType === "SPECIAL" ||
                      invBuyerKind === "ENTERPRISE") && (
                      <label>
                        <span>纳税人识别号（15~20位）*</span>
                        <input
                          type="text"
                          value={invTaxId}
                          onChange={(e) => setInvTaxId(e.target.value)}
                          placeholder="91330102MA27XXXXXX"
                          required
                        />
                      </label>
                    )}
                  </div>

                  <label>
                    <span>收票电子邮箱（选填）</span>
                    <input
                      type="email"
                      value={invEmail}
                      onChange={(e) => setInvEmail(e.target.value)}
                      placeholder="finance@company.com"
                    />
                  </label>

                  {invType === "SPECIAL" && (
                    <div className="sf-form-row-2">
                      <label>
                        <span>开户银行 *</span>
                        <input
                          type="text"
                          value={invBankName}
                          onChange={(e) => setInvBankName(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>银行账号 *</span>
                        <input
                          type="text"
                          value={invBankAccount}
                          onChange={(e) => setInvBankAccount(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>注册地址 *</span>
                        <input
                          type="text"
                          value={invRegAddress}
                          onChange={(e) => setInvRegAddress(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>注册电话 *</span>
                        <input
                          type="text"
                          value={invRegPhone}
                          onChange={(e) => setInvRegPhone(e.target.value)}
                          required
                        />
                      </label>
                    </div>
                  )}

                  {invProfileError && (
                    <div className="sf-inline-alert">{invProfileError}</div>
                  )}

                  <div className="sf-action-drawer-foot">
                    <button
                      type="submit"
                      className="sf-btn sf-btn-primary sf-btn-sm"
                      disabled={invProfileBusy}
                    >
                      {invProfileBusy ? "正在保存…" : "保存开票抬头"}
                    </button>
                  </div>
                </form>
              )}

              <div className="sf-profile-grid">
                {profiles.map((prof) => (
                  <div key={prof.id} className="sf-profile-card">
                    <div>
                      <div className="sf-profile-card-head">
                        <b>{prof.title}</b>
                        <span className="sf-tag sf-tag-neutral">
                          {prof.invoiceType === "SPECIAL"
                            ? "增值税专票"
                            : "电子普票"}
                        </span>
                      </div>
                      {prof.taxId && <p>税号：{prof.taxId}</p>}
                      {prof.email && <small>收票邮箱：{prof.email}</small>}
                    </div>
                    <InlinePopconfirm
                      prompt="确认删除抬头？"
                      triggerClassName="sf-cart-del-btn"
                      onConfirm={() =>
                        void storefrontApi
                          .deleteInvoiceProfile(prof.id)
                          .then(() => {
                            onNotify("开票抬头已删除", "info");
                            return loadAll();
                          })
                          .catch((c) =>
                            onNotify(translateStorefrontError(c), "warning"),
                          )
                      }
                    >
                      <SfIcon name="trash" size={14} />
                      删除
                    </InlinePopconfirm>
                  </div>
                ))}
                {profiles.length === 0 &&
                  !profilesError &&
                  !showProfileCreator && (
                    <div className="sf-inline-notice">
                      暂无开票抬头
                    </div>
                  )}
              </div>

              {invoices.length > 0 ? (
                <div className="sf-invoice-records">
                  <h3>开票申请记录</h3>
                  <div className="sf-quote-list">
                    {invoices.map((inv) => {
                      const st = invoiceStateLabelOf(inv.state);
                      const linkedOrder = ordersById.get(inv.orderId) ?? null;
                      const linkedRefunded = linkedOrder
                        ? orderRefundedCents(linkedOrder)
                        : 0;
                      const linkedHeld = linkedOrder
                        ? orderHeldRefundCents(linkedOrder)
                        : 0;
                      const linkedNetPaid = linkedOrder
                        ? Math.max(0, linkedOrder.totalCents - linkedRefunded)
                        : 0;
                      const canResubmitRedFlushed =
                        inv.state === "RED_FLUSHED" && !inv.redAmountVerificationRequired &&
                        Boolean(linkedOrder) &&
                        linkedNetPaid > 0 &&
                        linkedHeld === 0;
                      const stateText = inv.redAmountVerificationRequired ? "红冲金额待核" :
                        inv.state === "RED_FLUSHED"
                          ? canResubmitRedFlushed
                            ? `已红冲 · 可开 ¥${formatYuan(linkedNetPaid)}`
                            : linkedOrder && linkedNetPaid > 0 && linkedHeld > 0
                              ? "已红冲 · 售后完结后可重开"
                              : "已红冲"
                          : st.label;

                      return (
                        <div key={inv.id} className="sf-profile-card">
                          <div className="sf-inv-record-main">
                            <b>
                              {inv.title} · ¥{formatYuan(inv.amountCents)}
                            </b>
                            <p>
                              关联订单 {shortDocNo(inv.orderId)} · {stateText}
                              {inv.invoiceNo
                                ? ` · ${inv.state === "RED_FLUSHED" ? "原票号" : "发票号"} ${inv.invoiceNo}`
                                : ""}
                              {inv.redFlushInvoiceNo
                                ? ` · 红字票号 ${inv.redFlushInvoiceNo}`
                                : ""}
                            </p>
                            {inv.rejectReason && (
                              <small className="sf-cart-line-warn">
                                驳回说明：{inv.rejectReason}
                              </small>
                            )}
                            {inv.redFlushReason && (
                              <small className="sf-inv-redflush-note">
                                红冲说明：{inv.redFlushReason}
                              </small>
                            )}
                          </div>
                          {(inv.invoiceNo || inv.redFlushInvoiceNo || Boolean(inv.history?.length)) && <InvoiceHistory key={inv.id + ":" + inv.version}
                            load={() => storefrontApi.loadInvoiceDetail(inv.id)}
                            download={(id, number) => storefrontApi.downloadEvidenceFile(id, number + ".pdf")} />}
                          <div className="sf-inv-record-actions">
                            {inv.state === "ISSUED" && inv.evidenceId && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                onClick={() =>
                                  void storefrontApi.downloadEvidenceFile(
                                    inv.evidenceId!,
                                    `电子发票-${inv.invoiceNo || shortDocNo(inv.orderId)}.pdf`,
                                  )
                                }
                              >
                                下载发票 PDF
                              </button>
                            )}
                            {canResubmitRedFlushed && linkedOrder && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                                onClick={() =>
                                  setInvoiceModalTarget({
                                    order: linkedOrder,
                                    existingInvoice: inv,
                                  })
                                }
                              >
                                重新开票
                              </button>
                            )}
                            {inv.state === "REJECTED" && linkedOrder && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                onClick={() =>
                                  setInvoiceModalTarget({
                                    order: linkedOrder,
                                    existingInvoice: inv,
                                  })
                                }
                              >
                                重新申请开票
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {nextCursors.invoices && (
                      <div className="sf-load-more-bar">
                        <button
                          type="button"
                          className="sf-btn sf-btn-outline"
                          disabled={loadingMoreKind === "invoices"}
                          onClick={() => void handleLoadMore("invoices")}
                        >
                          {loadingMoreKind === "invoices" ? "加载中…" : "加载更多开票记录"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : !invoicesError ? (
                <div className="sf-invoice-records">
                  <h3>开票申请记录</h3>
                  <div className="sf-inline-notice">
                    暂无开票记录
                  </div>
                </div>
              ) : null}
            </section>
          )}
        </div>
      </div>

      <TrackingDetailModal
        shipment={trackingTarget}
        loading={trackingLoading}
        data={trackingData}
        notice={trackingNotice}
        onCopy={copyText}
        onClose={() => setTrackingTarget(null)}
      />

      <InvoiceRequestModal
        order={invoiceModalTarget?.order ?? null}
        existingInvoice={invoiceModalTarget?.existingInvoice ?? null}
        profiles={profiles}
        onClose={() => setInvoiceModalTarget(null)}
        onSubmitted={loadAll}
        onNotify={onNotify}
      />

      <AfterSalesOpenModal
        order={afOrder}
        shipments={shipments}
        onClose={() => setAfOrder(null)}
        onSubmitted={async () => {
          onTabChange("aftersales");
          await loadAll();
        }}
        onNotify={onNotify}
      />
    </div>
  );
}

function lineBudgetRemainingQty(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
): number {
  const held = Number(order.refundBudget?.heldQty?.[lineId] ?? 0);
  const paid = Number(order.refundBudget?.paidQty?.[lineId] ?? 0);
  return Math.max(0, lineQty - held - paid);
}

function AfterSalesOpenModal({
  order,
  shipments,
  onClose,
  onSubmitted,
  onNotify,
}: {
  order: BuyerOrder | null;
  shipments: BuyerShipment[];
  onClose: () => void;
  onSubmitted: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [afType, setAfType] = useState<"REFUND_ONLY" | "RETURN_REFUND">(
    "REFUND_ONLY",
  );
  const [afReason, setAfReason] = useState("");
  const [refundTarget, setRefundTarget] = useState("");
  const [afQtys, setAfQtys] = useState<Record<string, string>>({});
  const [afFiles, setAfFiles] = useState<File[]>([]);
  const [afIncludeFreight, setAfIncludeFreight] = useState(false);
  const [modalError, setModalError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const totalReceivedQty = useMemo(() => {
    if (!order) return 0;
    return Object.values(order.received ?? {}).reduce(
      (s, n) => s + Number(n ?? 0),
      0,
    );
  }, [order]);

  const totalShippedQty = useMemo(() => {
    if (!order) return 0;
    return Object.values(order.shipped ?? {}).reduce(
      (s, n) => s + Number(n ?? 0),
      0,
    );
  }, [order]);

  const refundableFreightCents = useMemo(() => {
    if (!order) return 0;
    return Math.max(
      0,
      order.freightCents -
        Number(order.refundBudget?.freightHeld ?? 0) -
        Number(order.refundBudget?.freightPaid ?? 0),
    );
  }, [order]);

  useEffect(() => {
    if (!order) return;
    setAfType("REFUND_ONLY");
    setAfReason("");
    setRefundTarget("");
    setAfFiles([]);
    setModalError("");
    const defaults: Record<string, string> = {};
    for (const line of order.lines) {
      const rem = lineBudgetRemainingQty(order, line.lineId, line.quantity);
      defaults[line.lineId] = String(rem);
    }
    setAfQtys(defaults);
  }, [order]);

  useEffect(() => {
    if (!order) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, onClose]);

  const canIncludeFreight = useMemo(() => {
    if (!order || refundableFreightCents <= 0 || totalShippedQty > 0) {
      return false;
    }
    return order.lines.every((line) => {
      const rem = lineBudgetRemainingQty(order, line.lineId, line.quantity);
      const val = Math.floor(Number(afQtys[line.lineId] ?? "0") || 0);
      return val === rem && rem === line.quantity - Number(order.refundBudget?.paidQty?.[line.lineId] ?? 0);
    });
  }, [afQtys, order, refundableFreightCents, totalShippedQty]);

  useEffect(() => {
    setAfIncludeFreight(canIncludeFreight);
  }, [canIncludeFreight]);

  if (!order) return null;

  const switchAfType = (nextType: "REFUND_ONLY" | "RETURN_REFUND") => {
    if (nextType === "RETURN_REFUND" && totalReceivedQty === 0) return;
    setAfType(nextType);
    setModalError("");
    if (nextType === "RETURN_REFUND") {
      setAfQtys((prev) => {
        const next: Record<string, string> = {};
        for (const line of order.lines) {
          const rem = lineBudgetRemainingQty(order, line.lineId, line.quantity);
          const rec = Number(order.received?.[line.lineId] ?? 0);
          const maxQty = Math.min(rem, rec);
          const cur = Math.max(
            0,
            Math.floor(Number(prev[line.lineId] ?? "0") || 0),
          );
          next[line.lineId] = String(Math.min(cur || maxQty, maxQty));
        }
        return next;
      });
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!afReason.trim()) {
      setModalError("请简要填写申请退款或售后的具体原因");
      return;
    }
    if (afFiles.length === 0) {
      setModalError("请至少上传 1 张现场问题实拍照片（最多 8 张）");
      return;
    }

    const quantities: Record<string, number> = {};
    for (const line of order.lines) {
      const rem = lineBudgetRemainingQty(order, line.lineId, line.quantity);
      const rec = Number(order.received?.[line.lineId] ?? 0);
      const maxAllowed = afType === "RETURN_REFUND" ? Math.min(rem, rec) : rem;
      const raw = Math.floor(Number(afQtys[line.lineId] ?? "0") || 0);
      if (raw > maxAllowed) {
        setModalError(
          `商品「${line.title}」最多可退 ${maxAllowed} 件，请调整数量`,
        );
        return;
      }
      if (raw > 0) {
        quantities[line.lineId] = raw;
      }
    }

    if (Object.keys(quantities).length === 0) {
      setModalError("请至少为一项商品填写大于 0 的售后数量");
      return;
    }

    setSubmitting(true);
    setModalError("");
    try {
      const uploaded = await Promise.all(
        afFiles.slice(0, 8).map((file) =>
          storefrontApi.uploadBuyerEvidence(file, "AFTERSALES"),
        ),
      );
      const evidenceIds = uploaded.map((u) => u.id);
      await storefrontApi.openAfterSales({
        orderId: order.id,
        type: afType,
        ...(afType === "REFUND_ONLY" && refundTarget
          ? refundTarget === "POST_RECEIPT" || refundTarget === "PRE_RECEIPT"
            ? { refundPool: refundTarget }
            : { refundPool: "PRE_RECEIPT", shipmentId: refundTarget }
          : {}),
        quantities,
        includeFreight: Boolean(canIncludeFreight && afIncludeFreight),
        reason: afReason.trim(),
        evidenceIds,
      });
      onNotify("售后申请已提交，等待卖家处理", "success");
      onClose();
      await onSubmitted();
    } catch (cause) {
      setModalError(translateStorefrontError(cause, "提交售后申请失败"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal sf-af-open-modal"
        role="dialog"
        aria-modal="true"
        aria-label="申请售后服务"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>申请售后服务（订单 {shortDocNo(order.id)}）</h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭售后窗口"
          >
            <SfIcon name="close" size={18} />
          </button>
        </div>
        <form className="sf-compact-modal-body" onSubmit={handleSubmit}>
          <div className="sf-block-field">
            <span>选择服务类型 *</span>
            <div className="sf-af-type-radios" role="radiogroup">
              <button
                type="button"
                role="radio"
                aria-checked={afType === "REFUND_ONLY"}
                className={`sf-af-radio-card ${afType === "REFUND_ONLY" ? "is-selected" : ""}`}
                onClick={() => switchAfType("REFUND_ONLY")}
              >
                <b>仅退款</b>
                <small>未发货、少件破损或协商免退货退款</small>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={afType === "RETURN_REFUND"}
                disabled={totalReceivedQty === 0}
                className={`sf-af-radio-card ${afType === "RETURN_REFUND" ? "is-selected" : ""} ${totalReceivedQty === 0 ? "is-disabled" : ""}`}
                onClick={() => switchAfType("RETURN_REFUND")}
              >
                <b>退货退款</b>
                <small>
                  {totalReceivedQty === 0
                    ? "包裹签收后可申请退货退款"
                    : "已签收商品寄回退货并退款"}
                </small>
              </button>
            </div>
          </div>

          <div className="sf-block-field">
            <span>申请数量 *</span>
            {afType === "REFUND_ONLY" && totalShippedQty > 0 && (
              <label>退款对应的货物
                <select value={refundTarget} onChange={(event) => setRefundTarget(event.target.value)}>
                  <option value="">自动识别唯一来源</option>
                  <option value="PRE_RECEIPT">未签收商品</option>
                  {totalReceivedQty > 0 && <option value="POST_RECEIPT">已签收商品</option>}
                  {shipments.filter(parcel => parcel.orderId === order.id && parcel.method === "SHIP"
                    && Object.entries(parcel.quantities).some(([line, qty]) => qty >
                      (parcel.received?.[line] ?? 0) + (parcel.inTransitRefunded?.[line] ?? 0)))
                    .map(parcel => <option key={parcel.id} value={parcel.id}>
                      在途包裹 · {parcel.carrier} {parcel.trackingNo || parcel.id}
                    </option>)}
                </select>
              </label>
            )}
            <div className="sf-af-lines-picker">
              {order.lines.map((line) => {
                const rem = lineBudgetRemainingQty(
                  order,
                  line.lineId,
                  line.quantity,
                );
                const rec = Number(order.received?.[line.lineId] ?? 0);
                const maxLineQty =
                  afType === "RETURN_REFUND" ? Math.min(rem, rec) : rem;
                return (
                  <div key={line.lineId} className="sf-af-line-pick">
                    <div className="sf-af-line-pick-title">
                      <b>{line.title}</b>
                      <small>
                        {afType === "RETURN_REFUND"
                          ? `已签收 ${rec} · 最多可退 ${maxLineQty}`
                          : `最多可退 ${maxLineQty}`}
                      </small>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={maxLineQty}
                      disabled={maxLineQty <= 0}
                      value={afQtys[line.lineId] ?? "0"}
                      onChange={(e) =>
                        setAfQtys((prev) => ({
                          ...prev,
                          [line.lineId]: e.target.value,
                        }))
                      }
                      aria-label={`${line.title} 售后数量`}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {order.freightCents > 0 && (
            <div className="sf-af-freight-row">
              <label className="sf-af-freight-toggle">
                <input
                  type="checkbox"
                  checked={Boolean(canIncludeFreight && afIncludeFreight)}
                  disabled={!canIncludeFreight}
                  onChange={(e) => setAfIncludeFreight(e.target.checked)}
                />
                <span>
                  包含运费全额退（¥{formatYuan(refundableFreightCents)}）
                </span>
              </label>
              {!canIncludeFreight && (
                <small>整单未发货且全量退款时自动退还运费</small>
              )}
            </div>
          )}

          <label className="sf-block-field">
            <span>售后原因说明 *</span>
            <textarea
              rows={2}
              value={afReason}
              onChange={(e) => setAfReason(e.target.value)}
              placeholder="请说明商品问题或退款协商情况，便于卖家快速处理"
              required
            />
          </label>

          <div className="sf-block-field">
            <span>现场问题实拍图 *（必传，最多 8 张）</span>
            <MultiImageUploadGrid
              files={afFiles}
              maxCount={8}
              onFilesChange={(next) => {
                setAfFiles(next);
                setModalError("");
              }}
            />
          </div>

          {modalError && <div className="sf-inline-alert">{modalError}</div>}

          <div className="sf-compact-modal-foot">
            <button
              type="button"
              className="sf-btn sf-btn-ghost"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              className="sf-btn sf-btn-primary"
              disabled={submitting}
            >
              {submitting ? "正在上传并提交…" : "提交售后申请"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
