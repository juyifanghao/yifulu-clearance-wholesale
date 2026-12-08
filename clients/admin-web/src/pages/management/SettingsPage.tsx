import { useEffect, useMemo } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  hasPermission,
  isPlatformAdmin,
} from "../../domain/accessControl";
import { api } from "../../services/api";
import type { LiveUser, ShopInfo, ToastMessage } from "../../types";
import { Icon, PageTitle } from "../../components/ui";
import { AccountInfoPanel } from "./settings/AccountInfoPanel";
import { AuditLogsPanel } from "./settings/AuditLogsPanel";
import {
  PiiEncryptionPanel,
  ScheduledJobsPanel,
} from "./settings/PlatformOpsPanels";
import { SystemHealthPanel } from "./settings/SystemHealthPanel";
import { resolveAccountSummary } from "./settings/settingsModel";
import { useAuditLogs } from "./settings/useAuditLogs";
import { usePlatformHealth } from "./settings/usePlatformHealth";
import { usePlatformOpsTools } from "./settings/usePlatformOpsTools";

/** 稳定的模块级 API 适配器，避免组件重渲染重建回调并保持 api 实例的 this 绑定 */
const SETTINGS_API = {
  isLive: () => api.isLive(),
  health: () => api.health(),
  loadAuditLogsPage: (cursor?: string) => api.loadAuditLogsPage(cursor),
  loadPiiEncryptionStatus: () => api.loadPiiEncryptionStatus(),
  reencryptPii: (batchLimit?: number) => api.reencryptPii(batchLimit),
  runSystemJobs: () => api.runSystemJobs(),
};

export interface SettingsPageProps {
  isPlatform?: boolean;
  liveUser?: LiveUser | null;
  merchantId?: string;
  access?: AccessContext;
  merchantName?: string;
  shopInfo?: ShopInfo | null;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 系统设置 / 账号与店铺摘要入口协调组件。
 * 具体状态机与展示面板已拆解至 ./settings/* 子模块。
 */
export function SettingsPage({
  isPlatform = false,
  liveUser,
  merchantId,
  access = ANONYMOUS_ACCESS,
  merchantName,
  shopInfo,
  onNotify,
}: SettingsPageProps) {
  const canReadAudit = hasPermission(access, "platform.audit.read");
  const isAdmin = isPlatformAdmin(access);

  const { health, healthLoading, healthError, loadHealthStatus } =
    usePlatformHealth({
      isPlatform,
      healthApi: SETTINGS_API,
    });

  const {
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
  } = useAuditLogs({
    isPlatform,
    access,
    canReadAudit,
    auditApi: SETTINGS_API,
    onNotify,
  });

  const {
    jobsRunning,
    lastJobsResult,
    lastJobsAt,
    piiStatus,
    piiLoading,
    piiRotating,
    piiError,
    loadPiiStatus,
    handleReencryptPii,
    handleRunSystemJobs,
  } = usePlatformOpsTools({
    isPlatform,
    isAdmin,
    canReadAudit,
    opsApi: SETTINGS_API,
    onReloadAudit: loadAudit,
    onNotify,
  });

  useEffect(() => {
    void loadHealthStatus();
    void loadPiiStatus();
  }, [loadHealthStatus, loadPiiStatus]);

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

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "系统设置" : "账号与店铺摘要"}
        action={
          isPlatform ? (
            <div className="page-title-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={healthLoading || auditLoading}
                onClick={() => {
                  void loadHealthStatus();
                  void loadAudit();
                  void loadPiiStatus();
                }}
              >
                <Icon name="refresh" size={15} />
                刷新运行状态
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!isAdmin || jobsRunning}
                title={
                  isAdmin
                    ? "立即执行超时未付关单、领域消息投递与支付发货同步巡检"
                    : "仅系统管理员可执行后台巡检调度"
                }
                onClick={() => void handleRunSystemJobs()}
              >
                <Icon name="shield" size={16} />
                {jobsRunning ? "正在执行巡检…" : "立即执行系统巡检"}
              </button>
            </div>
          ) : undefined
        }
      />

      {isPlatform && (
        <div className="settings-grid mb-18">
          <SystemHealthPanel
            health={health}
            healthLoading={healthLoading}
            healthError={healthError}
            onRetry={() => void loadHealthStatus()}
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
          piiStatus={piiStatus}
          piiLoading={piiLoading}
          piiRotating={piiRotating}
          piiError={piiError}
          onRetry={() => void loadPiiStatus()}
          onReencrypt={() => void handleReencryptPii()}
        />
      )}

      {isPlatform && (
        <AuditLogsPanel
          canReadAudit={canReadAudit}
          auditLogsCount={auditLogs.length}
          visibleAuditLogs={visibleAuditLogs}
          auditLoading={auditLoading}
          auditLoadingMore={auditLoadingMore}
          auditError={auditError}
          auditNextCursor={auditNextCursor}
          auditQuery={auditQuery}
          auditGroup={auditGroup}
          onQueryChange={setAuditQuery}
          onGroupChange={setAuditGroup}
          onRetry={() => void loadAudit()}
          onLoadMore={() => void loadMoreAudit()}
        />
      )}

      <AccountInfoPanel
        isPlatform={isPlatform}
        liveUser={liveUser}
        shopInfo={shopInfo}
        displayShopName={displayShopName}
        activeRoles={activeRoles}
        activePermissions={activePermissions}
      />
    </div>
  );
}
