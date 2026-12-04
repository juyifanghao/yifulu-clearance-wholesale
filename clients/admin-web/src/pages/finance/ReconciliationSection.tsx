import { useState } from "react";
import { CopyId, EmptyState, StatusBadge } from "../../components/ui";
import {
  formatShanghaiDateTime,
  humanizeReconciliationMismatch,
} from "../../constants/domainLabels";
import { resolveFinanceMerchantName } from "../../domain/financeMerchant";
import type { PlatformReconciliationItem } from "../../types";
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

      <ReconciliationDetailDrawer
        detailRecon={detailRecon}
        merchantNames={merchantNames}
        onClose={() => setDetailRecon(null)}
      />
    </>
  );
}
