import { useMemo, useState } from "react";
import { ReloadOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import { Button, Space } from "antd";
import {
  ANONYMOUS_ACCESS,
  hasPermission,
  isPlatformAdmin,
  type AccessContext,
} from "../../domain/accessControl";
import { formatShanghaiTimeOnly } from "../../domain/dateTime";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { usePlatformHealthQuery } from "../../queries/platform/platformDashboardQueries";
import {
  usePlatformAuditLogsQuery,
  usePlatformPiiStatusQuery,
  useReencryptPiiMutation,
  useRunSystemJobsMutation,
} from "../../queries/platform/platformGovernanceQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type {
  LiveUser,
  ShopInfo,
  SystemJobsResult,
  ToastMessage,
} from "../../types";
import { classifyQueryError } from "../../utils/queryError";
import { AccountInfoPanel } from "./settings/AccountInfoPanel";
import { AuditLogsPanel } from "./settings/AuditLogsPanel";
import {
  PiiEncryptionPanel,
  ScheduledJobsPanel,
} from "./settings/PlatformOpsPanels";
import { SystemHealthPanel } from "./settings/SystemHealthPanel";
import {
  ALL_AUDIT_GROUPS,
  filterAuditLogs,
  formatPiiReencryptNotice,
  formatSystemJobsNotice,
  resolveAccountSummary,
} from "./settings/settingsModel";

export interface SettingsPageProps {
  isPlatform?: boolean;
  liveUser?: LiveUser | null;
  liveMode?: boolean;
  merchantId?: string;
  access?: AccessContext;
  merchantName?: string;
  shopInfo?: ShopInfo | null;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 系统设置与运维审计中心（Ant Design v6 + TanStack Query 自主订阅）。
 */
export function SettingsPage({
  isPlatform = false,
  liveUser,
  liveMode,
  merchantId,
  access = ANONYMOUS_ACCESS,
  merchantName,
  shopInfo,
  onNotify,
}: SettingsPageProps) {
  const canReadAudit = hasPermission(access, "platform.audit.read");
  const isAdmin = isPlatformAdmin(access);

  const [auditQuery, setAuditQuery] = useState("");
  const [auditGroup, setAuditGroup] = useState(ALL_AUDIT_GROUPS);
  const [auditDateRange, setAuditDateRange] = useState<
    [string, string] | null
  >(null);
  const [lastJobsResult, setLastJobsResult] =
    useState<SystemJobsResult | null>(null);
  const [lastJobsAt, setLastJobsAt] = useState("");

  const healthQuery = usePlatformHealthQuery(isPlatform);
  const auditLogsQuery = usePlatformAuditLogsQuery(
    liveUser?.id,
    isPlatform && canReadAudit,
  );
  const piiStatusQuery = usePlatformPiiStatusQuery(
    liveUser?.id,
    isPlatform && isAdmin,
  );

  const runJobsMutation = useRunSystemJobsMutation(liveUser?.id, {
    onSuccess: (res) => {
      setLastJobsResult(res);
      setLastJobsAt(formatShanghaiTimeOnly());
      onNotify?.(formatSystemJobsNotice(res), "success");
    },
    onError: (cause) => {
      onNotify?.(
        cause instanceof Error ? cause.message : "执行系统巡检失败",
        "warning",
      );
    },
  });

  const reencryptPiiMutation = useReencryptPiiMutation(liveUser?.id, {
    onSuccess: (res) => {
      const notice = formatPiiReencryptNotice(res);
      onNotify?.(notice.text, notice.tone);
    },
    onError: (cause) => {
      onNotify?.(
        cause instanceof Error ? cause.message : "执行敏感数据在线重加密失败",
        "warning",
      );
    },
  });

  const auditLogs = useMemo(
    () => flattenInfinitePages(auditLogsQuery.data?.pages),
    [auditLogsQuery.data?.pages],
  );

  const visibleAuditLogs = useMemo(() => {
    const base = filterAuditLogs(auditLogs, auditGroup, auditQuery);
    if (!auditDateRange) return base;
    const [startDay, endDay] = auditDateRange;
    return base.filter((entry) => {
      const day = entry.occurredAt.split(" ")[0] ?? "";
      if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return true;
      return day >= startDay && day <= endDay;
    });
  }, [auditLogs, auditGroup, auditQuery, auditDateRange]);

  const healthError = useMemo(
    () =>
      healthQuery.error
        ? classifyQueryError(
            healthQuery.error,
            "服务运行状态读取失败，请检查网络后重试",
          )
        : null,
    [healthQuery.error],
  );

  const auditError = useMemo(
    () =>
      auditLogsQuery.error && !isForbiddenQueryError(auditLogsQuery.error)
        ? classifyQueryError(
            auditLogsQuery.error,
            "读取平台审计日志失败，请稍后刷新重试",
          )
        : null,
    [auditLogsQuery.error],
  );

  const piiError = useMemo(
    () =>
      piiStatusQuery.error
        ? classifyQueryError(
            piiStatusQuery.error,
            "读取敏感数据加密状态失败，请稍后刷新重试",
          )
        : null,
    [piiStatusQuery.error],
  );

  const { displayShopName, activeRoles, activePermissions } = useMemo(
    () =>
      resolveAccountSummary({
        isPlatform,
        liveUser,
        merchantId,
        merchantName,
        shopInfo,
      }),
    [isPlatform, liveUser, merchantId, merchantName, shopInfo],
  );

  const resolvedLiveMode = liveMode ?? healthQuery.data?.liveMode;

  const handleRefreshAll = () => {
    void healthQuery.refetch();
    if (canReadAudit) void auditLogsQuery.refetch();
    if (isAdmin) void piiStatusQuery.refetch();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            {isPlatform ? "系统设置" : "账号与店铺摘要"}
          </h1>
        </div>

        {isPlatform && (
          <Space size={8} wrap>
            <Button
              icon={<ReloadOutlined />}
              loading={
                healthQuery.isFetching ||
                auditLogsQuery.isFetching ||
                (isAdmin && piiStatusQuery.isFetching)
              }
              onClick={handleRefreshAll}
            >
              刷新运行状态
            </Button>
            <Button
              type="primary"
              icon={<SafetyCertificateOutlined />}
              disabled={!isAdmin}
              loading={runJobsMutation.isPending}
              title={
                isAdmin
                  ? "立即执行超时未付关单、领域消息投递与支付发货同步巡检"
                  : "仅系统管理员可执行后台巡检调度"
              }
              onClick={() => runJobsMutation.submit(undefined)}
            >
              {runJobsMutation.isPending
                ? "正在执行巡检…"
                : "立即执行系统巡检"}
            </Button>
          </Space>
        )}
      </div>

      {isPlatform && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <SystemHealthPanel
            health={healthQuery.data ?? null}
            healthLoading={healthQuery.isFetching}
            healthError={healthError}
            onRetry={() => void healthQuery.refetch()}
          />
          <ScheduledJobsPanel
            isAdmin={isAdmin}
            lastJobsAt={lastJobsAt}
            lastJobsResult={lastJobsResult}
          />
        </div>
      )}

      {isPlatform && isAdmin && (
        <PiiEncryptionPanel
          piiStatus={piiStatusQuery.data ?? null}
          piiLoading={piiStatusQuery.isFetching}
          piiRotating={reencryptPiiMutation.isPending}
          piiError={piiError}
          onRetry={() => void piiStatusQuery.refetch()}
          onReencrypt={() => reencryptPiiMutation.submit(undefined)}
        />
      )}

      {isPlatform && (
        <AuditLogsPanel
          canReadAudit={canReadAudit}
          auditLogsCount={auditLogs.length}
          visibleAuditLogs={visibleAuditLogs}
          auditLoading={auditLogsQuery.isPending}
          auditLoadingMore={auditLogsQuery.isFetchingNextPage}
          auditError={auditError}
          hasMoreAudit={Boolean(auditLogsQuery.hasNextPage)}
          auditQuery={auditQuery}
          auditGroup={auditGroup}
          onQueryChange={setAuditQuery}
          onGroupChange={setAuditGroup}
          onDateRangeChange={setAuditDateRange}
          onRetry={() => void auditLogsQuery.refetch()}
          onLoadMore={() => void auditLogsQuery.fetchNextPage()}
        />
      )}

      <AccountInfoPanel
        isPlatform={isPlatform}
        liveUser={liveUser}
        liveMode={resolvedLiveMode}
        shopInfo={shopInfo}
        displayShopName={displayShopName}
        activeRoles={activeRoles}
        activePermissions={activePermissions}
      />
    </div>
  );
}
