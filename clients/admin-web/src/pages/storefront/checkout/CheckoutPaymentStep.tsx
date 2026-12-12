import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, Wallet } from "lucide-react";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import { useStorefrontShopQuery } from "../../../queries/storefrontQueries";
import type { HealthStatus, LiveUser } from "../../../types";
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

const PAYER_NOTE_MAX_LEN = 500;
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
  const [showVoucherForm, setShowVoucherForm] = useState(() =>
    Boolean(health?.bankTransfer && !isSimulatorWechatHealth(health)),
  );
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherNote, setVoucherNote] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const activeOrderIdRef = useRef<string>(placedOrder.id);

  useEffect(() => {
    activeOrderIdRef.current = placedOrder.id;
  }, [placedOrder.id]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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
        const list = await storefrontApi.loadBuyerPayments(signal);
        return list.find((p) => p.orderId === initialOrderId) ?? null;
      },
    },
    queryClient,
  );

  const initialShopQuery = useStorefrontShopQuery(
    initialOrder?.merchantId,
    Boolean(initialOrder?.merchantId && !shop),
  );

  useEffect(() => {
    if (initialShopQuery.data) {
      onShopLoaded(initialShopQuery.data);
    }
  }, [initialShopQuery.data, onShopLoaded]);

  useEffect(() => {
    setSessionPayment(null);
    setVoucherFile(null);
    setVoucherNote("");
    setError("");
  }, [initialOrderId]);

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
  const paymentChannelUnresolved =
    loadingExistingPayment || paymentLookupFailed;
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
  const simulatorAllowed =
    !paymentChannelUnresolved && simulatorMode && wechatChannelAllowed;
  const liveWechatEnabled = Boolean(
    !paymentChannelUnresolved &&
      health?.wechatPayments &&
      !simulatorMode &&
      wechatChannelAllowed,
  );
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

  const recordActivePayment = (payment: BuyerPayment) => {
    if (!mountedRef.current || activeOrderIdRef.current !== payment.orderId)
      return;
    setSessionPayment(payment);
    if (payment.channel === "BANK") setShowVoucherForm(true);
  };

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
      if (activePayment && activePayment.channel === "WECHAT") {
        await storefrontApi
          .queryWechatPayment(activePayment.id)
          .catch(() => undefined);
      }
      const latestOrder = await storefrontApi.loadOrderDetail(targetOrderId);
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId)
        return;
      onOrderUpdated(latestOrder);
      if (latestOrder.paymentState === "PAID") {
        onOrderPaid?.(latestOrder.id);
        onNotify("已确认支付到账，订单进入备货流程", "success");
        onPaymentCompleted();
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
        {loadingExistingPayment ? (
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
        ) : simulatorAllowed ? (
          <div className="space-y-3 rounded-xl border border-emerald-200 bg-status-success-soft/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-console font-bold text-ink-storefront">
                微信支付收银
              </h3>
              <span className="rounded-md bg-status-success-soft px-2 py-0.5 text-caption font-semibold text-status-success-ink">
                模拟通道 · 不产生真实扣款
              </span>
            </div>
            <button
              type="button"
              className={`${SF_BTN_LG} w-full bg-wechat text-white shadow-xs hover:bg-wechat-hover`}
              disabled={actionsDisabled}
              onClick={() => void handleSimulatedWechatPay()}
            >
              <Wallet size={18} />
              {submitting
                ? "正在确认支付结果…"
                : `微信支付 ¥${formatYuan(placedOrder.totalCents)}（演示免扣款）`}
            </button>
          </div>
        ) : liveWechatEnabled ? (
          <div className="space-y-3 rounded-xl border border-emerald-200 bg-status-success-soft/50 p-4">
            <div className="space-y-1">
              <h3 className="text-console font-bold text-ink-storefront">
                微信支付收银
              </h3>
              <p className="text-dense text-ink-secondary">
                请使用微信扫码或打开「易富路」微信小程序进入“我的订单”完成支付，付款完成后点击下方按钮同步到账状态。
              </p>
            </div>
            <button
              type="button"
              className={`${SF_BTN_LG} w-full bg-wechat text-white shadow-xs hover:bg-wechat-hover`}
              disabled={actionsDisabled}
              onClick={() => void handleSyncLivePayment()}
            >
              <Wallet size={18} />
              {submitting
                ? "正在同步支付结果…"
                : "我已完成微信支付 · 同步状态"}
            </button>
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
                    title="点击或拖拽上传银行转账回单截图"
                    hint="支持 JPG / PNG / WebP，不超过 2MB"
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
                    placeholder="如：杭州某某商贸有限公司对公汇款"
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
