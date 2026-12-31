import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, QrCode, RefreshCw, Wallet } from "lucide-react";
import type { PaymentOrderResponseDTO } from "../../../generated/contracts";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import { useStorefrontShopQuery } from "../../../queries/storefrontQueries";
import type { HealthStatus, LiveUser } from "../../../types";
import type { QrMatrixSvg } from "../../../utils/qrSvg";
import {
  OrderPhoto,
  PriceDisplay,
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_BTN_GHOST,
  SF_BTN_LG,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY,
  SF_INPUT,
} from "../StorefrontPrimitives";
import { SingleImageUploadCard } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  formatCountdownText,
  formatYuan,
  shortDocNo,
} from "../storefrontFormat";
import type { BuyerOrder, BuyerPayment, ShopDetail } from "../storefrontTypes";
import {
  DEFAULT_SANDBOX_BANK_PAYEE,
  createSandboxBankReceiptFile,
} from "./sandboxBankReceipt";

export interface CheckoutPaymentStepProps {
  user: LiveUser | null;
  initialOrder: BuyerOrder | null;
  placedOrder: BuyerOrder;
  health: HealthStatus | null;
  shop: ShopDetail | null;
  fallbackSellerType?: string;
  onShopLoaded: (shop: ShopDetail | null) => void;
  onOrderUpdated: (order: BuyerOrder) => void;
  onOrderPaid?: (orderId: string) => void;
  onPaymentCompleted: () => void;
  onViewOrderInCenter: (orderId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

interface NativeQrSession {
  orderId: string;
  paymentId: string;
  codeUrl: string;
  outTradeNo: string;
  simulated: boolean;
  expiresAt: string;
  qr: QrMatrixSvg;
}

const PAYER_NOTE_MAX_LEN = 500;
const NATIVE_QR_POLL_INTERVAL_MS = 4000;
const NATIVE_QR_ACTIVE_QUERY_EVERY = 6;
const NATIVE_QR_MAX_POLLS = 180;
const ORDER_EXPIRED_NOTICE =
  "该订单支付时效已截止，库存锁定已失效，请返回重新下单";

function isSimulatorWechatHealth(health: HealthStatus | null): boolean {
  return Boolean(
    health &&
      health.liveMode !== true &&
      (health.wechatPaySimulator || health.wechatPayMode === "SIMULATOR"),
  );
}

export function CheckoutPaymentStep({
  user,
  initialOrder,
  placedOrder,
  health,
  shop,
  fallbackSellerType,
  onShopLoaded,
  onOrderUpdated,
  onOrderPaid,
  onPaymentCompleted,
  onViewOrderInCenter,
  onBusyChange,
  onNotify,
}: CheckoutPaymentStepProps) {
  const queryClient = useAppQueryClient();
  const [sessionPayment, setSessionPayment] = useState<BuyerPayment | null>(
    null,
  );
  const [nativeQr, setNativeQr] = useState<NativeQrSession | null>(null);
  const [nativeQrLoading, setNativeQrLoading] = useState(false);
  const [nativeQrError, setNativeQrError] = useState("");
  const [nativeQrPollExhausted, setNativeQrPollExhausted] = useState(false);
  const [pollSessionSeq, setPollSessionSeq] = useState(0);
  const [showVoucherForm, setShowVoucherForm] = useState(() =>
    Boolean(health?.bankTransfer && !isSimulatorWechatHealth(health)),
  );
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherNote, setVoucherNote] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submittingRef = useRef(false);
  const nativeQrAbortRef = useRef<AbortController | null>(null);
  const nativeQrRequestSeqRef = useRef(0);
  const inFlightQrOrderRef = useRef<{ orderId: string; seq: number } | null>(
    null,
  );
  const paymentCompletedRef = useRef(false);
  const autoTriggeredOrderRef = useRef("");
  const mountedRef = useRef(true);
  const activeOrderIdRef = useRef<string>(placedOrder.id);
  const callbacksRef = useRef({
    onNotify,
    onOrderPaid,
    onOrderUpdated,
    onPaymentCompleted,
  });

  useEffect(() => {
    callbacksRef.current = {
      onNotify,
      onOrderPaid,
      onOrderUpdated,
      onPaymentCompleted,
    };
  }, [onNotify, onOrderPaid, onOrderUpdated, onPaymentCompleted]);

  useEffect(() => {
    activeOrderIdRef.current = placedOrder.id;
  }, [placedOrder.id]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      nativeQrAbortRef.current?.abort();
      nativeQrAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    onBusyChange?.(submitting);
  }, [onBusyChange, submitting]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const initialOrderId = initialOrder?.id ?? "";
  const paymentLookupQuery = useQuery<BuyerPayment | null>(
    {
      queryKey: queryKeys.buyer.resource(
        user?.id ?? null,
        "cashier-payment",
        { orderId: initialOrderId },
      ),
      enabled: Boolean(initialOrderId),
      queryFn: async ({ signal }) => {
        const list = await storefrontApi.loadBuyerPayments(signal, {
          orderId: initialOrderId,
        });
        return list.find((p) => p.orderId === initialOrderId) ?? null;
      },
    },
    queryClient,
  );

  const shouldLookupInitialShop = Boolean(initialOrder?.merchantId && !shop);
  const initialShopQuery = useStorefrontShopQuery(
    initialOrder?.merchantId,
    shouldLookupInitialShop,
  );

  useEffect(() => {
    if (initialShopQuery.data) {
      onShopLoaded(initialShopQuery.data);
    }
  }, [initialShopQuery.data, onShopLoaded]);

  useEffect(() => {
    nativeQrAbortRef.current?.abort();
    nativeQrAbortRef.current = null;
    inFlightQrOrderRef.current = null;
    nativeQrRequestSeqRef.current += 1;
    setSessionPayment(null);
    setNativeQr(null);
    setNativeQrLoading(false);
    setNativeQrError("");
    setNativeQrPollExhausted(false);
    setVoucherFile(null);
    setVoucherNote("");
    setError("");
    autoTriggeredOrderRef.current = "";
    paymentCompletedRef.current = false;
  }, [initialOrderId, placedOrder.id]);

  useEffect(() => {
    if (paymentLookupQuery.data?.channel === "BANK") {
      setShowVoucherForm(true);
    }
  }, [paymentLookupQuery.data]);

  useEffect(() => {
    if (health?.bankTransfer && !isSimulatorWechatHealth(health)) {
      setShowVoucherForm(true);
    }
  }, [health]);

  useEffect(() => {
    if (!placedOrder.expiresAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [placedOrder.expiresAt]);

  const loadingExistingPayment = Boolean(
    initialOrder &&
      initialOrder.id === placedOrder.id &&
      paymentLookupQuery.isPending &&
      !sessionPayment,
  );
  const paymentLookupFailed = Boolean(
    initialOrder &&
      initialOrder.id === placedOrder.id &&
      paymentLookupQuery.isError &&
      !sessionPayment,
  );
  const waitingForInitialShopSellerType = Boolean(
    health?.bankTransfer &&
      !placedOrder.sellerType &&
      !shop?.sellerType &&
      !fallbackSellerType &&
      initialOrder?.id === placedOrder.id &&
      shouldLookupInitialShop &&
      initialShopQuery.isPending,
  );
  const paymentChannelUnresolved =
    loadingExistingPayment ||
    paymentLookupFailed ||
    waitingForInitialShopSellerType;
  const activePayment =
    sessionPayment && sessionPayment.orderId === placedOrder.id
      ? sessionPayment
      : initialOrder && initialOrder.id === placedOrder.id
        ? (paymentLookupQuery.data ?? null)
        : null;

  const simulatorMode = isSimulatorWechatHealth(health);
  const wechatChannelAllowed =
    !activePayment || activePayment.channel === "WECHAT";
  const bankChannelAllowed = !activePayment || activePayment.channel === "BANK";
  const simulatorWechatEnabled =
    !paymentChannelUnresolved && simulatorMode && wechatChannelAllowed;
  const liveWechatEnabled = Boolean(
    !paymentChannelUnresolved &&
      health?.wechatPayments &&
      !simulatorMode &&
      wechatChannelAllowed,
  );
  const wechatNativeEnabled = liveWechatEnabled || simulatorWechatEnabled;
  const effectiveSellerType =
    placedOrder.sellerType ||
    shop?.sellerType ||
    initialShopQuery.data?.sellerType ||
    fallbackSellerType;
  const bankEnabled =
    !paymentChannelUnresolved &&
    Boolean(health?.bankTransfer) &&
    bankChannelAllowed &&
    (activePayment?.channel === "BANK" ||
      effectiveSellerType === "SELF_OPERATED");
  const isDemoEnv = health?.liveMode === false;
  const resolvedBankPayee =
    health?.bankPayee ?? (isDemoEnv ? DEFAULT_SANDBOX_BANK_PAYEE : null);
  const canSimulateBankVoucher = Boolean(
    isDemoEnv && resolvedBankPayee && resolvedBankPayee.simulated !== false,
  );
  const expiresAtMs = placedOrder.expiresAt
    ? Date.parse(placedOrder.expiresAt)
    : NaN;
  const isOrderExpired =
    Number.isFinite(expiresAtMs) &&
    Math.floor((expiresAtMs - nowMs) / 1000) <= 0;
  const actionsDisabled = submitting || isOrderExpired;

  const recordActivePayment = useCallback((payment: BuyerPayment) => {
    if (!mountedRef.current || activeOrderIdRef.current !== payment.orderId)
      return;
    setSessionPayment(payment);
    if (payment.channel === "BANK") setShowVoucherForm(true);
  }, []);

  const applyQueriedPaymentStatus = useCallback(
    (queried: PaymentOrderResponseDTO) => {
      recordActivePayment({
        id: queried.id,
        orderId: queried.orderId,
        merchantId: queried.merchantId,
        channel: queried.channel,
        amountCents: queried.amountCents,
        state: queried.state,
        providerTradeNo: queried.providerTradeNo ?? undefined,
        paidAt: queried.paidAt ?? undefined,
        refundedCents: queried.refundedCents,
      });
    },
    [recordActivePayment],
  );

  const handleGenerateNativeQr = useCallback(async () => {
    const targetOrderId = placedOrder.id;
    if (
      isOrderExpired ||
      paymentCompletedRef.current ||
      !wechatNativeEnabled ||
      placedOrder.state !== "PENDING_PAYMENT" ||
      placedOrder.paymentState === "PAID" ||
      activePayment?.state === "SUCCEEDED"
    ) {
      return;
    }
    if (
      inFlightQrOrderRef.current?.orderId === targetOrderId &&
      nativeQrAbortRef.current &&
      !nativeQrAbortRef.current.signal.aborted
    ) {
      return;
    }
    nativeQrAbortRef.current?.abort();
    const controller = new AbortController();
    nativeQrAbortRef.current = controller;
    const requestSeq = ++nativeQrRequestSeqRef.current;
    inFlightQrOrderRef.current = { orderId: targetOrderId, seq: requestSeq };
    setNativeQrLoading(true);
    setNativeQrError("");
    setNativeQrPollExhausted(false);
    setError("");
    try {
      const existingWechat =
        activePayment &&
        activePayment.channel === "WECHAT" &&
        activePayment.state !== "CLOSED"
          ? activePayment
          : null;
      const payment =
        existingWechat ??
        (await storefrontApi.createPayment(targetOrderId, "WECHAT"));
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        activeOrderIdRef.current !== targetOrderId ||
        nativeQrRequestSeqRef.current !== requestSeq
      ) {
        return;
      }
      if (payment !== existingWechat) {
        recordActivePayment(payment);
      }
      const prepay = await storefrontApi.prepareNativeWechatPay(
        payment.id,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        activeOrderIdRef.current !== targetOrderId ||
        nativeQrRequestSeqRef.current !== requestSeq
      ) {
        return;
      }
      const { generateQrSvg } = await import("../../../utils/qrSvg");
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        activeOrderIdRef.current !== targetOrderId ||
        nativeQrRequestSeqRef.current !== requestSeq
      ) {
        return;
      }
      const qr = generateQrSvg(prepay.codeUrl);
      setNativeQr({
        orderId: targetOrderId,
        paymentId: payment.id,
        codeUrl: prepay.codeUrl,
        outTradeNo: prepay.outTradeNo,
        simulated: prepay.simulated,
        expiresAt: prepay.expiresAt,
        qr,
      });
      setPollSessionSeq((n) => n + 1);
    } catch (cause) {
      if (
        !controller.signal.aborted &&
        mountedRef.current &&
        activeOrderIdRef.current === targetOrderId &&
        nativeQrRequestSeqRef.current === requestSeq
      ) {
        setNativeQrError(
          translateStorefrontError(cause, "生成微信支付二维码失败"),
        );
      }
    } finally {
      if (nativeQrAbortRef.current === controller) {
        nativeQrAbortRef.current = null;
      }
      if (inFlightQrOrderRef.current?.seq === requestSeq) {
        inFlightQrOrderRef.current = null;
      }
      if (mountedRef.current && nativeQrRequestSeqRef.current === requestSeq) {
        setNativeQrLoading(false);
      }
    }
  }, [
    activePayment,
    isOrderExpired,
    placedOrder.id,
    placedOrder.paymentState,
    placedOrder.state,
    recordActivePayment,
    wechatNativeEnabled,
  ]);

  const shouldAutoGenerateNativeQr =
    wechatNativeEnabled &&
    !isOrderExpired &&
    placedOrder.state === "PENDING_PAYMENT" &&
    placedOrder.paymentState !== "PAID" &&
    activePayment?.state !== "SUCCEEDED" &&
    activePayment?.state !== "CLOSED" &&
    (!bankEnabled || activePayment?.channel === "WECHAT");

  useEffect(() => {
    if (!shouldAutoGenerateNativeQr || paymentCompletedRef.current) return;
    if (autoTriggeredOrderRef.current === placedOrder.id) return;
    if (nativeQr && nativeQr.orderId === placedOrder.id) return;
    autoTriggeredOrderRef.current = placedOrder.id;
    void handleGenerateNativeQr();
  }, [
    handleGenerateNativeQr,
    nativeQr,
    placedOrder.id,
    shouldAutoGenerateNativeQr,
  ]);

  const activeNativeQr =
    nativeQr && nativeQr.orderId === placedOrder.id ? nativeQr : null;
  const activeNativePaymentId = activeNativeQr?.paymentId ?? "";

  useEffect(() => {
    if (
      !activeNativePaymentId ||
      isOrderExpired ||
      paymentCompletedRef.current ||
      nativeQrPollExhausted ||
      placedOrder.state !== "PENDING_PAYMENT" ||
      placedOrder.paymentState === "PAID" ||
      activePayment?.state === "SUCCEEDED" ||
      activePayment?.state === "CLOSED"
    ) {
      return;
    }
    const targetOrderId = placedOrder.id;
    const pollController = new AbortController();
    let pollCount = 0;
    let tickInFlight = false;
    let cancelled = false;

    const confirmPaid = (latestOrder: BuyerOrder | null) => {
      paymentCompletedRef.current = true;
      window.clearInterval(timerId);
      if (
        cancelled ||
        !mountedRef.current ||
        activeOrderIdRef.current !== targetOrderId
      ) {
        return;
      }
      if (latestOrder) callbacksRef.current.onOrderUpdated(latestOrder);
      callbacksRef.current.onOrderPaid?.(targetOrderId);
      callbacksRef.current.onNotify("已确认支付到账，订单进入备货流程", "success");
      callbacksRef.current.onPaymentCompleted();
    };

    const timerId = window.setInterval(() => {
      if (
        cancelled ||
        !mountedRef.current ||
        activeOrderIdRef.current !== targetOrderId ||
        paymentCompletedRef.current
      ) {
        window.clearInterval(timerId);
        return;
      }
      if (pollCount >= NATIVE_QR_MAX_POLLS) {
        window.clearInterval(timerId);
        setNativeQrPollExhausted(true);
        return;
      }
      if (tickInFlight || submittingRef.current) {
        return;
      }
      pollCount += 1;
      const shouldRunActiveFallbackQuery =
        pollCount % NATIVE_QR_ACTIVE_QUERY_EVERY === 0;
      tickInFlight = true;
      void (async () => {
        try {
          const latestOrder = await storefrontApi
            .loadOrderDetail(targetOrderId, pollController.signal)
            .catch(() => null);
          if (
            cancelled ||
            !mountedRef.current ||
            activeOrderIdRef.current !== targetOrderId ||
            paymentCompletedRef.current
          ) {
            return;
          }
          if (latestOrder?.paymentState === "PAID") {
            confirmPaid(latestOrder);
            return;
          }
          if (
            latestOrder &&
            (latestOrder.state === "CLOSED" ||
              latestOrder.state === "CANCELLED")
          ) {
            window.clearInterval(timerId);
            callbacksRef.current.onOrderUpdated(latestOrder);
            setNativeQrError("该订单已关闭，无法继续完成扫码支付");
            return;
          }
          if (shouldRunActiveFallbackQuery) {
            const queried = await storefrontApi.queryWechatPayment(
              activeNativePaymentId,
              pollController.signal,
            );
            if (
              cancelled ||
              !mountedRef.current ||
              activeOrderIdRef.current !== targetOrderId ||
              paymentCompletedRef.current
            ) {
              return;
            }
            if (queried?.state === "SUCCEEDED") {
              const refreshedOrder = await storefrontApi
                .loadOrderDetail(targetOrderId, pollController.signal)
                .catch(() => latestOrder);
              confirmPaid(refreshedOrder);
              return;
            }
            if (queried?.state === "CLOSED") {
              window.clearInterval(timerId);
              applyQueriedPaymentStatus(queried);
              const reloadedOrder = await storefrontApi
                .loadOrderDetail(targetOrderId, pollController.signal)
                .catch(() => null);
              if (
                reloadedOrder &&
                !cancelled &&
                mountedRef.current &&
                activeOrderIdRef.current === targetOrderId
              ) {
                callbacksRef.current.onOrderUpdated(reloadedOrder);
              }
              setNativeQrError(
                "当前微信支付单已关闭，请点击“刷新二维码”重新发起或查看订单状态",
              );
              return;
            }
          }
          if (pollCount >= NATIVE_QR_MAX_POLLS) {
            window.clearInterval(timerId);
            setNativeQrPollExhausted(true);
          }
        } catch {
          // Transient polling error: allow manual sync or subsequent interval tick
          if (
            !cancelled &&
            mountedRef.current &&
            activeOrderIdRef.current === targetOrderId &&
            pollCount >= NATIVE_QR_MAX_POLLS
          ) {
            window.clearInterval(timerId);
            setNativeQrPollExhausted(true);
          }
        } finally {
          tickInFlight = false;
        }
      })();
    }, NATIVE_QR_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      pollController.abort();
      window.clearInterval(timerId);
    };
  }, [
    activeNativePaymentId,
    activePayment?.state,
    applyQueriedPaymentStatus,
    isOrderExpired,
    nativeQrPollExhausted,
    placedOrder.id,
    placedOrder.paymentState,
    placedOrder.state,
    pollSessionSeq,
  ]);

  const handleSimulatedWechatPay = async () => {
    if (submittingRef.current || isOrderExpired) return;
    const targetOrderId = placedOrder.id;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await storefrontApi.payBySimulatedWechat(
        targetOrderId,
        activePayment,
        recordActivePayment,
      );
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId)
        return;
      paymentCompletedRef.current = true;
      onOrderPaid?.(targetOrderId);
      onNotify("微信支付已完成，订单进入备货流程", "success");
      onPaymentCompleted();
    } catch (cause) {
      if (mountedRef.current && activeOrderIdRef.current === targetOrderId) {
        setError(translateStorefrontError(cause, "微信支付未能完成"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleSyncLivePayment = async () => {
    if (submittingRef.current || isOrderExpired) return;
    const targetOrderId = placedOrder.id;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const wechatPaymentId =
        activePayment?.channel === "WECHAT"
          ? activePayment.id
          : activeNativePaymentId;
      let queried: PaymentOrderResponseDTO | undefined;
      let queryCause: unknown = null;
      if (wechatPaymentId) {
        try {
          queried = await storefrontApi.queryWechatPayment(wechatPaymentId);
        } catch (cause) {
          queryCause = cause;
        }
      }
      const latestOrder = await storefrontApi.loadOrderDetail(targetOrderId);
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId) {
        return;
      }
      onOrderUpdated(latestOrder);
      if (
        latestOrder.paymentState === "PAID" ||
        queried?.state === "SUCCEEDED"
      ) {
        paymentCompletedRef.current = true;
        onOrderPaid?.(latestOrder.id);
        onNotify("已确认支付到账，订单进入备货流程", "success");
        onPaymentCompleted();
      } else if (queried?.state === "CLOSED") {
        applyQueriedPaymentStatus(queried);
        setNativeQrError(
          "当前微信支付单已关闭，请点击“刷新二维码”重新发起或查看订单状态",
        );
      } else if (
        latestOrder.state === "CLOSED" ||
        latestOrder.state === "CANCELLED"
      ) {
        setError("该订单已关闭，无法继续完成扫码支付");
      } else if (queryCause) {
        setError(translateStorefrontError(queryCause, "同步支付状态失败"));
      } else {
        onNotify("暂未查询到支付完成回执，完成支付后可再次点击同步", "info");
      }
    } catch (cause) {
      if (mountedRef.current && activeOrderIdRef.current === targetOrderId) {
        setError(translateStorefrontError(cause, "同步支付状态失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleSandboxBankVoucher = async () => {
    if (submittingRef.current || isOrderExpired) return;
    if (voucherNote.trim().length > PAYER_NOTE_MAX_LEN) {
      setError("付款户名与转账备注不能超过 500 个字符");
      return;
    }
    const targetOrderId = placedOrder.id;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const sampleFile = await createSandboxBankReceiptFile(
        targetOrderId,
        placedOrder.totalCents,
        resolvedBankPayee,
      );
      const note =
        voucherNote.trim() ||
        `[模拟沙箱] ${user?.login || "采购企业"}对公转账回单样本`;
      await storefrontApi.submitBankVoucher(
        targetOrderId,
        sampleFile,
        note,
        activePayment,
        recordActivePayment,
      );
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId)
        return;
      onOrderPaid?.(targetOrderId);
      onNotify(
        "模拟对公电子回单已上传，库存已顺延保留 72 小时，待平台财务核验入账",
        "success",
      );
      onViewOrderInCenter(targetOrderId);
    } catch (cause) {
      if (mountedRef.current && activeOrderIdRef.current === targetOrderId) {
        setError(translateStorefrontError(cause, "提交模拟银行水单失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleVoucherSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current || isOrderExpired) return;
    if (!voucherFile || voucherFile.size <= 0) {
      setError("请上传银行电子回单图片");
      return;
    }
    if (voucherNote.trim().length > PAYER_NOTE_MAX_LEN) {
      setError("付款户名与转账备注不能超过 500 个字符");
      return;
    }
    const targetOrderId = placedOrder.id;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await storefrontApi.submitBankVoucher(
        targetOrderId,
        voucherFile,
        voucherNote,
        activePayment,
        recordActivePayment,
      );
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId)
        return;
      onOrderPaid?.(targetOrderId);
      onNotify("转账水单已提交，待平台财务核验入账", "success");
      onViewOrderInCenter(targetOrderId);
    } catch (cause) {
      if (mountedRef.current && activeOrderIdRef.current === targetOrderId) {
        setError(translateStorefrontError(cause, "提交银行水单失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const countdownText = placedOrder.expiresAt
    ? formatCountdownText(placedOrder.expiresAt, nowMs)
    : "";

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-brand-storefront-border bg-brand-storefront-soft/60 p-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-status-success-soft text-status-success">
            <CheckCircle2 size={20} />
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-ink-storefront">
              订单已生成，请完成付款
            </h2>
            <p className="text-dense text-ink-secondary">
              订单号 <b className="text-ink-storefront">{shortDocNo(placedOrder.id)}</b> ·{" "}
              {placedOrder.delivery?.method === "PICKUP"
                ? `门店自提：${placedOrder.delivery.pickupPointName || placedOrder.delivery.address || "指定自提门店"}`
                : `快递收货：${placedOrder.delivery?.receiver ?? ""} ${placedOrder.delivery?.address ?? ""}`}
            </p>
            {countdownText && (
              <small className="inline-flex items-center gap-1 text-caption font-medium text-status-warning-ink">
                <Clock size={13} />
                库存锁定剩余时间：<b className="tabular-nums">{countdownText}</b>
              </small>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end">
          <span className="text-caption text-ink-muted">应付金额</span>
          <PriceDisplay cents={placedOrder.totalCents} size="xl" />
        </div>
      </div>

      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {placedOrder.lines.map((line) => (
          <div
            key={line.lineId}
            className="flex items-center gap-3 px-4 py-2.5 text-console"
          >
            <OrderPhoto
              orderId={placedOrder.id}
              listingId={line.listingId}
              disclosureSnapshot={line.disclosureSnapshot}
              title={line.title}
              className="h-11 w-11 shrink-0 rounded-lg border border-line"
            />
            <span className="min-w-0 flex-1 truncate text-ink-storefront">
              {line.title} × {line.quantity}
            </span>
            <b className="shrink-0 font-semibold text-ink-storefront tabular-nums">
              ¥{formatYuan(line.goodsCents)}
            </b>
          </div>
        ))}
      </div>

      {isOrderExpired && (
        <div
          className={SF_ALERT_ERROR}
          role="alert"
          data-testid="cashier-order-expired-notice"
        >
          {ORDER_EXPIRED_NOTICE}
        </div>
      )}
      {error && <div className={SF_ALERT_ERROR}>{error}</div>}

      <div className="space-y-3">
        {loadingExistingPayment || waitingForInitialShopSellerType ? (
          <div className={SF_ALERT_NOTICE}>正在同步订单已选支付方式…</div>
        ) : paymentLookupFailed ? (
          <div
            className={`${SF_ALERT_ERROR} space-y-2.5`}
            role="alert"
            data-testid="cashier-payment-lookup-error"
          >
            <p>
              支付方式状态加载失败，暂无法确认该订单已选支付通道，请重试加载后再付款。
            </p>
            <button
              type="button"
              data-testid="cashier-payment-lookup-retry-btn"
              className={SF_BTN_OUTLINE_SM}
              disabled={paymentLookupQuery.isFetching}
              onClick={() => void paymentLookupQuery.refetch()}
            >
              {paymentLookupQuery.isFetching
                ? "重新加载中…"
                : "重新加载支付方式"}
            </button>
          </div>
        ) : wechatNativeEnabled ? (
          <div
            className="space-y-3 rounded-xl border border-emerald-200 bg-status-success-soft/50 p-4"
            data-testid="wechat-native-pay-panel"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-console font-bold text-ink-storefront">
                微信支付收银
              </h3>
              <span className="rounded-md bg-status-success-soft px-2 py-0.5 text-caption font-semibold text-status-success-ink">
                {simulatorWechatEnabled
                  ? "模拟通道 · 不产生真实扣款"
                  : "微信扫码支付 · 实时到账"}
              </span>
            </div>

            {nativeQrError && (
              <div className={SF_ALERT_ERROR} role="alert">
                {nativeQrError}
              </div>
            )}

            {activeNativeQr ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-emerald-200/80 bg-white p-4">
                {(simulatorWechatEnabled || activeNativeQr.simulated) && (
                  <span
                    className="rounded-full bg-status-warning-soft px-2.5 py-0.5 text-caption font-semibold text-status-warning-ink"
                    data-testid="wechat-native-sandbox-badge"
                  >
                    模拟沙箱二维码（演示，不扣款）
                  </span>
                )}
                <div className="rounded-lg border border-line bg-white p-3">
                  <svg
                    data-testid="wechat-native-qr-svg"
                    role="img"
                    aria-label="微信支付二维码"
                    viewBox={`-4 -4 ${activeNativeQr.qr.size + 8} ${activeNativeQr.qr.size + 8}`}
                    shapeRendering="crispEdges"
                    className="h-44 w-44"
                  >
                    <rect
                      x={-4}
                      y={-4}
                      width={activeNativeQr.qr.size + 8}
                      height={activeNativeQr.qr.size + 8}
                      className="fill-white"
                    />
                    <path
                      d={activeNativeQr.qr.pathData}
                      className="fill-ink-storefront"
                    />
                  </svg>
                </div>
                <div className="space-y-1 text-center">
                  <p className="text-console font-semibold text-ink-storefront">
                    请使用微信扫一扫完成支付
                  </p>
                  <p className="text-dense text-ink-secondary">
                    应付金额{" "}
                    <b className="font-bold text-ink-storefront tabular-nums">
                      ¥{formatYuan(placedOrder.totalCents)}
                    </b>
                    {" · "}
                    <span data-testid="wechat-native-poll-status">
                      {nativeQrPollExhausted
                        ? "自动同步已暂停，请点击「同步状态」或「刷新二维码」"
                        : "每 4 秒自动同步到账状态"}
                    </span>
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    data-testid="wechat-native-refresh-btn"
                    className={SF_BTN_OUTLINE_SM}
                    disabled={actionsDisabled || nativeQrLoading}
                    onClick={() => void handleGenerateNativeQr()}
                  >
                    <RefreshCw size={14} />
                    {nativeQrLoading ? "正在刷新…" : "刷新二维码"}
                  </button>
                  <button
                    type="button"
                    data-testid="wechat-native-sync-btn"
                    className={`${SF_BTN_OUTLINE_SM} border-emerald-300 text-status-success-ink hover:bg-status-success-soft`}
                    disabled={actionsDisabled}
                    onClick={() => void handleSyncLivePayment()}
                  >
                    <Wallet size={14} />
                    {submitting
                      ? "正在同步支付结果…"
                      : "我已完成扫码支付 · 同步状态"}
                  </button>
                </div>
              </div>
            ) : nativeQrLoading ? (
              <div
                className={SF_ALERT_NOTICE}
                data-testid="wechat-native-qr-loading"
              >
                正在生成微信支付二维码…
              </div>
            ) : (
              <button
                type="button"
                data-testid="wechat-native-generate-btn"
                className={`${SF_BTN_LG} w-full bg-wechat text-white shadow-xs hover:bg-wechat-hover`}
                disabled={actionsDisabled || nativeQrLoading}
                onClick={() => void handleGenerateNativeQr()}
              >
                <QrCode size={18} />
                生成微信支付二维码
              </button>
            )}

            {simulatorWechatEnabled && (
              <button
                type="button"
                data-testid="wechat-simulator-pay-btn"
                className={`${SF_BTN_LG} w-full bg-wechat text-white shadow-xs hover:bg-wechat-hover`}
                disabled={actionsDisabled}
                onClick={() => void handleSimulatedWechatPay()}
              >
                <Wallet size={18} />
                {submitting
                  ? "正在确认支付结果…"
                  : `一键模拟微信付款（不扣款）¥${formatYuan(placedOrder.totalCents)}`}
              </button>
            )}
          </div>
        ) : !bankEnabled ? (
          <div className={SF_ALERT_NOTICE}>
            当前环境暂未开启在线收款通道，请在“我的订单”查看最新付款指引。
          </div>
        ) : null}

        {bankEnabled && (
          <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <b className="block text-console font-bold text-ink-storefront">
                  对公银行转账
                </b>
                <p className="text-caption text-ink-muted">
                  上传回单后锁库 72 小时
                </p>
              </div>
              <button
                type="button"
                className="text-dense font-semibold text-brand-storefront hover:underline"
                onClick={() => setShowVoucherForm((prev) => !prev)}
              >
                {showVoucherForm ? "收起回单上传" : "上传电子回单 >"}
              </button>
            </div>
            {showVoucherForm && (
              <form
                className="space-y-3 border-t border-line pt-3"
                onSubmit={(e) => void handleVoucherSubmit(e)}
              >
                {resolvedBankPayee && (
                  <div className="space-y-2 rounded-xl border border-line bg-canvas-subtle p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <b className="text-dense font-bold text-ink-storefront">
                        {canSimulateBankVoucher
                          ? "模拟对公收款专户（沙箱演示，请勿真实汇款）"
                          : "官方对公收款专户（汇款请备注订单号）"}
                      </b>
                      <span className="rounded bg-brand-storefront-soft px-2 py-0.5 text-2xs font-semibold text-brand-storefront">
                        库存顺延锁库 72 小时
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-1 text-dense text-ink-secondary">
                      <span>收款户名：{resolvedBankPayee.accountName}</span>
                      <span>开户银行：{resolvedBankPayee.bankBranch}</span>
                      <span className="font-mono">
                        收款账号：{resolvedBankPayee.accountNo}
                      </span>
                    </div>
                    {canSimulateBankVoucher && (
                      <button
                        type="button"
                        className={SF_BTN_OUTLINE_SM}
                        disabled={actionsDisabled}
                        onClick={() => void handleSandboxBankVoucher()}
                      >
                        {submitting
                          ? "正在生成并上传模拟回单…"
                          : "一键生成模拟回单并提交核验"}
                      </button>
                    )}
                  </div>
                )}
                <div className="space-y-1">
                  <span className="block text-dense font-medium text-ink-secondary">
                    银行电子回单截图 *
                  </span>
                  <SingleImageUploadCard
                    file={voucherFile}
                    title="上传银行转账回单"
                    hint="JPG / PNG / WebP，≤ 2MB"
                    onFileChange={(f) => {
                      setVoucherFile(f);
                      setError("");
                    }}
                    onError={() => {
                      setVoucherFile(null);
                      setError("");
                    }}
                  />
                </div>
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    付款户名与转账备注
                  </span>
                  <input
                    type="text"
                    maxLength={PAYER_NOTE_MAX_LEN}
                    value={voucherNote}
                    onChange={(e) => setVoucherNote(e.target.value)}
                    className={SF_INPUT}
                    placeholder="付款方户名或转账备注"
                  />
                </label>
                <button
                  type="submit"
                  className={SF_BTN_PRIMARY}
                  disabled={actionsDisabled}
                >
                  {submitting ? "提交中…" : "提交回单"}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      <div className="flex justify-end border-t border-line pt-3">
        <button
          type="button"
          className={SF_BTN_GHOST}
          disabled={submitting}
          onClick={() => onViewOrderInCenter(placedOrder.id)}
        >
          稍后付款，前往我的订单
        </button>
      </div>
    </div>
  );
}
