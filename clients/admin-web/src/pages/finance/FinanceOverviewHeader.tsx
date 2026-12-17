import {
  AccountBookOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { Alert, Button, Input, Select, Space, Tag } from "antd";
import { PageTitle } from "../../components/ui";
import { formatMoneyFromCents } from "../../domain/money";
import type { HealthStatus } from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import type { FinanceTotalsSummary } from "./financePageModel";

const CHANNEL_FILTER_OPTIONS = [
  { label: "全部收款渠道", value: "全部渠道" },
  { label: "微信支付", value: "WECHAT" },
  { label: "银行对公转账", value: "BANK" },
  { label: "测试收款通道", value: "TEST" },
];

export function FinanceOverviewHeader({
  health,
  loading,
  canReconcile,
  financeError,
  totals,
  query,
  channelFilter,
  channelFilterApplicable = true,
  onReload,
  onOpenReconcile,
  onQueryChange,
  onChannelFilterChange,
}: {
  health: HealthStatus | null;
  loading: boolean;
  canReconcile: boolean;
  financeError: QueryErrorInfo | null;
  totals: FinanceTotalsSummary | null;
  query: string;
  channelFilter: string;
  channelFilterApplicable?: boolean;
  onReload: () => void;
  onOpenReconcile: () => void;
  onQueryChange: (value: string) => void;
  onChannelFilterChange: (value: string) => void;
}) {
  const isSimulatedMode =
    health?.wechatPayMode === "SIMULATOR" || Boolean(health?.wechatPaySimulator);
  const pendingPaymentsCount = totals?.pendingPayments;
  const pendingInvoicesCount = totals?.pendingInvoices;
  const pendingRefundsCount = totals?.pendingRefunds;
  const refundInvoiceCount =
    pendingInvoicesCount != null && pendingRefundsCount != null
      ? pendingInvoicesCount + pendingRefundsCount
      : null;

  return (
    <div className="space-y-4 mb-4">
      <PageTitle
        title="财务与对账工作台"
        action={
          <Space wrap size={10}>
            {health && !health.liveMode && (
              <Tag
                color="warning"
                variant="filled"
                role="status"
                title="当前为沙箱模拟环境，所有收退款操作不发生真实资金划拨"
                className="m-0 px-2.5 py-1 text-dense font-medium"
              >
                {isSimulatedMode
                  ? "模拟资金通道 · 非真实资金"
                  : "演示沙箱环境 · 非真实资金"}
              </Tag>
            )}
            <Button
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={onReload}
            >
              {loading ? "同步中…" : "刷新账单"}
            </Button>
            <Button
              type="primary"
              icon={<AccountBookOutlined />}
              disabled={!canReconcile}
              title={canReconcile ? undefined : "当前账号暂无对账权限"}
              onClick={onOpenReconcile}
            >
              发起渠道对账
            </Button>
          </Space>
        }
      />

      {financeError && (
        <Alert
          type="error"
          showIcon
          title="财务账单加载失败"
          description={financeError.message}
          action={
            <Button size="small" onClick={onReload}>
              重试
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
          <span className="block text-dense text-ink-muted">
            待核验收款 / 异常
          </span>
          <b className="mt-1 block text-xl font-bold text-ink-primary">
            {pendingPaymentsCount ?? "—"}
          </b>
          <small
            className={
              pendingPaymentsCount != null && pendingPaymentsCount > 0
                ? "text-dense text-status-warning-orange"
                : "text-dense text-ink-muted"
            }
          >
            {pendingPaymentsCount == null
              ? "—"
              : pendingPaymentsCount > 0
                ? "待核对入账或关单"
                : "全部已核对"}
          </small>
        </div>

        <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
          <span className="block text-dense text-ink-muted">
            待执行退款 / 开票
          </span>
          <b className="mt-1 block text-xl font-bold text-ink-primary">
            {refundInvoiceCount ?? "—"}
          </b>
          <small
            className={
              refundInvoiceCount != null && refundInvoiceCount > 0
                ? "text-dense text-status-danger"
                : "text-dense text-ink-muted"
            }
          >
            退款 {pendingRefundsCount ?? "—"} · 开票/红冲{" "}
            {pendingInvoicesCount ?? "—"}（含待核红冲{" "}
            {totals?.pendingRedFlushVerifications ?? "—"}）
          </small>
        </div>

        <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
          <span className="block text-dense text-ink-muted">已到账总额</span>
          <b className="mt-1 block text-xl font-bold text-ink-primary">
            {canReconcile && totals?.confirmedPaymentCents != null
              ? formatMoneyFromCents(totals.confirmedPaymentCents)
              : "—"}
          </b>
        </div>

        <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
          <span className="block text-dense text-ink-muted">已退款总额</span>
          <b className="mt-1 block text-xl font-bold text-ink-primary">
            {canReconcile && totals?.refundedCents != null
              ? formatMoneyFromCents(totals.refundedCents)
              : "—"}
          </b>
        </div>

        {canReconcile && (
          <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
            <span className="block text-dense text-ink-muted">成交净实收</span>
            <b className="mt-1 block text-xl font-bold text-ink-primary">
              {totals?.netPaidCents != null
                ? formatMoneyFromCents(totals.netPaidCents)
                : "—"}
            </b>
          </div>
        )}

        {canReconcile && (
          <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
            <span className="block text-dense text-ink-muted">
              待处理对账差异组数
            </span>
            <b className="mt-1 block text-xl font-bold text-ink-primary">
              {totals?.reconciliationMismatches ?? "—"}
            </b>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-ink-placeholder" />}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="搜索单号、渠道流水号、发票抬头或商家名称"
          aria-label="搜索财务单据"
          className="w-80 max-w-full"
        />
        <Select
          aria-label="按支付渠道筛选"
          value={channelFilter}
          onChange={onChannelFilterChange}
          options={CHANNEL_FILTER_OPTIONS}
          disabled={!channelFilterApplicable}
          title={
            channelFilterApplicable
              ? undefined
              : "当前页签不按支付渠道筛选（仅收款核验、退款执行、对账记录适用）"
          }
          className="w-44"
        />
      </div>
    </div>
  );
}
