import { formatShanghaiDate } from "../../domain/dateTime";
import { formatFinanceMerchantOptionLabel, resolveFinanceMerchantName } from "../../domain/financeMerchant";
import { centsToYuanInput, parseOptionalYuanToCents } from "../../domain/money";
import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../types";
import { Drawer, ModalDialog } from "../../components/Overlays";
import { CopyId, EmptyState, Icon, StatusBadge } from "../../components/ui";
import { formatShanghaiDateTime, parseShanghaiInputTime, humanizeReconciliationMismatch } from "../../constants/domainLabels";
import { useFinanceWriteGuard } from "../../utils/useFinanceWriteGuard";

type ReconEntryType = "SUMMARY" | "PAYMENT" | "REFUND";

interface EditableStatementRow {
  entryType: ReconEntryType;
  providerTradeNo: string;
  providerRefundNo: string;
  paidYuan: string;
  refundedYuan: string;
}

const CHANNEL_LABELS: Record<string, string> = {
  WECHAT: "微信支付",
  BANK: "对公银行转账",
  TEST: "测试通道",
};

const formatChannel = (channel?: string | null): string => {
  if (!channel) return "全部渠道";
  return CHANNEL_LABELS[channel] ?? channel;
};

const formatPeriodWindow = (
  periodStart?: string | null,
  periodEnd?: string | null,
): string => {
  if (!periodStart || !periodEnd) return "全量历史快照";
  return `${formatShanghaiDateTime(periodStart)} ~ ${formatShanghaiDateTime(periodEnd)}`;
};

function LedgerReference({ mismatch }: { mismatch: string }) {
  const separator = mismatch.indexOf(":");
  const category = mismatch.slice(0, separator);
  const id = mismatch.slice(separator + 1);
  const isPayment = category === "AMOUNT_MISMATCH" || category === "EXTERNAL_MISSING";
  const isRefund = category === "REFUND_AMOUNT_MISMATCH" || category === "EXTERNAL_REFUND_MISSING";
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      if (isRefund) {
        const refund = await api.resource<PlatformRefundItem>("refunds", id);
        setDetails([`订单 ${refund.orderId}`, `支付单 ${refund.paymentId}`,
          `退款流水 ${refund.providerRefundNo || "未登记"}`, `本地退款金额 ${refund.amountCents} 分`]);
      } else {
        const payment = await api.resource<PlatformPaymentItem>("payments", id);
        setDetails([`订单 ${payment.orderId}`, `支付流水 ${payment.providerTradeNo || "未登记"}`,
          `本地支付金额 ${payment.amountCents} 分`, `当前累计退款 ${payment.refundedCents} 分`]);
      }
    } catch (cause) {
      setDetails([cause instanceof Error ? cause.message : "流水读取失败"]);
    } finally {
      setBusy(false);
    }
  }

  return <div>
    <code>{mismatch}</code>
    {(isPayment || isRefund) && <button type="button" className="link-button" disabled={busy}
      onClick={() => void load()}>查看当前账务流水</button>}
    {details.map((detail) => <p key={detail}>{detail}</p>)}
  </div>;
}

export function ReconciliationSection({
  reconciliations,
  merchantNames,
  canReconcile,
}: {
  reconciliations: PlatformReconciliationItem[];
  merchantNames: Map<string, string>;
  canReconcile: boolean;
}) {
  const [detailRecon, setDetailRecon] =
    useState<PlatformReconciliationItem | null>(null);

  if (!canReconcile) {
    return (
      <EmptyState
        title="暂无对账记录查看权限"
        desc="请联系管理员开通财务对账权限"
      />
    );
  }

  return (
    <>
      <div className="data-table finance-recon-table">
        <div className="data-thead">
          <span>对账批次</span>
          <span>对账商家</span>
          <span>外部账单与范围</span>
          <span>核对笔数</span>
          <span>核对结论</span>
          <span>差异摘要</span>
          <span>核对时间</span>
          <span>操作</span>
        </div>
        {reconciliations.map((rec) => {
          const parsedMismatches = rec.mismatches.map(
            humanizeReconciliationMismatch,
          );
          const hasLedgerBreakdown =
            Boolean(rec.periodStart && rec.periodEnd) ||
            (rec.comparedRefunds ?? 0) > 0;
          return (
            <div className="data-tr" key={rec.id}>
              <span>
                <CopyId id={rec.id} />
              </span>
              <span>
                <b>{resolveFinanceMerchantName(rec, merchantNames)}</b>
              </span>
              <span className="recon-scope-cell">
                <span>{rec.sourceReference}</span>
                <small className="muted-text">
                  {formatChannel(rec.channel)} ·{" "}
                  {formatPeriodWindow(rec.periodStart, rec.periodEnd)}
                </small>
              </span>
              <span className="recon-scope-cell">
                <b>{rec.comparedRows} 笔</b>
                {hasLedgerBreakdown && (
                  <small className="muted-text">
                    收 {rec.comparedPayments ?? 0} / 退{" "}
                    {rec.comparedRefunds ?? 0}
                  </small>
                )}
              </span>
              <span>
                <StatusBadge
                  status={
                    rec.mismatches.length === 0
                      ? "账实一致"
                      : `发现差异 (${rec.mismatches.length})`
                  }
                />
              </span>
              <span>
                {parsedMismatches.length === 0 ? (
                  <span className="muted-text">无差异</span>
                ) : (
                  <span className="recon-mismatch-inline">
                    <span className="recon-mismatch-tag">
                      {parsedMismatches[0].tag}
                    </span>
                    <small className="danger-text">
                      {parsedMismatches[0].detail}
                      {parsedMismatches.length > 1
                        ? ` 等 ${parsedMismatches.length} 项`
                        : ""}
                    </small>
                  </span>
                )}
              </span>
              <span className="muted-text">
                {formatShanghaiDateTime(rec.createdAt)}
              </span>
              <span className="row-actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => setDetailRecon(rec)}
                >
                  查看明细
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {reconciliations.length === 0 && (
        <EmptyState
          title="暂无渠道对账记录"
          desc="支持按账期窗口、渠道与收退款双流比对外部账单与本地入账记录"
        />
      )}

      <Drawer
        open={Boolean(detailRecon)}
        width="md"
        title="渠道对账核对报告"
        badge={
          detailRecon ? (
            <StatusBadge
              status={
                detailRecon.mismatches.length === 0
                  ? "账实一致"
                  : `发现差异 (${detailRecon.mismatches.length})`
              }
            />
          ) : null
        }
        subtitle={
          detailRecon
            ? `对账商家：${resolveFinanceMerchantName(detailRecon, merchantNames)} · 核对时间 ${formatShanghaiDateTime(detailRecon.createdAt)}`
            : undefined
        }
        onClose={() => setDetailRecon(null)}
        footer={
          <>
            <span />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDetailRecon(null)}
            >
              关闭
            </button>
          </>
        }
      >
        {detailRecon && (
          <>
            <dl className="detail-kv-grid">
              <div>
                <dt>对账批次编号</dt>
                <dd>
                  <CopyId id={detailRecon.id} />
                </dd>
              </div>
              <div>
                <dt>对账商家</dt>
                <dd>
                  {resolveFinanceMerchantName(detailRecon, merchantNames)}
                </dd>
              </div>
              <div>
                <dt>外部对账单编号</dt>
                <dd>{detailRecon.sourceReference}</dd>
              </div>
              <div>
                <dt>对账渠道 / 收款账户</dt>
                <dd>
                  {formatChannel(detailRecon.channel)}
                  {detailRecon.payeeRef ? `（${detailRecon.payeeRef}）` : ""}
                </dd>
              </div>
              <div>
                <dt>账期时间窗口</dt>
                <dd>
                  {formatPeriodWindow(
                    detailRecon.periodStart,
                    detailRecon.periodEnd,
                  )}
                </dd>
              </div>
              <div>
                <dt>本地已入账比对笔数</dt>
                <dd>
                  <b>{detailRecon.comparedRows} 笔</b>
                  {(typeof detailRecon.comparedPayments === "number" ||
                    typeof detailRecon.comparedRefunds === "number") && (
                    <span className="muted-text">
                      {" "}
                      （收款 {detailRecon.comparedPayments ?? detailRecon.comparedRows} 笔 / 退款{" "}
                      {detailRecon.comparedRefunds ?? 0} 笔）
                    </span>
                  )}
                </dd>
              </div>
            </dl>

            <div className="drawer-sub-section">
              <div className="form-section-title">
                比对差异清单（{detailRecon.mismatches.length} 项）
              </div>
              {detailRecon.mismatches.length === 0 ? (
                <div className="section-tip">
                  <Icon name="check" size={17} />
                  <span>渠道流水与本地账单逐笔核对一致，无差异</span>
                </div>
              ) : (
                <div className="recon-mismatch-list">
                  {detailRecon.mismatches.map((raw, idx) => {
                    const parsed = humanizeReconciliationMismatch(raw);
                    return (
                      <div
                        className={`recon-mismatch-card is-${parsed.tone}`}
                        key={`${raw}-${idx}`}
                      >
                        <StatusBadge
                          status={parsed.tag}
                          tone={parsed.tone === "red" ? "red" : "orange"}
                        />
                        <p>{parsed.detail}</p>
                        <LedgerReference key={detailRecon.id + raw} mismatch={raw} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>
    </>
  );
}

export function ReconcileStatementModal({
  knownMerchantIds,
  merchantNames,
  payments,
  refunds = [],
  onClose,
  onCompleted,
  onNotify,
}: {
  knownMerchantIds: string[];
  merchantNames: Map<string, string>;
  payments: PlatformPaymentItem[];
  refunds?: PlatformRefundItem[];
  onClose: () => void;
  onCompleted: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [reconMerchantId, setReconMerchantId] = useState(
    () => knownMerchantIds[0] ?? "",
  );
  const [reconSourceRef, setReconSourceRef] = useState(
    () => `RECON-${formatShanghaiDate()}`,
  );
  const [reconChannel, setReconChannel] = useState("");
  const [reconPayeeRef, setReconPayeeRef] = useState("");
  const [reconPeriodStart, setReconPeriodStart] = useState("");
  const [reconPeriodEnd, setReconPeriodEnd] = useState("");
  const [reconRows, setReconRows] = useState<EditableStatementRow[]>([
    {
      entryType: "PAYMENT",
      providerTradeNo: "",
      providerRefundNo: "",
      paidYuan: "",
      refundedYuan: "0",
    },
  ]);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive } = useFinanceWriteGuard();

  const isRowTouched = (r: EditableStatementRow): boolean =>
    Boolean(
      r.providerTradeNo.trim() ||
        r.providerRefundNo.trim() ||
        (r.entryType !== "REFUND" && r.paidYuan.trim()) ||
        (r.entryType !== "PAYMENT" &&
          r.refundedYuan.trim() &&
          Number(r.refundedYuan) !== 0),
    );

  const isDirty =
    Boolean(reconPeriodStart || reconPeriodEnd || reconChannel || reconPayeeRef.trim()) ||
    reconRows.some(isRowTouched);

  const prefillReconcileFromSucceeded = () => {
    if (!reconMerchantId) return;
    const hasWindow = Boolean(reconPeriodStart && reconPeriodEnd);
    const startMs = hasWindow ? parseShanghaiInputTime(reconPeriodStart) : Number.NaN;
    const endMs = hasWindow ? parseShanghaiInputTime(reconPeriodEnd) : Number.NaN;
    if (
      (reconPeriodStart && !reconPeriodEnd) ||
      (!reconPeriodStart && reconPeriodEnd) ||
      (hasWindow && (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs))
    ) {
      setModalError("请先完整填写合法的账期开始与账期结束时间（结束时间须晚于开始时间）");
      return;
    }
    setModalError("");
    const paymentById = new Map(payments.map((p) => [p.id, p]));
    const trimmedPayee = reconPayeeRef.trim();

    if (hasWindow) {
      const periodPayRows: EditableStatementRow[] = payments
        .filter((p) => {
          if (p.merchantId !== reconMerchantId || p.state !== "SUCCEEDED" || !p.providerTradeNo) {
            return false;
          }
          if (reconChannel && p.channel !== reconChannel) return false;
          if (trimmedPayee && p.payeeRef !== trimmedPayee) return false;
          const paidMs = p.paidAt ? Date.parse(p.paidAt) : Number.NaN;
          return !Number.isNaN(paidMs) && paidMs >= startMs && paidMs < endMs;
        })
        .map((p) => ({
          entryType: "PAYMENT",
          providerTradeNo: String(p.providerTradeNo ?? ""),
          providerRefundNo: "",
          paidYuan: centsToYuanInput(p.amountCents),
          refundedYuan: "0.00",
        }));

      const periodRefundRows: EditableStatementRow[] = refunds
        .filter((r) => {
          if (r.merchantId !== reconMerchantId || r.state !== "SUCCEEDED" || !r.providerRefundNo) {
            return false;
          }
          const parent = paymentById.get(r.paymentId);
          const settlementChannel = r.settlementChannel || parent?.channel;
          if (reconChannel && settlementChannel !== reconChannel) return false;
          if (trimmedPayee && (!parent || parent.payeeRef !== trimmedPayee)) return false;
          const effectiveRefundAt = r.providerRefundedAt ?? r.confirmedAt;
          const refundMs = effectiveRefundAt ? Date.parse(effectiveRefundAt) : Number.NaN;
          return !Number.isNaN(refundMs) && refundMs >= startMs && refundMs < endMs;
        })
        .map((r) => {
          const parent = paymentById.get(r.paymentId);
          return {
            entryType: "REFUND",
            providerTradeNo: String(parent?.providerTradeNo ?? ""),
            providerRefundNo: String(r.providerRefundNo ?? ""),
            paidYuan: "0.00",
            refundedYuan: centsToYuanInput(r.amountCents),
          };
        });

      const merged = [...periodPayRows, ...periodRefundRows];
      setReconRows(merged);
      if (merged.length === 0) {
        onNotify("所选账期与渠道范围内暂无本地入账/退款流水，将以空账单执行核对", "info");
      }
      return;
    }

    const succeeded = payments.filter((p) => {
      if (p.merchantId !== reconMerchantId || p.state !== "SUCCEEDED" || !p.providerTradeNo) {
        return false;
      }
      if (reconChannel && p.channel !== reconChannel) return false;
      if (trimmedPayee && p.payeeRef !== trimmedPayee) return false;
      return true;
    });
    if (succeeded.length === 0) {
      setReconRows([]);
      onNotify("该商家当前暂无已入账收款流水，将以空账单执行核对", "info");
      return;
    }
    setReconRows(
      succeeded.map((p) => ({
        entryType: "SUMMARY",
        providerTradeNo: String(p.providerTradeNo ?? ""),
        providerRefundNo: "",
        paidYuan: centsToYuanInput(p.amountCents),
        refundedYuan: centsToYuanInput(p.refundedCents),
      })),
    );
  };

  const submitReconcile = async (event: FormEvent) => {
    event.preventDefault();
    if (!reconMerchantId.trim()) {
      setModalError("请选择对账商家");
      return;
    }
    if (!reconSourceRef.trim()) {
      setModalError("请填写外部对账单批次编号");
      return;
    }

    let isoPeriodStart: string | null = null;
    let isoPeriodEnd: string | null = null;
    if (reconPeriodStart || reconPeriodEnd) {
      if (!reconPeriodStart || !reconPeriodEnd) {
        setModalError("请同时填写账期开始与账期结束时间，或均留空执行全量核对");
        return;
      }
      const startMs = parseShanghaiInputTime(reconPeriodStart);
      const endMs = parseShanghaiInputTime(reconPeriodEnd);
      const maxWindowMs = 35 * 24 * 60 * 60 * 1000;
      if (
        Number.isNaN(startMs) ||
        Number.isNaN(endMs) ||
        startMs >= endMs ||
        endMs - startMs > maxWindowMs
      ) {
        setModalError("账期时间范围无效：结束时间必须晚于开始时间，且单次跨度不超过 35 天");
        return;
      }
      isoPeriodStart = new Date(startMs).toISOString();
      isoPeriodEnd = new Date(endMs).toISOString();
    }

    const nonEmptyRows = reconRows.filter(isRowTouched);

    const cleanRows: Array<{
      providerTradeNo?: string | null;
      paidCents: number;
      refundedCents: number;
      entryType?: string | null;
      providerRefundNo?: string | null;
    }> = [];

    for (const row of nonEmptyRows) {
      const paidCents = parseOptionalYuanToCents(row.paidYuan);
      const refundedCents = parseOptionalYuanToCents(row.refundedYuan);
      const tradeNo = row.providerTradeNo.trim();
      const refundNo = row.providerRefundNo.trim();

      if (
        paidCents === null ||
        refundedCents === null ||
        paidCents < 0 ||
        refundedCents < 0
      ) {
        setModalError("对账单明细金额格式无效，请填写非负金额");
        return;
      }

      if (row.entryType === "PAYMENT") {
        if (!tradeNo || paidCents <= 0 || refundedCents !== 0) {
          setModalError("收款流水行需填写渠道交易流水号、大于 0 的实收金额，且已退金额须为 0");
          return;
        }
        cleanRows.push({
          providerTradeNo: tradeNo,
          paidCents,
          refundedCents: 0,
          entryType: "PAYMENT",
        });
      } else if (row.entryType === "REFUND") {
        if (!refundNo || refundedCents <= 0 || paidCents !== 0) {
          setModalError("退款流水行需填写渠道退款单号、大于 0 的已退金额，且实收金额须为 0");
          return;
        }
        cleanRows.push({
          providerTradeNo: tradeNo || null,
          providerRefundNo: refundNo,
          paidCents: 0,
          refundedCents,
          entryType: "REFUND",
        });
      } else {
        if (isoPeriodStart) {
          if (paidCents <= 0 && refundedCents <= 0) {
            setModalError("账期汇总行请至少填写大于 0 的实收金额或已退金额");
            return;
          }
          if (paidCents > 0 && !tradeNo) {
            setModalError("含实收金额的汇总明细行需填写渠道交易流水号");
            return;
          }
          if (refundedCents > 0 && !refundNo) {
            setModalError("账期模式下含已退金额的汇总行需填写渠道退款单号");
            return;
          }
        } else if (!tradeNo || refundedCents > paidCents) {
          setModalError("汇总明细行请填写渠道交易流水号，且未指定账期时已退金额不能大于实收金额");
          return;
        }
        cleanRows.push({
          providerTradeNo: tradeNo || null,
          providerRefundNo: refundNo || null,
          paidCents,
          refundedCents,
          entryType: isoPeriodStart ? "SUMMARY" : null,
        });
      }
    }

    const payload = {
      merchantId: reconMerchantId.trim(),
      sourceReference: reconSourceRef.trim(),
      rows: cleanRows,
      periodStart: isoPeriodStart,
      periodEnd: isoPeriodEnd,
      channel: reconChannel || null,
      payeeRef: reconPayeeRef.trim() || null,
    };
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted }) => {
      if (api.isLive()) {
        const result = await api.runCommand<"finance.reconcile", PlatformReconciliationItem>("finance.reconcile", payload);
        if (!isMounted()) return;
        await onCompleted();
        if (!isMounted()) return;
        onNotify(
          result.mismatches.length === 0
            ? `对账核对完成（核对 ${result.comparedRows} 笔，账实一致）`
            : `对账发现 ${result.mismatches.length} 项差异，请点击「查看明细」核查`,
          result.mismatches.length === 0 ? "success" : "warning",
        );
      } else {
        await onCompleted();
        if (!isMounted()) return;
        onNotify("对账批次已生成", "success");
      }
      onClose();
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "对账提交失败"));
  };

  return (
    <ModalDialog
      open
      width="lg"
      title="发起渠道账单核对"
      dirty={isDirty}
      busy={actionBusy}
      onClose={onClose}
    >
      <form onSubmit={submitReconcile}>
        <div className="form-grid">
          <label className="form-field">
            <span>
              对账商家 <em>*</em>
            </span>
            {knownMerchantIds.length > 0 ? (
              <select
                value={reconMerchantId}
                onChange={(e) => setReconMerchantId(e.target.value)}
              >
                {knownMerchantIds.map((id) => (
                  <option key={id} value={id}>
                    {formatFinanceMerchantOptionLabel(id, merchantNames)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={reconMerchantId}
                onChange={(e) => setReconMerchantId(e.target.value)}
                placeholder="请输入对账商家编号"
              />
            )}
          </label>
          <label className="form-field">
            <span>
              外部对账单批次号 <em>*</em>
            </span>
            <input
              value={reconSourceRef}
              onChange={(e) => setReconSourceRef(e.target.value)}
              placeholder="例如：WX-STATEMENT-20261126"
            />
          </label>
          <label className="form-field">
            <span>账期开始（北京时间，可选，最长 35 天）</span>
            <input
              type="datetime-local"
              value={reconPeriodStart}
              onChange={(e) => setReconPeriodStart(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>账期结束（北京时间，可选，不含结束点）</span>
            <input
              type="datetime-local"
              value={reconPeriodEnd}
              onChange={(e) => setReconPeriodEnd(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>对账渠道（可选）</span>
            <select
              value={reconChannel}
              onChange={(e) => setReconChannel(e.target.value)}
            >
              <option value="">全部渠道</option>
              <option value="WECHAT">微信支付 (WECHAT)</option>
              <option value="BANK">对公银行转账 (BANK)</option>
              <option value="TEST">测试通道 (TEST)</option>
            </select>
          </label>
          <label className="form-field">
            <span>收款账户引用（可选）</span>
            <input
              value={reconPayeeRef}
              onChange={(e) => setReconPayeeRef(e.target.value)}
              placeholder="限定收款商户号或银行账户引用"
            />
          </label>
        </div>

        <div className="form-section-title row-title">
          <span>外部账单收退款明细</span>
          <div className="row-actions">
            <button
              type="button"
              className="link-button"
              onClick={prefillReconcileFromSucceeded}
            >
              一键导入已入账流水
            </button>
            <button
              type="button"
              className="link-button link-blue"
              onClick={() =>
                setReconRows((prev) => [
                  ...prev,
                  {
                    entryType: "PAYMENT",
                    providerTradeNo: "",
                    providerRefundNo: "",
                    paidYuan: "",
                    refundedYuan: "0",
                  },
                ])
              }
            >
              + 新增收款行
            </button>
            <button
              type="button"
              className="link-button link-blue"
              onClick={() =>
                setReconRows((prev) => [
                  ...prev,
                  {
                    entryType: "REFUND",
                    providerTradeNo: "",
                    providerRefundNo: "",
                    paidYuan: "0",
                    refundedYuan: "",
                  },
                ])
              }
            >
              + 新增退款行
            </button>
          </div>
        </div>

        <div className="tier-table">
          <div className="tier-row tier-head recon-statement-row">
            <span>流水类型</span>
            <span>渠道交易流水号</span>
            <span>渠道退款单号</span>
            <span>实收金额（元）</span>
            <span>已退金额（元）</span>
          </div>
          {reconRows.map((row, idx) => (
            <div className="tier-row recon-statement-row" key={idx}>
              <select
                value={row.entryType}
                onChange={(e) => {
                  const nextType = e.target.value as ReconEntryType;
                  setReconRows((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            entryType: nextType,
                            paidYuan: nextType === "REFUND" ? "0" : item.paidYuan,
                            refundedYuan:
                              nextType === "PAYMENT" ? "0" : item.refundedYuan,
                          }
                        : item,
                    ),
                  );
                }}
              >
                <option value="PAYMENT">收款流水</option>
                <option value="REFUND">退款流水</option>
                <option value="SUMMARY">汇总对账</option>
              </select>
              <input
                value={row.providerTradeNo}
                onChange={(e) =>
                  setReconRows((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? { ...item, providerTradeNo: e.target.value }
                        : item,
                    ),
                  )
                }
                placeholder={
                  row.entryType === "REFUND"
                    ? "原交易单号（可选）"
                    : "填写渠道交易流水号"
                }
              />
              <input
                value={row.providerRefundNo}
                disabled={row.entryType === "PAYMENT"}
                onChange={(e) =>
                  setReconRows((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? { ...item, providerRefundNo: e.target.value }
                        : item,
                    ),
                  )
                }
                placeholder={
                  row.entryType === "PAYMENT"
                    ? "收款行无需填写"
                    : "填写渠道退款单号"
                }
              />
              <input
                value={row.paidYuan}
                disabled={row.entryType === "REFUND"}
                onChange={(e) =>
                  setReconRows((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, paidYuan: e.target.value } : item,
                    ),
                  )
                }
                placeholder="0.00"
              />
              <div className="row-actions">
                <input
                  className="flex-1"
                  value={row.refundedYuan}
                  disabled={row.entryType === "PAYMENT"}
                  onChange={(e) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, refundedYuan: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder="0.00"
                />
                {reconRows.length > 0 && (
                  <button
                    type="button"
                    className="link-button link-red"
                    onClick={() =>
                      setReconRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    删除
                  </button>
                )}
              </div>
            </div>
          ))}
          {reconRows.length === 0 && (
            <div className="empty-inline compact-empty">
              当前无外部流水明细，提交后将核查所选账期与渠道内是否存在未登记在账单中的本地收退款单。
            </div>
          )}
        </div>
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
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={actionBusy}
          >
            {actionBusy ? "比对中…" : "提交对账核对"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
