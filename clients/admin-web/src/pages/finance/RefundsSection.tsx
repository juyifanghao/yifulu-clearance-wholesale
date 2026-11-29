import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../types";
import { ModalDialog } from "../../components/Overlays";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import {
  financeRefundStateDisplay,
  formatShanghaiDateTime,
  paymentChannelDisplay,
} from "../../constants/domainLabels";

const toLocalDateTimeInputValue = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export function RefundsSection({
  visibleRefunds,
  paymentById,
  merchantNames,
  health,
  canVerify,
  currentUserId,
  isMakerCheckerBlocked,
  onMutated,
  onDemoRefundConfirmed,
  onNotify,
}: {
  visibleRefunds: PlatformRefundItem[];
  paymentById: Map<string, PlatformPaymentItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  currentUserId?: string;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoRefundConfirmed: (
    refundId: string,
    providerRefundNo: string,
    providerRefundedAt?: string | null,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundModal, setRefundModal] = useState<{
    refund: PlatformRefundItem;
    payment?: PlatformPaymentItem;
  } | null>(null);
  const [refundExternalRef, setRefundExternalRef] = useState("");
  const [refundedAtInput, setRefundedAtInput] = useState("");
  const [initialRefundedAtInput, setInitialRefundedAtInput] = useState("");
  const [abnormalModal, setAbnormalModal] = useState<{
    refund: PlatformRefundItem;
    payment?: PlatformPaymentItem;
  } | null>(null);
  const [offlineRefInput, setOfflineRefInput] = useState("");
  const [offlineAmountYuan, setOfflineAmountYuan] = useState("");
  const [offlineRefundedAt, setOfflineRefundedAt] = useState("");
  const [initialOfflineRefundedAt, setInitialOfflineRefundedAt] = useState("");
  const [cancelModal, setCancelModal] = useState<PlatformRefundItem | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const openRefundAction = (refund: PlatformRefundItem) => {
    const payment = paymentById.get(refund.paymentId);
    const nowInput = toLocalDateTimeInputValue(new Date());
    setModalError("");
    setRefundExternalRef(`REF_FACT_${refund.id.slice(-8)}`);
    setRefundedAtInput(nowInput);
    setInitialRefundedAtInput(nowInput);
    setRefundModal({ refund, payment });
  };

  const submitRefundAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundModal) return;
    const { refund, payment } = refundModal;
    if (api.isLive() && !payment) {
      setModalError("原收款单渠道信息尚未加载完成，请关闭弹窗刷新账单后再试");
      return;
    }
    const isWechat = payment?.channel === "WECHAT";
    if (!isWechat && !refundExternalRef.trim()) {
      setModalError("请填写银行或渠道退款回执单号");
      return;
    }
    let isoRefundedAt: string | null = null;
    if (!isWechat) {
      const trimmedTime = refundedAtInput.trim();
      if (!trimmedTime) {
        if (payment?.channel === "BANK" && health?.liveMode) {
          setModalError("正式环境确认银行退款请填写银行回单退款成功时间");
          return;
        }
      } else {
        let parsedMs = Date.parse(trimmedTime);
        if (Number.isNaN(parsedMs)) {
          setModalError("请填写有效的退款成功时间");
          return;
        }
        if (payment?.paidAt) {
          const paidMs = Date.parse(payment.paidAt);
          if (
            !Number.isNaN(paidMs) &&
            parsedMs < paidMs &&
            paidMs <= Date.now() + 5_000 &&
            Math.floor(parsedMs / 60_000) === Math.floor(paidMs / 60_000)
          ) {
            parsedMs = paidMs;
          }
        }
        isoRefundedAt = new Date(parsedMs).toISOString();
      }
    }
    setActionBusy(true);
    setModalError("");
    try {
      let wechatExecuting = false;
      if (api.isLive()) {
        if (isWechat) {
          const result = (await api.wechatRefund(refund.id)) as
            | { state?: string }
            | undefined;
          wechatExecuting = result?.state === "EXECUTING";
        } else {
          await api.runCommand("refund.confirm", {
            refundId: refund.id,
            amountCents: refund.amountCents,
            externalReference: refundExternalRef.trim(),
            refundedAt: isoRefundedAt,
          });
        }
        await onMutated();
      } else {
        onDemoRefundConfirmed(
          refund.id,
          isWechat ? "SIMULATED_REFUND_DEMO" : refundExternalRef.trim(),
          isoRefundedAt,
        );
      }
      onNotify(
        isWechat
          ? wechatExecuting
            ? "已提交微信退款申请，正在原路退回中"
            : health?.wechatPaySimulator
              ? "模拟微信退款已执行完成（演示通道，未发生真实扣退）"
              : "微信原路退款已执行完成"
          : "退款打款回执已核验确认",
        "success",
      );
      setRefundModal(null);
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : "退款执行失败");
    } finally {
      setActionBusy(false);
    }
  };

  const openAbnormalResolve = (refund: PlatformRefundItem) => {
    const payment = paymentById.get(refund.paymentId);
    const nowInput = toLocalDateTimeInputValue(new Date());
    setModalError("");
    setOfflineRefInput("");
    setOfflineAmountYuan((Number(refund.amountCents ?? 0) / 100).toFixed(2));
    setOfflineRefundedAt(nowInput);
    setInitialOfflineRefundedAt(nowInput);
    setAbnormalModal({ refund, payment });
  };

  const submitAbnormalResolve = async (event: FormEvent) => {
    event.preventDefault();
    if (!abnormalModal) return;
    const { refund, payment } = abnormalModal;
    const trimmedRef = offlineRefInput.trim();
    if (!trimmedRef) {
      setModalError("请填写线下打款银行流水或转账凭证号");
      return;
    }
    const amountCents = Math.round(Number(offlineAmountYuan || 0) * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setModalError("请填写大于 0 的实际线下退款金额（元）");
      return;
    }
    const trimmedTime = offlineRefundedAt.trim();
    let parsedMs = Date.parse(trimmedTime);
    if (!trimmedTime || Number.isNaN(parsedMs)) {
      setModalError("请填写有效的线下打款成功时间");
      return;
    }
    if (payment?.paidAt) {
      const paidMs = Date.parse(payment.paidAt);
      if (
        !Number.isNaN(paidMs) &&
        parsedMs < paidMs &&
        paidMs <= Date.now() + 5_000 &&
        Math.floor(parsedMs / 60_000) === Math.floor(paidMs / 60_000)
      ) {
        parsedMs = paidMs;
      }
    }
    const isoRefundedAt = new Date(parsedMs).toISOString();
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.resolveWechatAbnormalRefund({
          refundId: refund.id,
          offlineReference: trimmedRef.slice(0, 160),
          amountCents,
          refundedAt: isoRefundedAt,
        });
        await onMutated();
      } else {
        onDemoRefundConfirmed(refund.id, trimmedRef.slice(0, 160), isoRefundedAt);
      }
      onNotify("微信异常退款已完成线下打款收口", "success");
      setAbnormalModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "登记线下退款收口失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openCancelRefund = (refund: PlatformRefundItem) => {
    setModalError("");
    setCancelReasonInput("");
    setCancelModal(refund);
  };

  const submitCancelRefund = async (event: FormEvent) => {
    event.preventDefault();
    if (!cancelModal) return;
    const trimmedReason = cancelReasonInput.trim();
    if (!trimmedReason) {
      setModalError("请填写取消零出金退款单的核实原因");
      return;
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("refund.cancel", {
          refundId: cancelModal.id,
          reason: trimmedReason,
        });
        await onMutated();
      }
      onNotify("已取消零出金退款单并释放订单冻结退款预算", "success");
      setCancelModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "取消退款单失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <div className="data-table finance-refunds-table">
        <div className="data-thead">
          <span>退款单 / 关联订单</span>
          <span>所属商家</span>
          <span>原付款渠道</span>
          <span>应退金额</span>
          <span>退款回执单号</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {visibleRefunds.map((refund) => {
          const payment = paymentById.get(refund.paymentId);
          const channel = payment?.channel ?? (api.isLive() ? "UNKNOWN" : "TEST");
          const isWechat = channel === "WECHAT";
          const isAbnormal = refund.state === "ABNORMAL";
          const actionable =
            refund.state === "REQUESTED" ||
            refund.state === "EXECUTING" ||
            refund.state === "UNKNOWN";
          const blocked = isMakerCheckerBlocked(
            refund.ownerId,
            refund.merchantId,
          );
          const selfRequestedBlocked = Boolean(
            currentUserId &&
              (refund.state === "REQUESTED" || isAbnormal) &&
              refund.requestedBy &&
              refund.requestedBy === currentUserId,
          );
          const paymentMissing = api.isLive() && !payment;
          const wechatUnavailable =
            api.isLive() &&
            (isWechat || isAbnormal) &&
            !health?.wechatPayments &&
            !health?.wechatPaySimulator;
          const disabledReason = !canVerify
            ? "需财务核验权限"
            : paymentMissing
              ? "正在读取原收款渠道信息，请稍候或刷新账单"
              : blocked
                ? "不能确认本人或所属商家的退款"
                : selfRequestedBlocked
                  ? "本人发起的退款需另一位财务复核"
                  : wechatUnavailable
                    ? "当前未启用微信退款通道"
                    : undefined;
          return (
            <div className="data-tr" key={refund.id}>
              <span>
                <CopyId id={refund.id} />
                <small>
                  订单 <CopyId id={refund.orderId} />
                  {!refund.afterSalesId && refund.id.startsWith("late_")
                    ? " · 迟到款冲正"
                    : ""}
                </small>
                {refund.requestedBy && (
                  <small>
                    申请人 <CopyId id={refund.requestedBy} />
                  </small>
                )}
              </span>
              <span>
                <b>{merchantNames.get(refund.merchantId) ?? "入驻商家"}</b>
                <small>
                  收款单 <CopyId id={refund.paymentId} />
                </small>
              </span>
              <span>
                <b>
                  {paymentChannelDisplay(channel, health?.wechatPaySimulator)}
                </b>
                {(channel === "TEST" ||
                  (isWechat && health?.wechatPaySimulator)) && (
                  <small className="warning-text">模拟通道 · 非真实资金</small>
                )}
              </span>
              <span>
                <strong className="price-text">
                  {money(refund.amountCents / 100)}
                </strong>
              </span>
              <span>
                {refund.providerRefundNo ? (
                  <>
                    <CopyId id={refund.providerRefundNo} />
                    <small>
                      {refund.providerRefundedAt
                        ? `渠道退回 ${formatShanghaiDateTime(refund.providerRefundedAt)}`
                        : refund.confirmedAt
                          ? formatShanghaiDateTime(refund.confirmedAt)
                          : "已确认"}
                    </small>
                    {refund.providerRefundedAt &&
                      refund.confirmedAt &&
                      formatShanghaiDateTime(refund.providerRefundedAt) !==
                        formatShanghaiDateTime(refund.confirmedAt) && (
                        <small>
                          入账确认{" "}
                          {formatShanghaiDateTime(refund.confirmedAt)}
                        </small>
                      )}
                  </>
                ) : (
                  <span className="muted-text">待执行退款</span>
                )}
                {refund.authorizedBy && (
                  <small>
                    复核人 <CopyId id={refund.authorizedBy} />
                  </small>
                )}
              </span>
              <span>
                <StatusBadge
                  status={financeRefundStateDisplay(refund.state)}
                  tone={isAbnormal ? "red" : undefined}
                />
              </span>
              <span className="row-actions">
                {isAbnormal ? (
                  <>
                    <button
                      type="button"
                      className="link-button link-orange"
                      disabled={Boolean(disabledReason)}
                      title={disabledReason}
                      onClick={() => openAbnormalResolve(refund)}
                    >
                      登记线下退款收口
                    </button>
                    {refund.providerStatus === "CLOSED" && (
                      <button
                        type="button"
                        className="link-button"
                        disabled={!canVerify || blocked}
                        onClick={() => openCancelRefund(refund)}
                      >
                        取消零出金退款
                      </button>
                    )}
                    {selfRequestedBlocked && (
                      <small className="warning-text">
                        本人发起的退款需另一位财务复核
                      </small>
                    )}
                  </>
                ) : actionable ? (
                  <>
                    <button
                      type="button"
                      className="link-button link-green"
                      disabled={Boolean(disabledReason)}
                      title={disabledReason}
                      onClick={() => openRefundAction(refund)}
                    >
                      {isWechat
                        ? health?.wechatPaySimulator
                          ? "执行模拟微信退款"
                          : "执行微信退款"
                        : "确认退款完成"}
                    </button>
                    {refund.state === "REQUESTED" && (
                      <button
                        type="button"
                        className="link-button"
                        disabled={!canVerify || blocked}
                        onClick={() => openCancelRefund(refund)}
                      >
                        取消退款单
                      </button>
                    )}
                    {selfRequestedBlocked && (
                      <small className="warning-text">
                        本人发起的退款需另一位财务复核
                      </small>
                    )}
                  </>
                ) : (
                  <span className="muted-text">—</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {visibleRefunds.length === 0 && (
        <EmptyState
          title="暂无退款单记录"
          desc="售后审核通过并生成退款申请单后将在此展示"
        />
      )}

      <ModalDialog
        open={Boolean(refundModal)}
        dirty={Boolean(
          refundModal &&
            (refundExternalRef.trim() !==
              `REF_FACT_${refundModal.refund.id.slice(-8)}` ||
              refundedAtInput !== initialRefundedAtInput),
        )}
        busy={actionBusy}
        title={
          refundModal?.payment?.channel === "WECHAT"
            ? health?.wechatPaySimulator
              ? "执行模拟微信原路退款"
              : "执行微信支付原路退款"
            : "确认退款打款完成"
        }
        subtitle={
          refundModal
            ? `所属商家：${merchantNames.get(refundModal.refund.merchantId) ?? "入驻商家"}`
            : undefined
        }
        onClose={() => !actionBusy && setRefundModal(null)}
      >
        {refundModal && (
          <form onSubmit={submitRefundAction}>
            {(refundModal.payment?.channel === "TEST" ||
              (refundModal.payment?.channel === "WECHAT" &&
                health?.wechatPaySimulator)) && (
              <div className="section-tip tip-orange">
                <Icon name="alert" size={17} />
                <span>模拟资金通道 · 不发生真实资金划拨</span>
              </div>
            )}
            <dl className="detail-kv-grid">
              <div>
                <dt>退款单编号</dt>
                <dd>
                  <CopyId id={refundModal.refund.id} />
                </dd>
              </div>
              <div>
                <dt>关联订单</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={refundModal.refund.orderId} />
                  {refundModal.refund.afterSalesId && (
                    <CopyId id={refundModal.refund.afterSalesId} />
                  )}
                </dd>
              </div>
              <div>
                <dt>原收款单与渠道</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={refundModal.refund.paymentId} />
                  <span>
                    {paymentChannelDisplay(
                      refundModal.payment?.channel,
                      health?.wechatPaySimulator,
                    )}
                  </span>
                </dd>
              </div>
              <div>
                <dt>核定应退金额</dt>
                <dd>
                  <strong className="price-text">
                    {money(refundModal.refund.amountCents / 100)}
                  </strong>
                </dd>
              </div>
              {refundModal.refund.requestedBy && (
                <div>
                  <dt>申请人</dt>
                  <dd>
                    <CopyId id={refundModal.refund.requestedBy} />
                  </dd>
                </div>
              )}
              {refundModal.refund.authorizedBy && (
                <div>
                  <dt>复核人</dt>
                  <dd>
                    <CopyId id={refundModal.refund.authorizedBy} />
                  </dd>
                </div>
              )}
            </dl>
            {refundModal.payment?.channel !== "WECHAT" && (
              <>
                <label className="form-field mt-14">
                  <span>
                    退款回执流水号 <em>*</em>
                  </span>
                  <input
                    value={refundExternalRef}
                    onChange={(e) => setRefundExternalRef(e.target.value)}
                    placeholder="例如：REF_FACT_20261124_01"
                  />
                </label>
                <label className="form-field mt-10">
                  <span>
                    渠道实际退款成功时间
                    {refundModal.payment?.channel === "BANK" &&
                      health?.liveMode && (
                        <>
                          {" "}
                          <em>*</em>
                        </>
                      )}
                  </span>
                  <input
                    type="datetime-local"
                    step={1}
                    value={refundedAtInput}
                    onChange={(e) => setRefundedAtInput(e.target.value)}
                  />
                </label>
              </>
            )}
            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setRefundModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={actionBusy}
              >
                {actionBusy
                  ? "执行中…"
                  : refundModal.payment?.channel === "WECHAT"
                    ? health?.wechatPaySimulator
                      ? "确认执行模拟微信退款"
                      : "确认执行微信退款"
                    : "确认退款完成"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(abnormalModal)}
        dirty={Boolean(
          abnormalModal &&
            (offlineRefInput.trim() ||
              offlineRefundedAt !== initialOfflineRefundedAt ||
              offlineAmountYuan.trim() !==
                (Number(abnormalModal.refund.amountCents ?? 0) / 100).toFixed(
                  2,
                )),
        )}
        busy={actionBusy}
        title="微信异常退款线下打款收口"
        subtitle={
          abnormalModal
            ? `所属商家：${merchantNames.get(abnormalModal.refund.merchantId) ?? "入驻商家"} · 须独立财务复核`
            : undefined
        }
        onClose={() => !actionBusy && setAbnormalModal(null)}
      >
        {abnormalModal && (
          <form onSubmit={submitAbnormalResolve}>
            <div className="section-tip tip-orange mb-14">
              <Icon name="alert" size={17} />
              <span>
                该笔微信原路退款已被渠道标记为终态异常/关闭（如银行卡注销或超期）。请通过企业网银或线下完成等额退款后，由非申请人的另一位财务登记真实打款凭证收口。
              </span>
            </div>
            <dl className="detail-kv-grid">
              <div>
                <dt>退款单编号</dt>
                <dd>
                  <CopyId id={abnormalModal.refund.id} />
                </dd>
              </div>
              <div>
                <dt>关联订单 / 原收款单</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={abnormalModal.refund.orderId} />
                  <span>/</span>
                  <CopyId id={abnormalModal.refund.paymentId} />
                </dd>
              </div>
              <div>
                <dt>核定应退金额</dt>
                <dd>
                  <strong className="price-text">
                    {money(abnormalModal.refund.amountCents / 100)}
                  </strong>
                </dd>
              </div>
              {abnormalModal.refund.requestedBy && (
                <div>
                  <dt>原退款申请人</dt>
                  <dd>
                    <CopyId id={abnormalModal.refund.requestedBy} />
                  </dd>
                </div>
              )}
            </dl>
            <div className="form-grid mt-14">
              <label className="form-field">
                <span>
                  线下打款银行流水 / 凭证号 <em>*</em>
                </span>
                <input
                  value={offlineRefInput}
                  onChange={(e) => setOfflineRefInput(e.target.value)}
                  placeholder="请输入企业网银转账回单流水号"
                />
              </label>
              <label className="form-field">
                <span>
                  实际线下退款金额（元） <em>*</em>
                </span>
                <input
                  value={offlineAmountYuan}
                  onChange={(e) => setOfflineAmountYuan(e.target.value)}
                  placeholder="0.00"
                />
              </label>
              <label className="form-field">
                <span>
                  线下打款成功时间 <em>*</em>
                </span>
                <input
                  type="datetime-local"
                  step={1}
                  value={offlineRefundedAt}
                  onChange={(e) => setOfflineRefundedAt(e.target.value)}
                />
              </label>
            </div>
            {modalError && (
              <div className="form-error mt-10">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setAbnormalModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={actionBusy}
              >
                {actionBusy ? "提交收口中…" : "确认登记线下退款收口"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(cancelModal)}
        dirty={Boolean(cancelReasonInput.trim())}
        busy={actionBusy}
        title="取消零出金退款单并释放冻结额度"
        subtitle={
          cancelModal
            ? `退款单：${cancelModal.id} · 订单：${cancelModal.orderId}`
            : undefined
        }
        onClose={() => !actionBusy && setCancelModal(null)}
      >
        {cancelModal && (
          <form onSubmit={submitCancelRefund}>
            <div className="section-tip tip-orange">
              <Icon name="alert" size={17} />
              <span>
                仅确认外部渠道未发生任何真实退款划扣（待执行或微信已确认关闭）时可取消；取消后将关闭关联售后单并释放订单冻结退款预算。
              </span>
            </div>
            <label className="form-field mt-10">
              <span>
                取消核实说明 <em>*</em>
              </span>
              <textarea
                rows={2}
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                placeholder="填写核实零出金及买卖双方协商取消原因"
              />
            </label>
            {modalError && (
              <div className="form-error mt-10">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setCancelModal(null)}
              >
                返回
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={actionBusy}
              >
                {actionBusy ? "取消处理中…" : "确认取消并释放预算"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </>
  );
}
