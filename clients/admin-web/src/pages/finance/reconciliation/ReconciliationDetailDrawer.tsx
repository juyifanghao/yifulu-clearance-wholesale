import { useState } from "react";
import { Drawer } from "../../../components/Overlays";
import { CopyId, Icon, StatusBadge } from "../../../components/ui";
import {
  formatShanghaiDateTime,
  humanizeReconciliationMismatch,
} from "../../../constants/domainLabels";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import { api } from "../../../services/api";
import type {
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
} from "../../../types";
import { formatChannel, formatPeriodWindow } from "./reconcileStatementModel";

function LedgerReference({ mismatch }: { mismatch: string }) {
  const separator = mismatch.indexOf(":");
  const category = mismatch.slice(0, separator);
  const id = mismatch.slice(separator + 1);
  const isPayment =
    category === "AMOUNT_MISMATCH" || category === "EXTERNAL_MISSING";
  const isRefund =
    category === "REFUND_AMOUNT_MISMATCH" ||
    category === "EXTERNAL_REFUND_MISSING";
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      if (isRefund) {
        const refund = await api.resource<PlatformRefundItem>("refunds", id);
        setDetails([
          `订单 ${refund.orderId}`,
          `支付单 ${refund.paymentId}`,
          `退款流水 ${refund.providerRefundNo || "未登记"}`,
          `本地退款金额 ${refund.amountCents} 分`,
        ]);
      } else {
        const payment = await api.resource<PlatformPaymentItem>("payments", id);
        setDetails([
          `订单 ${payment.orderId}`,
          `支付流水 ${payment.providerTradeNo || "未登记"}`,
          `本地支付金额 ${payment.amountCents} 分`,
          `当前累计退款 ${payment.refundedCents} 分`,
        ]);
      }
    } catch (cause) {
      setDetails([cause instanceof Error ? cause.message : "流水读取失败"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <code>{mismatch}</code>
      {(isPayment || isRefund) && (
        <button
          type="button"
          className="link-button"
          disabled={busy}
          onClick={() => void load()}
        >
          查看当前账务流水
        </button>
      )}
      {details.map((detail) => (
        <p key={detail}>{detail}</p>
      ))}
    </div>
  );
}

export function ReconciliationDetailDrawer({
  detailRecon,
  merchantNames,
  onClose,
}: {
  detailRecon: PlatformReconciliationItem | null;
  merchantNames: Map<string, string>;
  onClose: () => void;
}) {
  return (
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
      onClose={onClose}
      footer={
        <>
          <span />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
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
                    （收款{" "}
                    {detailRecon.comparedPayments ?? detailRecon.comparedRows}{" "}
                    笔 / 退款 {detailRecon.comparedRefunds ?? 0} 笔）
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
                      <LedgerReference
                        key={detailRecon.id + raw}
                        mismatch={raw}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </Drawer>
  );
}
