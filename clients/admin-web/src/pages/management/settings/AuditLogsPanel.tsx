import type { AuditLogItem } from "../../../types";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
} from "../../../components/ui";
import {
  AUDIT_GROUPS,
  classifyAuditGroup,
  humanizeAuditCommand,
  humanizeAuditTarget,
} from "../../../constants/domainLabels";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { ALL_AUDIT_GROUPS } from "./settingsModel";

/**
 * 平台操作日志筛选与分页表格面板（无状态展示组件）。
 */
export function AuditLogsPanel({
  canReadAudit,
  auditLogsCount,
  visibleAuditLogs,
  auditLoading,
  auditLoadingMore,
  auditError,
  auditNextCursor,
  auditQuery,
  auditGroup,
  onQueryChange,
  onGroupChange,
  onRetry,
  onLoadMore,
}: {
  canReadAudit: boolean;
  auditLogsCount: number;
  visibleAuditLogs: readonly AuditLogItem[];
  auditLoading: boolean;
  auditLoadingMore: boolean;
  auditError: QueryErrorInfo | null;
  auditNextCursor: string | null;
  auditQuery: string;
  auditGroup: string;
  onQueryChange: (value: string) => void;
  onGroupChange: (value: string) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  return (
    <div className="table-card mb-18">
      <div className="table-toolbar">
        <div className="audit-toolbar-title">
          <b>平台操作日志</b>
          <span>
            {auditError && auditLogsCount === 0
              ? "读取异常"
              : `已加载 ${visibleAuditLogs.length} 条`}
          </span>
        </div>
        {canReadAudit && (
          <div className="audit-toolbar-filters">
            <div className="filter-search compact-search">
              <Icon name="search" size={15} />
              <input
                value={auditQuery}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="搜索事项、目标单号或执行人"
              />
            </div>
            <select
              value={auditGroup}
              onChange={(e) => onGroupChange(e.target.value)}
              aria-label="按操作领域筛选"
            >
              <option value={ALL_AUDIT_GROUPS}>全部领域</option>
              {AUDIT_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {!canReadAudit ? (
        <EmptyState
          title="暂无操作日志查看权限"
          desc="请联系管理员开通查看权限"
        />
      ) : auditError && auditLogsCount === 0 ? (
        <div className="panel-inner-banner">
          <QueryErrorBanner
            error={auditError}
            title="审计日志读取失败"
            onRetry={onRetry}
          />
        </div>
      ) : visibleAuditLogs.length === 0 ? (
        <EmptyState
          title={auditLoading ? "正在读取操作日志…" : "暂无匹配的审计记录"}
        />
      ) : (
        <>
          {auditError && (
            <div className="panel-inner-banner">
              <QueryErrorBanner
                compact
                error={auditError}
                title="刷新审计日志失败（当前展示已缓存记录）"
                onRetry={onRetry}
              />
            </div>
          )}
          <div className="data-table audit-log-table">
            <div className="data-thead">
              <span>操作事项</span>
              <span>业务领域</span>
              <span>作用对象</span>
              <span>所属商家范围</span>
              <span>执行账号</span>
              <span>记录时间</span>
            </div>
            {visibleAuditLogs.map((entry) => (
              <div className="data-tr" key={entry.id}>
                <span>
                  <b>{humanizeAuditCommand(entry.command)}</b>
                  <small>
                    流水 <CopyId id={entry.id} />
                  </small>
                </span>
                <span>
                  <span className="tag tag-soft">
                    {classifyAuditGroup(entry.command)}
                  </span>
                </span>
                <span>
                  <b>{humanizeAuditTarget(entry.targetType)}</b>
                  {entry.targetId && (
                    <small>
                      <CopyId id={entry.targetId} />
                    </small>
                  )}
                </span>
                <span>
                  {entry.merchantId ? (
                    <CopyId id={entry.merchantId} />
                  ) : (
                    <span className="muted-text">平台全局</span>
                  )}
                </span>
                <span>
                  <CopyId id={entry.ownerId} />
                </span>
                <span className="muted-text">{entry.occurredAt}</span>
              </div>
            ))}
          </div>
          {auditNextCursor && (
            <div className="table-load-more-bar">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={auditLoadingMore}
                onClick={onLoadMore}
              >
                {auditLoadingMore ? "正在加载…" : "加载更多"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
