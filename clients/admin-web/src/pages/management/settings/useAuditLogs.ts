import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type AccessContext,
  getAccessEpochKey,
} from "../../../domain/accessControl";
import type { AuditLogItem, ToastMessage } from "../../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import {
  ALL_AUDIT_GROUPS,
  DEMO_AUDIT_LOGS,
  appendUniqueAuditLogs,
  filterAuditLogs,
} from "./settingsModel";

export interface AuditLogsPageResult {
  items: AuditLogItem[];
  nextCursor?: string | null;
}

export interface AuditLogsApi {
  isLive: () => boolean;
  loadAuditLogsPage: (cursor?: string) => Promise<AuditLogsPageResult>;
}

/**
 * 封装平台操作日志的并发安全分页拉取、跨权限作用域清理与关键词/领域筛选。
 * 通过 useRequestEpoch(auditScopeKey) 隔离并发刷新与游标加载，防止旧角色/旧页响应串户污染。
 */
export function useAuditLogs({
  isPlatform,
  access,
  canReadAudit,
  auditApi,
  onNotify,
}: {
  isPlatform: boolean;
  access: AccessContext;
  canReadAudit: boolean;
  auditApi: AuditLogsApi;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(() =>
    auditApi.isLive() ? [] : DEMO_AUDIT_LOGS,
  );
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditError, setAuditError] = useState<QueryErrorInfo | null>(null);
  const [auditNextCursor, setAuditNextCursor] = useState<string | null>(null);
  const [auditQuery, setAuditQuery] = useState("");
  const [auditGroup, setAuditGroup] = useState(ALL_AUDIT_GROUPS);

  const auditScopeKey = `${isPlatform ? "platform" : "merchant"}:${getAccessEpochKey(access)}`;
  const {
    nextEpoch: nextAuditEpoch,
    isCurrent: isAuditCurrent,
    resetLoadMore: resetAuditLoadMore,
    runLoadMore: runAuditLoadMore,
  } = useRequestEpoch(auditScopeKey);

  const loadAudit = useCallback(async () => {
    if (!isPlatform || !canReadAudit || !auditApi.isLive()) return;
    const { epoch } = nextAuditEpoch();
    setAuditLoading(true);
    setAuditError(null);
    try {
      const page = await auditApi.loadAuditLogsPage();
      if (!isAuditCurrent(epoch)) return;
      resetAuditLoadMore();
      setAuditLogs(page.items);
      setAuditNextCursor(page.nextCursor ?? null);
    } catch (cause) {
      if (!isAuditCurrent(epoch)) return;
      setAuditError(
        classifyQueryError(cause, "读取平台审计日志失败，请稍后刷新重试"),
      );
    } finally {
      if (isAuditCurrent(epoch)) setAuditLoading(false);
    }
  }, [
    isPlatform,
    canReadAudit,
    auditApi,
    nextAuditEpoch,
    isAuditCurrent,
    resetAuditLoadMore,
  ]);

  // 作用域或权限代际切换时立即清空上一操作人的日志缓存并按当前作用域重新拉取
  useEffect(() => {
    if (!auditScopeKey || !auditApi.isLive()) return;
    setAuditLogs([]);
    setAuditNextCursor(null);
    setAuditError(null);
    void loadAudit();
  }, [auditScopeKey, auditApi, loadAudit]);

  const loadMoreAudit = () => {
    if (!auditNextCursor || auditLoading || !isPlatform || !canReadAudit) {
      return;
    }
    const cursor = auditNextCursor;
    return runAuditLoadMore(
      setAuditLoadingMore,
      async ({ isCurrent: isLoadMoreCurrent }) => {
        const page = await auditApi.loadAuditLogsPage(cursor);
        if (!isLoadMoreCurrent()) return;
        setAuditLogs((prev) => appendUniqueAuditLogs(prev, page.items));
        setAuditNextCursor(page.nextCursor ?? null);
      },
      (cause) =>
        onNotify?.(
          cause instanceof Error ? cause.message : "加载更多审计记录失败",
          "warning",
        ),
    );
  };

  const visibleAuditLogs = useMemo(
    () => filterAuditLogs(auditLogs, auditGroup, auditQuery),
    [auditLogs, auditGroup, auditQuery],
  );

  return {
    auditLogs,
    visibleAuditLogs,
    auditLoading,
    auditLoadingMore,
    auditError,
    auditNextCursor,
    auditQuery,
    setAuditQuery,
    auditGroup,
    setAuditGroup,
    loadAudit,
    loadMoreAudit,
  };
}
