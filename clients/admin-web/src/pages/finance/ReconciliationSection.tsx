import { useState } from "react";
import { Button, Empty, Tag, type TableColumnsType } from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/ui";
import {
  formatShanghaiDateTime,
  humanizeReconciliationMismatch,
} from "../../constants/domainLabels";
import { resolveReconciliationMerchantName } from "../../domain/financeMerchant";
import type { PlatformReconciliationItem } from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import { ReconciliationDetailDrawer } from "./reconciliation/ReconciliationDetailDrawer";
import {
  formatChannel,
  formatPeriodWindow,
} from "./reconciliation/reconcileStatementModel";

export { ReconcileStatementModal } from "./reconciliation/ReconcileStatementModal";

export function ReconciliationSection({
  reconciliations,
  merchantNames,
  canReconcile,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: {
  reconciliations: PlatformReconciliationItem[];
  merchantNames: Map<string, string>;
  canReconcile: boolean;
  loading?: boolean;
  error?: QueryErrorInfo | null;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}) {
  const [detailRecon, setDetailRecon] =
    useState<PlatformReconciliationItem | null>(null);

  if (!canReconcile) {
    return (
      <div className="rounded-xl border border-line bg-surface py-10">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无对账记录查看权限，请联系管理员开通财务对账权限"
        />
      </div>
    );
  }

  const columns: TableColumnsType<PlatformReconciliationItem> = [
    {
      title: "对账批次",
      key: "id",
      width: 150,
      render: (_, rec) => <CopyId id={rec.id} />,
    },
    {
      title: "对账商家",
      key: "merchant",
      width: 170,
      render: (_, rec) => (
        <span className="font-semibold text-ink-primary">
          {resolveReconciliationMerchantName(rec, merchantNames)}
        </span>
      ),
    },
    {
      title: "外部账单与范围",
      key: "scope",
      width: 240,
      render: (_, rec) => (
        <div className="space-y-0.5">
          <div className="text-ink-primary">{rec.sourceReference}</div>
          <div className="text-dense text-ink-muted">
            {formatChannel(rec.channel)} ·{" "}
            {formatPeriodWindow(rec.periodStart, rec.periodEnd)}
          </div>
        </div>
      ),
    },
    {
      title: "核对笔数",
      key: "rows",
      width: 130,
      render: (_, rec) => {
        const hasLedgerBreakdown =
          Boolean(rec.periodStart && rec.periodEnd) ||
          (rec.comparedRefunds ?? 0) > 0;
        return (
          <div className="space-y-0.5">
            <b className="text-ink-primary">{rec.comparedRows} 笔</b>
            {hasLedgerBreakdown && (
              <div className="text-dense text-ink-muted">
                收 {rec.comparedPayments ?? 0} / 退 {rec.comparedRefunds ?? 0}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "核对结论",
      key: "status",
      width: 140,
      render: (_, rec) => (
        <ConsoleStatusTag
          domain="reconciliation"
          code={rec.mismatches.length === 0 ? "MATCHED" : "MISMATCH"}
          labelOverride={
            rec.mismatches.length === 0
              ? undefined
              : `发现差异 (${rec.mismatches.length})`
          }
        />
      ),
    },
    {
      title: "差异摘要",
      key: "summary",
      render: (_, rec) => {
        const parsedMismatches = rec.mismatches.map(
          humanizeReconciliationMismatch,
        );
        if (parsedMismatches.length === 0) {
          return <span className="text-dense text-ink-muted">无差异</span>;
        }
        return (
          <div className="space-y-0.5">
            <Tag color="error" variant="filled" className="m-0">
              {parsedMismatches[0]?.tag}
            </Tag>
            <div className="text-dense text-status-danger">
              {parsedMismatches[0]?.detail}
              {parsedMismatches.length > 1
                ? ` 等 ${parsedMismatches.length} 项`
                : ""}
            </div>
          </div>
        );
      },
    },
    {
      title: "核对时间",
      key: "createdAt",
      width: 165,
      render: (_, rec) => (
        <span className="whitespace-nowrap text-dense text-ink-muted tabular-nums">
          {formatShanghaiDateTime(rec.createdAt)}
        </span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 100,
      render: (_, rec) => (
        <Button size="small" onClick={() => setDetailRecon(rec)}>
          查看明细
        </Button>
      ),
    },
  ];

  return (
    <>
      <ConsoleTableCard<PlatformReconciliationItem>
        error={
          error
            ? {
                title: "读取渠道对账记录失败",
                message: error.message,
                onRetry,
              }
            : null
        }
        columns={columns}
        dataSource={reconciliations}
        rowKey="id"
        loading={loading}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        emptyTitle="暂无渠道对账记录"
        emptyDescription="支持按账期窗口、渠道与收退款双流比对外部账单与本地入账记录"
      />

      <ReconciliationDetailDrawer
        detailRecon={detailRecon}
        merchantNames={merchantNames}
        onClose={() => setDetailRecon(null)}
      />
    </>
  );
}
