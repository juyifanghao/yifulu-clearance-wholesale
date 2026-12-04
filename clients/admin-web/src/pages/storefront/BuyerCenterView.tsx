import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { receiptQuantities } from "../../domain/receiptQuantities";
import { InvoiceHistory } from "../../components/InvoiceHistory";
import { QueryErrorBanner } from "../../components/ui";
import { copyTextToClipboard } from "../../utils/clipboard";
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
  describeInvoiceSummary,
  formatBuyerInvoiceReason,
} from "../../domain/invoicePresentation";
import {
  nextExpiryDelayMs,
  resolveQuoteValidity,
} from "../../domain/clearanceValidity";
import {
  isActivePickupCodeCandidate,
  isPickupShipmentExpired,
  selectPrefetchablePickupShipments,
} from "../../domain/pickupCodeValidity";
import {
  afterSalesStateInfo,
  afterSalesTimelineLabel,
  afterSalesTypeLabelOf,
  appointmentStateInfo,
  deriveReturnShipmentDeadlineIso,
  formatDateTime,
  formatYuan,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  orderRefundedCents,
  orderStatusInfo,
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
import { InlinePopconfirm } from "./StorefrontWidgets";
import {
  InvoiceRequestModal,
  TrackingDetailModal,
} from "./BuyerCenterModals";
import { AfterSalesOpenModal } from "./AfterSalesOpenModal";
import { BuyerAddressBookPanel } from "./BuyerAddressBookPanel";
import {
  createKeyedActionGate,
  createLatestRequestGate,
} from "./buyer-center/buyerCenterGuards";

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
  const { nextEpoch, isCurrent } = useRequestEpoch(userId ?? "buyer-center");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ordersError, setOrdersError] = useState<QueryErrorInfo | null>(null);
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
  const [quoteNowMs, setQuoteNowMs] = useState(() => Date.now());
  const [appointments, setAppointments] = useState<BuyerAppointment[]>([]);
  const [afterSales, setAfterSales] = useState<BuyerAfterSales[]>([]);
  const [profiles, setProfiles] = useState<InvoiceProfileItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRequestItem[]>([]);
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
  const [returnFormError, setReturnFormError] = useState("");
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

  const trackingGateRef = useRef(createLatestRequestGate());
  const actionGateRef = useRef(createKeyedActionGate());

  useEffect(() => {
    const trackingGate = trackingGateRef.current;
    const actionGate = actionGateRef.current;
    trackingGate.activate();
    actionGate.activate();
    return () => {
      trackingGate.dispose();
      actionGate.dispose();
    };
  }, []);

  const closeTrackingModal = useCallback(() => {
    trackingGateRef.current.invalidate();
    setTrackingTarget(null);
    setTrackingLoading(false);
    setTrackingData(null);
    setTrackingNotice("");
  }, []);

  const resetStandaloneProfileFields = useCallback(() => {
    setInvType("NORMAL"); setInvBuyerKind("ENTERPRISE"); setInvTitle("");
    setInvTaxId(""); setInvEmail(""); setInvBankName("");
    setInvBankAccount(""); setInvRegAddress(""); setInvRegPhone("");
    setInvProfileError("");
  }, []);

  useEffect(() => {
    actionGateRef.current.resetSession();
    setActionBusyId("");
    setInvProfileBusy(false);
  }, [userId]);

  useEffect(() => {
    closeTrackingModal();
    setInvoiceModalTarget(null); setAfOrder(null);
    setReturnTargetId(""); setReturnCarrier("顺丰速运"); setReturnTracking(""); setReturnFormError("");
    setDisputeTargetId(""); setDisputeReason("");
    setShowProfileCreator(false);
    resetStandaloneProfileFields();
  }, [activeTab, userId, closeTrackingModal, resetStandaloneProfileFields]);

  const loadAll = useCallback(async () => {
    const { epoch } = nextEpoch();
    setLoading(true);
    setPickupCodes({});
    setError("");
    try {
      const [
        ordRes,
        shipRes,
        payRes,
        vouRes,
        quoRes,
        aptRes,
        afRes,
        profRes,
        invRes,
      ] = await Promise.allSettled([
        storefrontApi.loadBuyerOrders(),
        storefrontApi.loadBuyerShipments(),
        storefrontApi.loadBuyerPayments(),
        storefrontApi.loadBuyerVouchers(),
        storefrontApi.loadBuyerQuotes(),
        storefrontApi.loadBuyerAppointments(),
        storefrontApi.loadBuyerAfterSales(),
        storefrontApi.loadInvoiceProfiles(),
        storefrontApi.loadBuyerInvoices(),
      ]);

      if (!isCurrent(epoch)) return;

      if (ordRes.status === "fulfilled") {
        setOrders(ordRes.value);
        setOrdersError(null);
      } else {
        setOrdersError(
          classifyQueryError(ordRes.reason, "采购订单加载失败，请稍后重试"),
        );
      }

      if (shipRes.status === "fulfilled") {
        setShipments(shipRes.value);
      }
      if (payRes.status === "fulfilled") {
        setPayments(payRes.value);
      }
      if (vouRes.status === "fulfilled") {
        setVouchers(vouRes.value);
      }

      if (quoRes.status === "fulfilled") {
        setQuotes(quoRes.value);
        setQuotesError(null);
      } else {
        setQuotesError(
          classifyQueryError(quoRes.reason, "清仓议价单加载失败，请稍后重试"),
        );
      }

      if (aptRes.status === "fulfilled") {
        setAppointments(aptRes.value);
        setAppointmentsError(null);
      } else {
        setAppointmentsError(
          classifyQueryError(aptRes.reason, "预约看货记录加载失败，请稍后重试"),
        );
      }

      if (afRes.status === "fulfilled") {
        setAfterSales(afRes.value);
        setAfterSalesError(null);
      } else {
        setAfterSalesError(
          classifyQueryError(afRes.reason, "售后与退款单加载失败，请稍后重试"),
        );
      }

      if (profRes.status === "fulfilled") {
        setProfiles(profRes.value);
        setProfilesError(null);
      } else {
        setProfilesError(
          classifyQueryError(profRes.reason, "开票抬头加载失败，请稍后重试"),
        );
      }

      if (invRes.status === "fulfilled") {
        setInvoices(invRes.value);
        setInvoicesError(null);
      } else {
        setInvoicesError(
          classifyQueryError(invRes.reason, "开票记录加载失败，请稍后重试"),
        );
      }

      const loadedOrders = ordRes.status === "fulfilled" ? ordRes.value : [];
      const loadedShipments =
        shipRes.status === "fulfilled" ? shipRes.value : [];
      const loadedQuotes = quoRes.status === "fulfilled" ? quoRes.value : [];
      const loadedApts = aptRes.status === "fulfilled" ? aptRes.value : [];
      const loadedAf = afRes.status === "fulfilled" ? afRes.value : [];

      const merchantIds = Array.from(
        new Set([
          ...loadedOrders.map((o) => o.merchantId),
          ...loadedQuotes.map((q) => q.merchantId),
          ...loadedApts.map((a) => a.merchantId),
          ...loadedAf.map((a) => a.merchantId),
        ]),
      ).filter(Boolean);

      if (merchantIds.length > 0) {
        const shopEntries = await Promise.allSettled(
          merchantIds.map(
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

      const lotIds = Array.from(
        new Set([
          ...loadedQuotes.map((q) => q.lotId),
          ...loadedApts.map((a) => a.lotId),
        ]),
      ).filter(Boolean);
      if (lotIds.length > 0) {
        await storefrontApi.ensureListingImages(lotIds);
        if (!isCurrent(epoch)) return;
      }

      const prefetchNowMs = Date.now();
      const readyPickupShipments = selectPrefetchablePickupShipments(
        loadedShipments,
        loadedOrders,
        prefetchNowMs,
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
        setPickupCodes(codeMap);
      } else {
        setPickupCodes({});
      }
    } catch (cause) {
      if (!isCurrent(epoch)) return;
      setError(translateStorefrontError(cause, "采购单据加载失败"));
    } finally {
      if (isCurrent(epoch)) {
        setLoading(false);
      }
    }
  }, [isCurrent, nextEpoch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  const paymentByOrderId = useMemo(() => {
    const map = new Map<string, BuyerPayment>();
    for (const p of payments) {
      const prev = map.get(p.orderId);
      if (!prev || (p.state === "SUCCEEDED" && prev.state !== "SUCCEEDED")) {
        map.set(p.orderId, p);
      }
    }
    return map;
  }, [payments]);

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
      if (
        orderBucket !== "ALL" &&
        orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket !== orderBucket
      ) {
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
  }, [orders, orderBucket, orderSearch, paymentByOrderId, shopsById]);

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

  const runLockedAction = (lockKey: string, busyId: string, task: (epoch: number) => Promise<void>) =>
    actionGateRef.current.runExclusive(lockKey, task, (busy) => {
      if (!busyId) return;
      setActionBusyId((prev) => (busy ? busyId : prev === busyId ? "" : prev));
    });

  const runBuyerMutation = (
    lockKey: string, busyId: string, exec: () => Promise<unknown>,
    successMsg: string, successTone: "success" | "info",
    errorFallback?: string, notifyChanged = false,
  ) =>
    runLockedAction(lockKey, busyId, async (epoch) => {
      try {
        await exec();
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify(successMsg, successTone);
        await loadAll();
        if (notifyChanged && actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, errorFallback), "warning");
        }
      }
    });

  const handleCancelOrder = (orderId: string) =>
    runBuyerMutation(`cancel:${orderId}`, orderId, () => storefrontApi.cancelOrder(orderId), "订单已取消，预占库存已释放", "info", "取消订单失败", true);

  const handleConfirmReceive = (shipment: BuyerShipment, cumulative: Record<string, number>) =>
    runBuyerMutation(`receive:${shipment.id}`, shipment.id, () => storefrontApi.receiveShipment(shipment.id, cumulative), "已登记本次签收", "success", "确认收货失败", true);

  const handleReorder = (order: BuyerOrder) =>
    runLockedAction(`reorder:${order.id}`, `reorder_${order.id}`, async (epoch) => {
      try {
        await onReorder(order.lines.map((l) => ({ listingId: l.listingId, quantity: l.quantity })));
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) onNotify(translateStorefrontError(cause, "再次加购失败"), "warning");
      }
    });

  const openTrackingModal = async (shipment: BuyerShipment) => {
    const seq = trackingGateRef.current.begin();
    setTrackingTarget(shipment);
    setTrackingData(null);
    setTrackingNotice("");
    setTrackingLoading(true);
    try {
      const result = await storefrontApi.loadTracking(shipment.id);
      if (!trackingGateRef.current.isCurrent(seq)) return;
      setTrackingData(result);
    } catch (cause) {
      if (!trackingGateRef.current.isCurrent(seq)) return;
      setTrackingNotice(
        translateStorefrontError(cause, "包裹已由承运商揽收发出，可凭上方运单号查询实时物流动态"),
      );
    } finally {
      if (trackingGateRef.current.isCurrent(seq)) setTrackingLoading(false);
    }
  };

  const submitSaveStandaloneProfile = async (event: FormEvent) => {
    event.preventDefault();
    await actionGateRef.current.runExclusive("saveProfile", async (epoch) => {
      setInvProfileError("");
      try {
        await storefrontApi.saveInvoiceProfile({
          invoiceType: invType, buyerKind: invType === "SPECIAL" ? "ENTERPRISE" : invBuyerKind,
          title: invTitle.trim(), taxId: invTaxId.trim(), email: invEmail.trim(),
          bankName: invBankName.trim(), bankAccount: invBankAccount.trim(),
          registerAddress: invRegAddress.trim(), registerPhone: invRegPhone.trim(),
        });
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("开票抬头已保存", "success");
        setShowProfileCreator(false);
        resetStandaloneProfileFields();
        await loadAll();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) setInvProfileError(translateStorefrontError(cause, "保存开票抬头失败"));
      }
    }, setInvProfileBusy);
  };

  const handleAcceptAndOrderQuote = (quote: BuyerQuote) =>
    runLockedAction(`quote:${quote.id}`, quote.id, async (epoch) => {
      const validity = resolveQuoteValidity(quote);
      if (!validity.canOrder) {
        setQuoteNowMs(Date.now());
        onNotify(validity.buyerInvalidHint || "该议价单已失效，请重新发起议价", "warning");
        return;
      }
      try {
        if (validity.effectiveState === "ISSUED") {
          await storefrontApi.acceptQuotation(quote.id);
          if (!actionGateRef.current.isCurrent(epoch)) return;
          await loadAll();
          if (!actionGateRef.current.isCurrent(epoch)) return;
          onDataChanged?.();
        }
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onCheckoutWithQuote([{ listingId: quote.lotId, quantity: quote.quantity, quotationId: quote.id }]);
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) onNotify(translateStorefrontError(cause, "确认报价失败"), "warning");
      }
    });

  const handleWithdrawQuote = (quoteId: string) =>
    runBuyerMutation(`quote:${quoteId}`, quoteId, () => storefrontApi.withdrawQuote(quoteId), "已撤回该清仓议价单", "info", "撤回询价失败", true);

  const handleCancelAppointment = (appointmentId: string) =>
    runBuyerMutation(`appointment:${appointmentId}`, appointmentId, () => storefrontApi.cancelAppointment(appointmentId), "已取消该看货预约", "info", "取消预约失败", true);

  const handleWithdrawAfterSales = (afId: string) =>
    runBuyerMutation(`aftersales:${afId}`, afId, () => storefrontApi.withdrawAfterSales(afId), "已撤回售后申请", "info");

  const handleReturnAfterSales = (afId: string) =>
    runLockedAction(`aftersales:${afId}`, afId, async (epoch) => {
      setReturnFormError("");
      try {
        await storefrontApi.returnAfterSales(afId, returnCarrier.trim(), returnTracking.trim());
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("退货物流单号已提交", "success");
        setReturnTargetId(""); setReturnTracking(""); setReturnFormError("");
        await loadAll();
      } catch (cause) {
        if (!actionGateRef.current.isCurrent(epoch)) return;
        const message = translateStorefrontError(cause);
        setReturnFormError(message);
        onNotify(message, "warning");
        const code = (cause as { code?: string })?.code;
        if (code === "RETURN_SHIPMENT_WINDOW_EXPIRED" || code === "INVALID_AFTERSALES_STATE") void loadAll();
      }
    });

  const handleDisputeAfterSales = (afId: string) =>
    runLockedAction(`aftersales:${afId}`, afId, async (epoch) => {
      try {
        await storefrontApi.disputeAfterSales(afId, disputeReason.trim());
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已提交平台客服仲裁", "success");
        setDisputeTargetId(""); setDisputeReason("");
        await loadAll();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) onNotify(translateStorefrontError(cause), "warning");
      }
    });

  const handleDeleteInvoiceProfile = (profileId: string) =>
    runBuyerMutation(`deleteProfile:${profileId}`, `del_prof_${profileId}`, () => storefrontApi.deleteInvoiceProfile(profileId), "开票抬头已删除", "info");

  const pendingPayCount = orders.filter(
    (o) => orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket === "PENDING_PAY",
  ).length;
  const pendingReceiveCount = orders.filter(
    (o) => orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket === "PENDING_RECEIVE",
  ).length;
  const exceptionCount = orders.filter(
    (o) => orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket === "EXCEPTION",
  ).length;
  useEffect(() => {
    setQuoteNowMs(Date.now());
  }, [quotes, shipments]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(
      [
        ...quotes.flatMap((q) => {
          const v = resolveQuoteValidity(q, quoteNowMs);
          return v.actionable ? [q.expiresAt, q._lot?.expiresAt] : [];
        }),
        ...shipments
          .filter((s) => isActivePickupCodeCandidate(s, quoteNowMs))
          .map((s) => s.pickupExpiresAt),
      ],
      quoteNowMs,
    );
    if (delay === null) return;
    const timer = window.setTimeout(() => setQuoteNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [quotes, shipments, quoteNowMs]);

  const issuedQuoteCount = quotes.filter((q) => {
    const v = resolveQuoteValidity(q, quoteNowMs);
    return v.actionable && v.effectiveState === "ISSUED";
  }).length;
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
                          (o) =>
                            orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket ===
                            "PENDING_SHIP",
                        ).length,
                      ],
                      ["PENDING_RECEIVE", "待收货·待自提", pendingReceiveCount],
                      ...(exceptionCount > 0 || orderBucket === "EXCEPTION"
                        ? ([["EXCEPTION", "异常/核实中", exceptionCount]] as const)
                        : []),
                      [
                        "DONE",
                        "已完成",
                        orders.filter(
                          (o) =>
                            orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket ===
                            "DONE",
                        ).length,
                      ],
                    ] as ReadonlyArray<readonly [BuyerOrderBucket, string, number]>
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
                    const orderPayment = paymentByOrderId.get(order.id);
                    const status = orderStatusInfo(order, orderPayment);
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
                      (order.state === "PENDING_PAYMENT" ||
                        order.state === "CLOSING") &&
                      order.paymentState === "UNPAID" &&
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
                    const existingIssuedEvidenceId =
                      existingInv?.state === "ISSUED"
                        ? existingInv.evidenceId
                        : undefined;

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
                            {status.secondaryBadge && (
                              <span
                                className={`sf-order-status sf-tone-${status.secondaryBadge.tone}`}
                              >
                                {status.secondaryBadge.label}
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
                          <div className="sf-inline-alert sf-order-exception-banner">
                            水单已驳回：{voucherRejectReason}（请点击下方「重新上传水单」重新提交）
                          </div>
                        )}

                        {status.paymentNotice && (
                          <div
                            className={`sf-order-exception-banner ${
                              status.paymentNotice.tone === "alert"
                                ? "sf-inline-alert"
                                : status.paymentNotice.tone === "success"
                                  ? "sf-inline-success"
                                  : "sf-inline-notice"
                            }`}
                          >
                            {status.paymentNotice.text}
                          </div>
                        )}

                        {status.showStepper && (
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
                            {status.isPaymentException && (
                              <small>
                                已实收 ¥{formatYuan(status.capturedAmountCents)}
                              </small>
                            )}
                            {status.isRefundedException && (
                              <small>
                                已退回 ¥{formatYuan(status.refundedAmountCents)}
                              </small>
                            )}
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
                          const pickupExpired = isPickupShipmentExpired(
                            sh,
                            quoteNowMs,
                          );
                          const receipt = receiptQuantities(order, orderShipments, sh);
                          const pickupQty = heldRefundCents > 0 ? 0 : Object.entries(receipt.cumulative)
                            .reduce((sum, [line, qty]) => sum + qty - (sh.received?.[line] ?? 0), 0);
                          return (
                            <div key={sh.id} className="sf-shipment-strip">
                              {sh.method === "PICKUP" && sh.state === "READY" ? (
                                <div
                                  className={`sf-pickup-code-card${pickupExpired ? " sf-pickup-code-card-expired" : ""}`}
                                >
                                  <div className="sf-pickup-code-left">
                                    <span
                                      className={`sf-pickup-code-badge${pickupExpired ? " sf-pickup-code-badge-expired" : ""}`}
                                    >
                                      {pickupExpired
                                        ? "自提已过期"
                                        : code && pickupQty > 0
                                          ? `本次可提 ${pickupQty} 件`
                                          : pickupQty > 0
                                            ? "取码核实本次可提数量"
                                            : "当前暂无可提数量"}
                                    </span>
                                    <p>
                                      提货点：
                                      {sh.pickupLocation ||
                                        order.delivery?.pickupPointName ||
                                        order.delivery?.address}
                                    </p>
                                    {!pickupExpired && receipt.blocked.length > 0 && (
                                      <small>其余待核实件数暂不可提</small>
                                    )}
                                    {sh.pickupExpiresAt && (
                                      <small>
                                        {pickupExpired
                                          ? `原提货截止 ${formatDateTime(sh.pickupExpiresAt)} 已过，请联系商家延期后再到店核销`
                                          : `请在 ${formatDateTime(sh.pickupExpiresAt)} 前到店核销`}
                                      </small>
                                    )}
                                  </div>
                                  <div className="sf-pickup-code-right">
                                    <span className="sf-pickup-code-label">
                                      8位自提核销码
                                    </span>
                                    {pickupExpired ? (
                                      <span className="sf-pickup-expired-note">
                                        提货码已失效
                                      </span>
                                    ) : pickupQty === 0 ? null : code ? (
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
                                    (existingIssuedEvidenceId && existingInv ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          void storefrontApi.downloadEvidenceFile(
                                            existingIssuedEvidenceId,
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
                        const validity = resolveQuoteValidity(q, quoteNowMs);
                        const hasPrice = Number(q.goodsTotalCents) > 0;
                        const canWithdrawQuote = validity.canWithdraw;
                        const canOrderQuote = validity.canOrder;
                        const lotTitle =
                          q._lotTitle?.trim() ||
                          meta?.title ||
                          "企业清仓商品批次";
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
                                className={`sf-order-status sf-tone-${validity.buyerTone}`}
                              >
                                {validity.buyerBadgeLabel}
                              </span>
                            </div>

                            <div className="sf-quote-card-body">
                              <ProductPhoto
                                listingId={q.lotId}
                                imageId={getCachedListingImage(q.lotId)}
                                title={lotTitle}
                                className="sf-order-thumb"
                              />
                              <div className="sf-quote-info">
                                <button
                                  type="button"
                                  className="sf-quote-title-btn"
                                  onClick={() => onOpenProductById(q.lotId)}
                                >
                                  {lotTitle}
                                </button>
                                <small>
                                  意向数量：{q.quantity}{" "}
                                  {q.saleMode === "TAKE_ALL"
                                    ? "整批"
                                    : q._lotUnit || "件"}
                                  {q.message ? ` · 留言：${q.message}` : ""}
                                </small>
                                {q.expiresAt && (
                                  <small>
                                    报价有效期至：{formatDateTime(q.expiresAt)}
                                  </small>
                                )}
                                {validity.buyerInvalidHint && (
                                  <small className="sf-muted-note">
                                    {validity.buyerInvalidHint}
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
                                    {validity.actionable
                                      ? "等待商家回复报价"
                                      : validity.buyerBadgeLabel}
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
                                      : validity.effectiveState === "ISSUED"
                                        ? "接受报价并下单"
                                        : "按议价立即下单"}
                                  </button>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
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
                            {(() => {
                              const returnDeadlineIso =
                                deriveReturnShipmentDeadlineIso(
                                  af.state,
                                  af.timeline,
                                );
                              return returnDeadlineIso ? (
                                <p>
                                  <b>最晚寄回截止：</b>
                                  {formatDateTime(returnDeadlineIso)}
                                </p>
                              ) : null;
                            })()}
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
                                disabled={actionBusyId === af.id}
                                triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                                onConfirm={() => void handleWithdrawAfterSales(af.id)}
                              >
                                撤回申请
                              </InlinePopconfirm>
                            )}
                            {af.state === "RETURN_REQUIRED" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                                onClick={() => {
                                  setReturnTargetId(af.id);
                                  setReturnFormError("");
                                }}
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

                        {returnTargetId === af.id &&
                          af.state === "RETURN_REQUIRED" && (
                          <form
                            className="sf-action-drawer sf-af-inline-drawer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleReturnAfterSales(af.id);
                            }}
                          >
                            {returnFormError && (
                              <div className="sf-inline-alert" role="alert">
                                <span>{returnFormError}</span>{" "}
                                <button
                                  type="button"
                                  className="sf-btn sf-btn-ghost sf-btn-sm"
                                  onClick={() => void loadAll()}
                                >
                                  刷新售后状态
                                </button>
                              </div>
                            )}
                            <div className="sf-form-row-2">
                              <label>
                                <span>快递公司 *</span>
                                <input
                                  type="text"
                                  value={returnCarrier}
                                  onChange={(e) => {
                                    setReturnCarrier(e.target.value);
                                    if (returnFormError) setReturnFormError("");
                                  }}
                                  required
                                />
                              </label>
                              <label>
                                <span>退货运单号 *</span>
                                <input
                                  type="text"
                                  value={returnTracking}
                                  onChange={(e) => {
                                    setReturnTracking(e.target.value);
                                    if (returnFormError) setReturnFormError("");
                                  }}
                                  placeholder="请输入快递单号"
                                  required
                                />
                              </label>
                            </div>
                            <div className="sf-action-drawer-foot">
                              <button
                                type="button"
                                className="sf-btn sf-btn-ghost sf-btn-sm"
                                onClick={() => {
                                  setReturnTargetId("");
                                  setReturnFormError("");
                                }}
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                                disabled={actionBusyId === af.id}
                              >
                                {actionBusyId === af.id ? "提交中…" : "提交退货物流"}
                              </button>
                            </div>
                          </form>
                        )}

                        {disputeTargetId === af.id && (
                          <form
                            className="sf-action-drawer sf-af-inline-drawer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleDisputeAfterSales(af.id);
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
                                disabled={actionBusyId === af.id}
                              >
                                {actionBusyId === af.id ? "提交中…" : "确认提交介入"}
                              </button>
                            </div>
                          </form>
                        )}
                      </article>
                    );
                  })}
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
                      disabled={actionBusyId === `del_prof_${prof.id}`}
                      triggerClassName="sf-cart-del-btn"
                      onConfirm={() => void handleDeleteInvoiceProfile(prof.id)}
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

                      const docSummary = describeInvoiceSummary(inv);
                      const buyerRejectReason = formatBuyerInvoiceReason(
                        inv.rejectReason,
                      );
                      const issuedEvidenceId =
                        inv.state === "ISSUED" ? inv.evidenceId : undefined;

                      return (
                        <div key={inv.id} className="sf-profile-card">
                          <div className="sf-inv-record-main">
                            <b>
                              {inv.title} · ¥{formatYuan(inv.amountCents)}
                            </b>
                            <p>
                              关联订单 {shortDocNo(inv.orderId)} · {stateText}
                              {docSummary.currentBlueInvoiceNo
                                ? ` · ${docSummary.currentBlueLabel} ${docSummary.currentBlueInvoiceNo}`
                                : ""}
                              {!docSummary.isHistoricalRedFlush &&
                              docSummary.buyerRedFlushSummary
                                ? ` · ${docSummary.buyerRedFlushSummary}`
                                : ""}
                            </p>
                            {docSummary.isHistoricalRedFlush &&
                              docSummary.buyerRedFlushSummary && (
                                <small className="sf-inv-history-note">
                                  {docSummary.buyerRedFlushSummary}
                                </small>
                              )}
                            {buyerRejectReason && (
                              <small className="sf-cart-line-warn">
                                驳回说明：{buyerRejectReason}
                              </small>
                            )}
                            {docSummary.buyerRedFlushReason && (
                              <small
                                className={
                                  docSummary.isHistoricalRedFlush
                                    ? "sf-inv-history-note"
                                    : "sf-inv-redflush-note"
                                }
                              >
                                {docSummary.redFlushReasonLabel}：
                                {docSummary.buyerRedFlushReason}
                              </small>
                            )}
                          </div>
                          {(inv.invoiceNo || inv.redFlushInvoiceNo || Boolean(inv.history?.length)) && <InvoiceHistory key={inv.id + ":" + inv.version}
                            load={() => storefrontApi.loadInvoiceDetail(inv.id)}
                            download={(id, number) => storefrontApi.downloadEvidenceFile(id, number + ".pdf")}
                            currentState={inv.state}
                            currentInvoiceNo={inv.invoiceNo} />}
                          <div className="sf-inv-record-actions">
                            {issuedEvidenceId && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                onClick={() =>
                                  void storefrontApi.downloadEvidenceFile(
                                    issuedEvidenceId,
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
        onClose={closeTrackingModal}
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
