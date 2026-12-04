import { Icon, PageTitle, QueryErrorBanner } from "../../components/ui";
import { formatMoneyFromCents } from "../../domain/money";
import type { HealthStatus } from "../../types";
import type { QueryErrorInfo } from "../../utils/useRequestEpoch";
import type { FinanceTotalsSummary } from "./financePageModel";

export function FinanceOverviewHeader({
  health,
  loading,
  canReconcile,
  financeError,
  totals,
  query,
  channelFilter,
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
    <>
      <PageTitle
        title="财务与对账工作台"
        action={
          <div className="page-title-actions">
            {health && !health.liveMode && (
              <span
                className="sim-tag"
                role="status"
                title="当前为沙箱模拟环境，所有收退款操作不发生真实资金划拨"
              >
                {isSimulatedMode
                  ? "模拟资金通道 · 非真实资金"
                  : "演示沙箱环境 · 非真实资金"}
              </span>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loading}
              onClick={onReload}
            >
              <Icon name="refresh" size={15} />
              {loading ? "同步中…" : "刷新账单"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canReconcile}
              title={canReconcile ? undefined : "当前账号暂无对账权限"}
              onClick={onOpenReconcile}
            >
              <Icon name="coins" size={16} />
              发起渠道对账
            </button>
          </div>
        }
      />

      <QueryErrorBanner
        error={financeError}
        title="财务账单加载失败"
        onRetry={onReload}
      />

      <div className="order-summary">
        <div>
          <span>待核验收款 / 异常</span>
          <b>{pendingPaymentsCount ?? "—"}</b>
          <em
            className={
              pendingPaymentsCount != null && pendingPaymentsCount > 0
                ? "warn"
                : undefined
            }
          >
            {pendingPaymentsCount == null
              ? "—"
              : pendingPaymentsCount > 0
                ? "待核对入账或关单"
                : "全部已核对"}
          </em>
        </div>
        <div>
          <span>待执行退款 / 开票</span>
          <b>{refundInvoiceCount ?? "—"}</b>
          <em
            className={
              refundInvoiceCount != null && refundInvoiceCount > 0
                ? "danger"
                : undefined
            }
          >
            退款 {pendingRefundsCount ?? "—"} · 开票/红冲{" "}
            {pendingInvoicesCount ?? "—"}（含待核红冲{" "}
            {totals?.pendingRedFlushVerifications ?? "—"}）
          </em>
        </div>
        <div>
          <span>已到账总额</span>
          <b>
            {canReconcile && totals?.confirmedPaymentCents != null
              ? formatMoneyFromCents(totals.confirmedPaymentCents)
              : "—"}
          </b>
        </div>
        <div>
          <span>已退款总额</span>
          <b>
            {canReconcile && totals?.refundedCents != null
              ? formatMoneyFromCents(totals.refundedCents)
              : "—"}
          </b>
        </div>
        {canReconcile && (
          <div>
            <span>成交净实收</span>
            <b>
              {totals?.netPaidCents != null
                ? formatMoneyFromCents(totals.netPaidCents)
                : "—"}
            </b>
          </div>
        )}
        {canReconcile && (
          <div>
            <span>待处理对账差异组数</span>
            <b>{totals?.reconciliationMismatches ?? "—"}</b>
          </div>
        )}
      </div>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索单号、渠道流水号、发票抬头或商家名称"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => onQueryChange("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={channelFilter}
          onChange={(e) => onChannelFilterChange(e.target.value)}
          aria-label="按支付渠道筛选"
        >
          <option value="全部渠道">全部收款渠道</option>
          <option value="WECHAT">微信支付</option>
          <option value="BANK">银行对公转账</option>
          <option value="TEST">测试收款通道</option>
        </select>
      </div>
    </>
  );
}
