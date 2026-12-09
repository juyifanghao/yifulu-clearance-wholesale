import { useEffect, useRef, useState, type FormEvent } from "react";
import type { HealthStatus, LiveUser } from "../../../types";
import type { BuyerOrder, BuyerPayment, ShopDetail } from "../storefrontTypes";
import { formatCountdownText, formatYuan, shortDocNo } from "../storefrontFormat";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { OrderPhoto, PriceDisplay, SfIcon } from "../StorefrontIcons";
import { SingleImageUploadCard } from "../StorefrontWidgets";
import { DEFAULT_SANDBOX_BANK_PAYEE, createSandboxBankReceiptFile } from "./sandboxBankReceipt";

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
const ORDER_EXPIRED_NOTICE = "该订单支付时效已截止，库存锁定已失效，请返回重新下单";

function isSimulatorWechatHealth(health: HealthStatus | null): boolean {
  return Boolean(
    health &&
      health.liveMode !== true &&
      (health.wechatPaySimulator || health.wechatPayMode === "SIMULATOR"),
  );
}

export function CheckoutPaymentStep({
  user, initialOrder, placedOrder, health, shop, fallbackSellerType,
  onShopLoaded, onOrderUpdated, onOrderPaid, onPaymentCompleted,
  onViewOrderInCenter, onBusyChange, onNotify,
}: CheckoutPaymentStepProps) {
  const [paymentLookup, setPaymentLookup] = useState<{ resolvedOrderId: string | null; payment: BuyerPayment | null }>({
    resolvedOrderId: null,
    payment: null,
  });
  const [showVoucherForm, setShowVoucherForm] = useState(false);
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherNote, setVoucherNote] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const activeOrderIdRef = useRef<string>(placedOrder.id);
  const onShopLoadedRef = useRef(onShopLoaded);
  const healthRef = useRef(health);

  useEffect(() => {
    activeOrderIdRef.current = placedOrder.id;
    onShopLoadedRef.current = onShopLoaded;
    healthRef.current = health;
  }, [placedOrder.id, onShopLoaded, health]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => { onBusyChange?.(submitting); }, [onBusyChange, submitting]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    if (!initialOrder) {
      setPaymentLookup({ resolvedOrderId: null, payment: null });
      return;
    }
    let cancelled = false;
    const curHealth = healthRef.current;
    setPaymentLookup({ resolvedOrderId: null, payment: null });
    setShowVoucherForm(Boolean(curHealth?.bankTransfer && !isSimulatorWechatHealth(curHealth)));
    setVoucherFile(null);
    setVoucherNote("");
    setError("");
    onShopLoadedRef.current(null);
    storefrontApi.loadBuyerPayments().then((list) => {
      if (cancelled) return;
      const found = list.find((p) => p.orderId === initialOrder.id) ?? null;
      setPaymentLookup({ resolvedOrderId: initialOrder.id, payment: found });
      if (found?.channel === "BANK") setShowVoucherForm(true);
    }).catch(() => {
      if (!cancelled) setPaymentLookup({ resolvedOrderId: initialOrder.id, payment: null });
    });
    if (initialOrder.merchantId) {
      storefrontApi.loadShop(initialOrder.merchantId).then((s) => {
        if (!cancelled) onShopLoadedRef.current(s);
      }).catch(() => undefined);
    }
    return () => { cancelled = true; };
  }, [initialOrder]);

  useEffect(() => {
    if (health?.bankTransfer && !isSimulatorWechatHealth(health)) setShowVoucherForm(true);
  }, [health]);

  useEffect(() => {
    if (!placedOrder.expiresAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [placedOrder.expiresAt]);

  const loadingExistingPayment =
    initialOrder !== null && paymentLookup.resolvedOrderId !== initialOrder.id;
  const activePayment =
    paymentLookup.resolvedOrderId === placedOrder.id ? paymentLookup.payment : null;
  const simulatorMode = isSimulatorWechatHealth(health);
  const wechatChannelAllowed = !activePayment || activePayment.channel === "WECHAT";
  const bankChannelAllowed = !activePayment || activePayment.channel === "BANK";
  const simulatorAllowed = !loadingExistingPayment && simulatorMode && wechatChannelAllowed;
  const liveWechatEnabled = Boolean(
    !loadingExistingPayment && health?.wechatPayments && !simulatorMode && wechatChannelAllowed,
  );
  const effectiveSellerType = placedOrder.sellerType || shop?.sellerType || fallbackSellerType;
  const bankEnabled =
    !loadingExistingPayment &&
    Boolean(health?.bankTransfer) &&
    bankChannelAllowed &&
    (activePayment?.channel === "BANK" || effectiveSellerType === "SELF_OPERATED");
  const isDemoEnv = health?.liveMode === false;
  const resolvedBankPayee =
    health?.bankPayee ?? (isDemoEnv ? DEFAULT_SANDBOX_BANK_PAYEE : null);
  const canSimulateBankVoucher = Boolean(
    isDemoEnv && resolvedBankPayee && resolvedBankPayee.simulated !== false,
  );
  const expiresAtMs = placedOrder.expiresAt ? Date.parse(placedOrder.expiresAt) : NaN;
  const isOrderExpired = Number.isFinite(expiresAtMs) && Math.floor((expiresAtMs - nowMs) / 1000) <= 0;
  const actionsDisabled = submitting || isOrderExpired;

  const recordActivePayment = (payment: BuyerPayment) => {
    if (!mountedRef.current || activeOrderIdRef.current !== payment.orderId) return;
    setPaymentLookup({ resolvedOrderId: payment.orderId, payment });
    if (payment.channel === "BANK") setShowVoucherForm(true);
  };

  const handleSimulatedWechatPay = async () => {
    if (submittingRef.current || isOrderExpired) return;
    const targetOrderId = placedOrder.id;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await storefrontApi.payBySimulatedWechat(targetOrderId, activePayment, recordActivePayment);
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId) return;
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
        await storefrontApi.queryWechatPayment(activePayment.id).catch(() => undefined);
      }
      const latestOrder = await storefrontApi.loadOrderDetail(targetOrderId);
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId) return;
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
      const sampleFile = await createSandboxBankReceiptFile(targetOrderId, placedOrder.totalCents, resolvedBankPayee);
      const note = voucherNote.trim() || `[模拟沙箱] ${user?.login || "采购企业"}对公转账回单样本`;
      await storefrontApi.submitBankVoucher(targetOrderId, sampleFile, note, activePayment, recordActivePayment);
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId) return;
      onOrderPaid?.(targetOrderId);
      onNotify("模拟对公电子回单已上传，库存已顺延保留 72 小时，待平台财务核验入账", "success");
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
    if (!voucherFile || voucherFile.size <= 0) { setError("请上传银行电子回单图片"); return; }
    if (voucherNote.trim().length > PAYER_NOTE_MAX_LEN) {
      setError("付款户名与转账备注不能超过 500 个字符");
      return;
    }
    const targetOrderId = placedOrder.id;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await storefrontApi.submitBankVoucher(targetOrderId, voucherFile, voucherNote, activePayment, recordActivePayment);
      if (!mountedRef.current || activeOrderIdRef.current !== targetOrderId) return;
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
    <div className="sf-checkout-body sf-cashier-body">
      <div className="sf-cashier-order-box">
        <div className="sf-cashier-status">
          <SfIcon name="check" size={22} />
          <div>
            <h2>订单已生成，请完成付款</h2>
            <p>
              订单号 <b>{shortDocNo(placedOrder.id)}</b> ·{" "}
              {placedOrder.delivery?.method === "PICKUP"
                ? `门店自提：${placedOrder.delivery.pickupPointName || placedOrder.delivery.address || "指定自提门店"}`
                : `快递收货：${placedOrder.delivery?.receiver ?? ""} ${placedOrder.delivery?.address ?? ""}`}
            </p>
            {countdownText && (
              <small className="sf-cashier-countdown">
                <SfIcon name="clock" size={13} />
                库存锁定剩余时间：<b>{countdownText}</b>
              </small>
            )}
          </div>
        </div>
        <div className="sf-cashier-amount">
          <span>应付金额</span>
          <PriceDisplay cents={placedOrder.totalCents} size="xl" />
        </div>
      </div>

      <div className="sf-cashier-lines-preview">
        {placedOrder.lines.map((line) => (
          <div key={line.lineId} className="sf-cashier-mini-line">
            <OrderPhoto
              orderId={placedOrder.id}
              listingId={line.listingId}
              disclosureSnapshot={line.disclosureSnapshot}
              title={line.title}
            />
            <span>
              {line.title} × {line.quantity}
            </span>
            <b>¥{formatYuan(line.goodsCents)}</b>
          </div>
        ))}
      </div>

      {isOrderExpired && (
        <div className="sf-inline-alert" role="alert" data-testid="cashier-order-expired-notice">
          {ORDER_EXPIRED_NOTICE}
        </div>
      )}
      {error && <div className="sf-inline-alert">{error}</div>}

      <div className="sf-cashier-channels">
        {loadingExistingPayment ? (
          <div className="sf-inline-notice">正在同步订单已选支付方式…</div>
        ) : simulatorAllowed ? (
          <div className="sf-wechat-pay-card">
            <div className="sf-wechat-pay-head-row">
              <h3>微信支付收银</h3>
              <span className="sf-demo-pay-tag">模拟通道 · 不产生真实扣款</span>
            </div>
            <button
              type="button"
              className="sf-btn sf-btn-wechat-pay"
              disabled={actionsDisabled}
              onClick={() => void handleSimulatedWechatPay()}
            >
              <SfIcon name="wechat" size={20} />
              {submitting
                ? "正在确认支付结果…"
                : `微信支付 ¥${formatYuan(placedOrder.totalCents)}（演示免扣款）`}
            </button>
          </div>
        ) : liveWechatEnabled ? (
          <div className="sf-wechat-pay-card">
            <div className="sf-wechat-pay-info">
              <h3>微信支付收银</h3>
              <p>请使用微信扫码或打开「易富路」微信小程序进入“我的订单”完成支付，付款完成后点击下方按钮同步到账状态。</p>
            </div>
            <button
              type="button"
              className="sf-btn sf-btn-wechat-pay"
              disabled={actionsDisabled}
              onClick={() => void handleSyncLivePayment()}
            >
              <SfIcon name="wechat" size={20} />
              {submitting ? "正在同步支付结果…" : "我已完成微信支付 · 同步状态"}
            </button>
          </div>
        ) : !bankEnabled ? (
          <div className="sf-inline-notice">当前环境暂未开启在线收款通道，请在“我的订单”查看最新付款指引。</div>
        ) : null}

        {bankEnabled && (
          <div className="sf-bank-voucher-card">
            <div className="sf-bank-guide-head">
              <div>
                <b>对公银行转账</b>
                <p>上传回单后锁库 72 小时</p>
              </div>
              <button type="button" className="sf-link-btn" onClick={() => setShowVoucherForm((prev) => !prev)}>
                {showVoucherForm ? "收起回单上传" : "上传电子回单 >"}
              </button>
            </div>
            {showVoucherForm && (
              <form className="sf-voucher-form" onSubmit={handleVoucherSubmit}>
                {resolvedBankPayee && (
                  <div className="sf-sandbox-bank-box">
                    <div className="sf-sandbox-bank-head">
                      <b>
                        {canSimulateBankVoucher
                          ? "模拟对公收款专户（沙箱演示，请勿真实汇款）"
                          : "官方对公收款专户（汇款请备注订单号）"}
                      </b>
                      <span>库存顺延锁库 72 小时</span>
                    </div>
                    <div className="sf-sandbox-bank-grid">
                      <span>收款户名：{resolvedBankPayee.accountName}</span>
                      <span>开户银行：{resolvedBankPayee.bankBranch}</span>
                      <span>收款账号：{resolvedBankPayee.accountNo}</span>
                    </div>
                    {canSimulateBankVoucher && (
                      <button
                        type="button"
                        className="sf-btn sf-btn-outline sf-btn-sm"
                        disabled={actionsDisabled}
                        onClick={() => void handleSandboxBankVoucher()}
                      >
                        {submitting ? "正在生成并上传模拟回单…" : "一键生成模拟回单并提交核验"}
                      </button>
                    )}
                  </div>
                )}
                <div className="sf-block-field">
                  <span>银行电子回单截图 *</span>
                  <SingleImageUploadCard
                    file={voucherFile}
                    cardClassName="sf-upload-card"
                    title="点击或拖拽上传银行转账回单截图"
                    hint="支持 JPG / PNG，不超过 2MB"
                    onFileChange={(f) => { setVoucherFile(f); setError(""); }}
                    onError={() => { setVoucherFile(null); setError(""); }}
                  />
                </div>
                <label className="sf-block-field">
                  <span>付款户名与转账备注</span>
                  <input
                    type="text"
                    maxLength={PAYER_NOTE_MAX_LEN}
                    value={voucherNote}
                    onChange={(e) => setVoucherNote(e.target.value)}
                    placeholder="如：杭州某某商贸有限公司对公汇款"
                  />
                </label>
                <button type="submit" className="sf-btn sf-btn-primary" disabled={actionsDisabled}>
                  {submitting ? "提交中…" : "提交回单"}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      <div className="sf-cashier-foot">
        <button
          type="button"
          className="sf-btn sf-btn-ghost"
          disabled={submitting}
          onClick={() => onViewOrderInCenter(placedOrder.id)}
        >
          稍后付款，前往我的订单
        </button>
      </div>
    </div>
  );
}
