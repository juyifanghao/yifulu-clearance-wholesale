import { useState } from "react";
import { Alert, Button, Descriptions, Drawer, Space } from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { CopyId } from "../../../components/ui";
import {
  formatShanghaiDateTime,
  humanizeReconciliationMismatch,
} from "../../../constants/domainLabels";
import { resolveReconciliationMerchantName } from "../../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../../domain/money";
import { fetchFinanceResource } from "../../../queries/financeQueries";
import { formatClientError } from "../../../services/httpClient";
import type {
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
} from "../../../types";
import { formatChannel, formatPeriodWindow } from "./reconcileStatementModel";

function LedgerReference({ mismatch }: { mismatch: string }) {
  const separator = mismatch.indexOf(":");
  const category = separator >= 0 ? mismatch.slice(0, separator) : "";
  const id = separator >= 0 ? mismatch.slice(separator + 1) : "";
  const isPayment =
    category === "AMOUNT_MISMATCH" || category === "EXTERNAL_MISSING";
  const isRefund =
    category === "REFUND_AMOUNT_MISMATCH" ||
    category === "EXTERNAL_REFUND_MISSING";
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (!id || (!isPayment && !isRefund)) {
    return null;
  }

  async function load() {
    setBusy(true);
    try {
      if (isRefund) {
        const refund = await fetchFinanceResource<PlatformRefundItem>(
          "refunds",
          id,
        );
        setDetails([
          `关联订单：${refund.orderId}`,
          `原收款单：${refund.paymentId}`,
          `渠道退款流水：${refund.providerRefundNo || "未登记"}`,
          `本地退款金额：${formatMoneyFromCents(refund.amountCents)}`,
        ]);
      } else {
        const payment = await fetchFinanceResource<PlatformPaymentItem>(
          "payments",
          id,
        );
        setDetails([
          `关联订单：${payment.orderId}`,
          `渠道支付流水：${payment.providerTradeNo || "未登记"}`,
          `本地支付金额：${formatMoneyFromCents(payment.amountCents)}`,
          `当前累计退款：${formatMoneyFromCents(payment.refundedCents)}`,
        ]);
      }
    } catch (cause) {
      setDetails([formatClientError(cause, "platform", "流水读取失败")]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5 text-dense">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ink-muted">
          {isRefund ? "关联退款单：" : "关联收款单："}
        </span>
        <CopyId id={id} />
        <Button
          size="small"
          type="link"
          loading={busy}
          onClick={() => void load()}
        >
          查看当前账务流水
        </Button>
      </div>
      {details.length > 0 && (
        <div className="rounded bg-surface px-2.5 py-1.5 text-ink-secondary space-y-0.5">
          {details.map((detail) => (
            <div key={detail}>{detail}</div>
          ))}
        </div>
      )}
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
      size="large"
      destroyOnHidden
      onClose={onClose}
      title={
        detailRecon ? (
          <div>
            <Space size={8} align="center">
              <span className="text-base font-semibold text-ink-primary">
                渠道对账核对报告
              </span>
              <ConsoleStatusTag
                domain="reconciliation"
                code={
                  detailRecon.mismatches.length === 0 ? "MATCHED" : "MISMATCH"
                }
                labelOverride={
                  detailRecon.mismatches.length === 0
                    ? undefined
                    : `发现差异 (${detailRecon.mismatches.length})`
                }
              />
            </Space>
            <div className="mt-0.5 text-dense font-normal text-ink-muted">
              对账商家：
              {resolveReconciliationMerchantName(detailRecon, merchantNames)} ·
              核对时间 {formatShanghaiDateTime(detailRecon.createdAt)}
            </div>
          </div>
        ) : (
          "渠道对账核对报告"
        )
      }
      footer={
        <div className="flex justify-end">
          <Button onClick={onClose}>关闭</Button>
        </div>
      }
    >
      {detailRecon && (
        <div className="space-y-4">
          <Descriptions
            size="small"
            bordered
            column={2}
            items={[
              {
                key: "id",
                label: "对账批次编号",
                children: <CopyId id={detailRecon.id} />,
              },
              {
                key: "merchant",
                label: "对账商家",
                children: resolveReconciliationMerchantName(
                  detailRecon,
                  merchantNames,
                ),
              },
              {
                key: "source",
                label: "外部对账单编号",
                children: detailRecon.sourceReference,
              },
              {
                key: "channel",
                label: "对账渠道 / 收款账户",
                children: `${formatChannel(detailRecon.channel)}${
                  detailRecon.payeeRef ? `（${detailRecon.payeeRef}）` : ""
                }`,
              },
              {
                key: "window",
                label: "账期时间窗口",
                span: 2,
                children: formatPeriodWindow(
                  detailRecon.periodStart,
                  detailRecon.periodEnd,
                ),
              },
              {
                key: "rows",
                label: "本地已入账比对笔数",
                span: 2,
                children: (
                  <span>
                    <b>{detailRecon.comparedRows} 笔</b>
                    {(typeof detailRecon.comparedPayments === "number" ||
                      typeof detailRecon.comparedRefunds === "number") && (
                      <span className="text-ink-muted">
                        {" "}
                        （收款{" "}
                        {detailRecon.comparedPayments ??
                          detailRecon.comparedRows}{" "}
                        笔 / 退款 {detailRecon.comparedRefunds ?? 0} 笔）
                      </span>
                    )}
                  </span>
                ),
              },
            ]}
          />

          <div className="space-y-2.5">
            <div className="text-console font-semibold text-ink-primary">
              比对差异清单（{detailRecon.mismatches.length} 项）
            </div>
            {detailRecon.mismatches.length === 0 ? (
              <Alert
                type="success"
                showIcon
                title="渠道流水与本地账单逐笔核对一致，无差异"
              />
            ) : (
              <div className="space-y-2.5">
                {detailRecon.mismatches.map((raw, idx) => {
                  const parsed = humanizeReconciliationMismatch(raw);
                  return (
                    <div
                      key={`${raw}-${idx}`}
                      className="space-y-1.5 rounded-lg border border-line bg-canvas-subtle p-3"
                    >
                      <ConsoleStatusTag
                        domain="reconciliation"
                        code={
                          parsed.tone === "red"
                            ? "MISMATCH_RED"
                            : "MISMATCH_ORANGE"
                        }
                        labelOverride={parsed.tag}
                      />
                      <p className="m-0 text-console text-ink-primary">
                        {parsed.detail}
                      </p>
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
        </div>
      )}
    </Drawer>
  );
}
