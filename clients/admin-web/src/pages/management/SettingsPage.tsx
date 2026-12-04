import { type AccessContext, ANONYMOUS_ACCESS, getAccessEpochKey, hasPermission, isPlatformAdmin } from "../../domain/accessControl";
import { formatShanghaiTimeOnly } from "../../domain/dateTime";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../services/api";
import type {
  AuditLogItem,
  HealthStatus,
  LiveUser,
  PiiEncryptionStatusInfo,
  ShopInfo,
  SystemJobsResult,
  ToastMessage,
} from "../../types";
import {
  CopyId,
  EmptyState,
  Icon,
  PERMISSION_LABELS,
  PageTitle,
  Panel,
  QueryErrorBanner,
  StatusBadge,
} from "../../components/ui";
import {
  AUDIT_GROUPS,
  ROLE_CODE_LABEL,
  classifyAuditGroup,
  humanizeAuditCommand,
  humanizeAuditTarget,
} from "../../constants/domainLabels";
import { classifyQueryError, useRequestEpoch, type QueryErrorInfo } from "../../utils/useRequestEpoch";

const DEMO_AUDIT_LOGS: AuditLogItem[] = [
  {
    id: "aud_demo_01",
    version: 0,
    ownerId: "usr_platform_admin",
    merchantId: "mer_self_01",
    command: "ReviewMerchant",
    targetType: "Merchant",
    targetId: "mer_self_01",
    requestKey: "req_demo_01",
    occurredAt: "2026-11-24 10:15:08",
  },
  {
    id: "aud_demo_02",
    version: 0,
    ownerId: "usr_platform_reviewer",
    merchantId: "mer_factory_01",
    command: "ReviewListing",
    targetType: "Listing",
    targetId: "lst_demo_201",
    requestKey: "req_demo_02",
    occurredAt: "2026-11-24 09:42:31",
  },
  {
    id: "aud_demo_03",
    version: 0,
    ownerId: "usr_platform_finance",
    merchantId: "mer_self_01",
    command: "VerifyBankReceipt",
    targetType: "PaymentVoucher",
    targetId: "voc_demo_088",
    requestKey: "req_demo_03",
    occurredAt: "2026-11-24 09:18:12",
  },
];

export function SettingsPage({
  isPlatform = false,
  liveUser,
  merchantId,
  access = ANONYMOUS_ACCESS,
  merchantName,
  shopInfo,
  onNotify,
}: {
  isPlatform?: boolean;
  liveUser?: LiveUser | null;
  merchantId?: string;
  access?: AccessContext;
  merchantName?: string;
  shopInfo?: ShopInfo | null;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<QueryErrorInfo | null>(null);

  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(() =>
    api.isLive() ? [] : DEMO_AUDIT_LOGS,
  );
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditError, setAuditError] = useState<QueryErrorInfo | null>(null);
  const [auditNextCursor, setAuditNextCursor] = useState<string | null>(null);
  const [auditQuery, setAuditQuery] = useState("");
  const [auditGroup, setAuditGroup] = useState("全部操作");

  const [jobsRunning, setJobsRunning] = useState(false);
  const [lastJobsResult, setLastJobsResult] = useState<SystemJobsResult | null>(null);
  const [lastJobsAt, setLastJobsAt] = useState("");
  const [piiStatus, setPiiStatus] = useState<PiiEncryptionStatusInfo | null>(null);
  const [piiLoading, setPiiLoading] = useState(false);
  const [piiRotating, setPiiRotating] = useState(false);
  const [piiError, setPiiError] = useState<QueryErrorInfo | null>(null);

  const canReadAudit = hasPermission(access, "platform.audit.read");
  const isAdmin = isPlatformAdmin(access);
  const auditScopeKey = `${isPlatform ? "platform" : "merchant"}:${getAccessEpochKey(access)}`;
  const { nextEpoch: nextAuditEpoch, isCurrent: isAuditCurrent, resetLoadMore: resetAuditLoadMore, runLoadMore: runAuditLoadMore } = useRequestEpoch(auditScopeKey);

  useEffect(() => {
    if (api.isLive()) { setAuditLogs([]); setAuditNextCursor(null); setAuditError(null); }
  }, [auditScopeKey]);

  const loadHealthStatus = useCallback(async () => {
    if (!isPlatform) return;
    if (!api.isLive()) {
      setHealth({
        status: "UP",
        liveMode: false,
        testPayments: true,
        bankTransfer: true,
        wechatPayments: false,
        wechatPaySimulator: true,
        wechatPayMode: "SIMULATOR",
        wechatShippingUpload: false,
        logisticsTrackingConfigured: false,
      });
      setHealthError(null);
      return;
    }
    setHealthLoading(true);
    setHealthError(null);
    try {
      const h = await api.health();
      setHealth(h);
    } catch (cause) {
      setHealthError(classifyQueryError(cause, "服务运行状态读取失败，请检查网络后重试"));
    } finally {
      setHealthLoading(false);
    }
  }, [isPlatform]);

  const loadAudit = useCallback(async () => {
    if (!isPlatform || !canReadAudit || !api.isLive()) return;
    const { epoch } = nextAuditEpoch();
    setAuditLoading(true);
    setAuditError(null);
    try {
      const page = await api.loadAuditLogsPage();
      if (!isAuditCurrent(epoch)) return;
      resetAuditLoadMore();
      setAuditLogs(page.items);
      setAuditNextCursor(page.nextCursor ?? null);
    } catch (cause) {
      if (!isAuditCurrent(epoch)) return;
      setAuditError(classifyQueryError(cause, "读取平台审计日志失败，请稍后刷新重试"));
    } finally {
      if (isAuditCurrent(epoch)) setAuditLoading(false);
    }
  }, [isPlatform, canReadAudit, nextAuditEpoch, isAuditCurrent, resetAuditLoadMore]);

  const loadMoreAudit = () => {
    if (!auditNextCursor || auditLoading || !isPlatform || !canReadAudit) return;
    const cursor = auditNextCursor;
    return runAuditLoadMore(setAuditLoadingMore, async ({ isCurrent: isLoadMoreCurrent }) => {
      const page = await api.loadAuditLogsPage(cursor);
      if (!isLoadMoreCurrent()) return;
      setAuditLogs((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setAuditNextCursor(page.nextCursor ?? null);
    }, (cause) => onNotify?.(cause instanceof Error ? cause.message : "加载更多审计记录失败", "warning"));
  };

  const loadPiiStatus = useCallback(async () => {
    if (!isPlatform || !isAdmin) return;
    if (!api.isLive()) {
      setPiiStatus({
        sensitiveTypeCount: 10,
        unencryptedCount: 0,
        staleKeyCount: 0,
        activeKeyId: "dev-derived",
        allowPlaintextRead: true,
        fullyEncrypted: true,
      });
      setPiiError(null);
      return;
    }
    setPiiLoading(true);
    setPiiError(null);
    try {
      const res = await api.loadPiiEncryptionStatus();
      setPiiStatus(res);
    } catch (cause) {
      setPiiError(
        classifyQueryError(cause, "读取敏感聚合加密状态失败，请稍后重试"),
      );
    } finally {
      setPiiLoading(false);
    }
  }, [isAdmin, isPlatform]);

  const handleReencryptPii = async () => {
    if (!isAdmin || piiRotating) return;
    setPiiRotating(true);
    try {
      if (api.isLive()) {
        const res = await api.reencryptPii(200);
        await loadPiiStatus();
        if (canReadAudit) {
          void loadAudit();
        }
        onNotify?.(
          `已按密钥 ${res.activeKeyId} 重加密 ${res.reencrypted} 条记录（剩余未加密 ${res.remainingUnencrypted} 条 · 旧密钥 ${res.remainingStaleKey} 条）`,
          res.remainingUnencrypted === 0 && res.remainingStaleKey === 0
            ? "success"
            : "info",
        );
      } else {
        onNotify?.("演示环境：敏感聚合已完成模拟重加密校验", "success");
      }
    } catch (cause) {
      onNotify?.(
        cause instanceof Error ? cause.message : "执行敏感数据重加密失败",
        "warning",
      );
    } finally {
      setPiiRotating(false);
    }
  };

  useEffect(() => {
    void loadHealthStatus();
    void loadAudit();
    void loadPiiStatus();
  }, [loadHealthStatus, loadAudit, loadPiiStatus]);

  const handleRunSystemJobs = async () => {
    if (!isAdmin) return;
    setJobsRunning(true);
    try {
      const res: SystemJobsResult = api.isLive()
        ? await api.runSystemJobs()
        : {
            expiredOrders: 0,
            deliveredEvents: 2,
            wechatSweep: { checked: 1, failures: 0 },
            wechatShippingSweep: { synced: 0, failed: 0, skipped: 0 },
          };
      setLastJobsResult(res);
      setLastJobsAt(formatShanghaiTimeOnly());
      onNotify?.(
        `巡检完成：超时关单 ${res.expiredOrders} 笔 · 消息投递 ${res.deliveredEvents} 条`,
        "success",
      );
      if (canReadAudit && api.isLive()) {
        void loadAudit();
      }
    } catch (cause) {
      onNotify?.(
        cause instanceof Error ? cause.message : "执行系统巡检失败",
        "warning",
      );
    } finally {
      setJobsRunning(false);
    }
  };

  const visibleAuditLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      const group = classifyAuditGroup(entry.command);
      if (auditGroup !== "全部操作" && group !== auditGroup) return false;
      if (!q) return true;
      const humanCmd = humanizeAuditCommand(entry.command);
      const humanTarget = humanizeAuditTarget(entry.targetType);
      return `${humanCmd} ${entry.command} ${humanTarget} ${entry.targetId} ${entry.ownerId} ${entry.merchantId}`
        .toLowerCase()
        .includes(q);
    });
  }, [auditLogs, auditGroup, auditQuery]);

  const activeMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return (
      liveUser.merchants.find((m) => m.id === merchantId) ??
      liveUser.merchants[0]
    );
  }, [liveUser, merchantId]);

  const displayShopName = isPlatform
    ? "易富路双板块交易平台"
    : shopInfo?.shopName || merchantName || activeMerchant?.name || "当前商家";
  const activeRoles = isPlatform
    ? (liveUser?.platformRoles ?? []).map((r) => ROLE_CODE_LABEL[r] ?? r)
    : (activeMerchant?.roles ?? []).map((r) => ROLE_CODE_LABEL[r] ?? r);
  const activePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (activeMerchant?.permissions ?? []);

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
          <Panel
            title="服务与外部通道运行状态"
            action={
              healthError ? (
                <button
                  type="button"
                  className="health-retry-pill"
                  disabled={healthLoading}
                  onClick={() => void loadHealthStatus()}
                >
                  <Icon name="refresh" size={12} />
                  <span>状态未获取 · 重试</span>
                </button>
              ) : health ? (
                <StatusBadge
                  status={health.status === "UP" ? "正常运行" : "状态待核实"}
                />
              ) : (
                <span className="muted-text">读取中…</span>
              )
            }
          >
            {healthError && !health ? (
              <QueryErrorBanner
                compact
                error={healthError}
                title="运行状态未获取"
                onRetry={() => void loadHealthStatus()}
              />
            ) : !health ? (
              <div className="empty-inline">
                正在读取服务运行模式与外部通道配置状态…
              </div>
            ) : (
              <>
                {healthError && (
                  <QueryErrorBanner
                    compact
                    error={healthError}
                    title="最新运行状态刷新失败（以下为上次记录）"
                    onRetry={() => void loadHealthStatus()}
                  />
                )}
                <div className="channel-matrix-grid">
                  <div className="channel-matrix-item">
                    <span>资金运行模式</span>
                    <b>
                      {health.liveMode
                        ? "正式生产结算"
                        : "演示沙箱（非真实资金）"}
                    </b>
                    <StatusBadge
                      status={health.liveMode ? "正式启用" : "待切换生产"}
                      tone={health.liveMode ? "green" : "orange"}
                    />
                  </div>
                  <div className="channel-matrix-item">
                    <span>微信支付通道</span>
                    <b>
                      {health.wechatPayMode === "WECHAT_V3"
                        ? "微信支付直连"
                        : health.wechatPaySimulator
                          ? "模拟微信支付（演示）"
                          : "未开通"}
                    </b>
                    <StatusBadge
                      status={
                        health.wechatPayments
                          ? "直连已启用"
                          : health.wechatPaySimulator
                            ? "模拟启用中"
                            : "已关闭"
                      }
                      tone={
                        health.wechatPayments
                          ? "green"
                          : health.wechatPaySimulator
                            ? "blue"
                            : "gray"
                      }
                    />
                  </div>
                  <div className="channel-matrix-item">
                    <span>银行对公水单核验</span>
                    <b>{health.bankTransfer ? "人工回单核验已启用" : "未启用"}</b>
                    <StatusBadge
                      status={health.bankTransfer ? "正常启用" : "已关闭"}
                      tone={health.bankTransfer ? "green" : "gray"}
                    />
                  </div>
                  <div className="channel-matrix-item">
                    <span>微信发货同步</span>
                    <b>
                      {health.wechatShippingMode === "SIMULATOR"
                        ? "模拟沙箱"
                        : health.wechatShippingUpload
                          ? "自动上报"
                          : "未开通"}
                    </b>
                    <StatusBadge
                      status={
                        health.wechatShippingMode === "SIMULATOR"
                          ? "模拟启用中"
                          : health.wechatShippingUpload
                            ? "已启用"
                            : "未配置"
                      }
                      tone={
                        health.wechatShippingMode === "SIMULATOR"
                          ? "blue"
                          : health.wechatShippingUpload
                            ? "green"
                            : "gray"
                      }
                    />
                  </div>
                  <div className="channel-matrix-item">
                    <span>物流轨迹查询</span>
                    <b>
                      {health.logisticsTrackingProvider === "SIMULATOR"
                        ? "模拟物流轨迹"
                        : health.logisticsTrackingConfigured
                          ? "实时轨迹已连通"
                          : "未配置"}
                    </b>
                    <StatusBadge
                      status={
                        health.logisticsTrackingProvider === "SIMULATOR"
                          ? "模拟启用中"
                          : health.logisticsTrackingConfigured
                            ? "已连通"
                            : "未配置"
                      }
                      tone={
                        health.logisticsTrackingProvider === "SIMULATOR"
                          ? "blue"
                          : health.logisticsTrackingConfigured
                            ? "green"
                            : "gray"
                      }
                    />
                  </div>
                  <div className="channel-matrix-item">
                    <span>电子面单</span>
                    <b>
                      {health.waybillProvider === "SIMULATOR"
                        ? "模拟电子面单"
                        : health.waybillConfigured
                          ? "电子面单已连通"
                          : "未配置"}
                    </b>
                    <StatusBadge
                      status={
                        health.waybillProvider === "SIMULATOR"
                          ? "模拟启用中"
                          : health.waybillConfigured
                            ? "已连通"
                            : "未配置"
                      }
                      tone={
                        health.waybillProvider === "SIMULATOR"
                          ? "blue"
                          : health.waybillConfigured
                            ? "green"
                            : "gray"
                      }
                    />
                  </div>
                </div>
              </>
            )}
          </Panel>

          <Panel
            title="定时任务"
            action={
              lastJobsAt ? (
                <span className="muted-text">上次执行 {lastJobsAt}</span>
              ) : undefined
            }
          >
            <p className="muted-paragraph">
              手动触发超时未付关单、消息补发及支付/发货状态同步。
            </p>
            {lastJobsResult ? (
              <div className="jobs-result-grid">
                <div>
                  <span>超时未付自动关单</span>
                  <b>{lastJobsResult.expiredOrders} 笔</b>
                </div>
                <div>
                  <span>站内事件通知投递</span>
                  <b>{lastJobsResult.deliveredEvents} 条</b>
                </div>
                <div>
                  <span>微信支付状态核查</span>
                  <b>{lastJobsResult.wechatSweep?.checked ?? 0} 笔</b>
                </div>
                <div>
                  <span>发货信息上报同步</span>
                  <b>{lastJobsResult.wechatShippingSweep?.synced ?? 0} 笔</b>
                </div>
              </div>
            ) : (
              <div className="jobs-idle-box">
                <Icon name="calendar" size={18} />
                <span>
                  {isAdmin
                    ? "本次会话尚未手动执行"
                    : "后台任务由系统按周期自动调度。"}
                </span>
              </div>
              )}
            </Panel>
          </div>
        )}

      {isPlatform && isAdmin && (
        <div className="mb-18">
          <Panel
            title="敏感数据信封加密与密钥轮换 (AES-256-GCM)"
            action={
              <div className="row-actions">
                {piiStatus && (
                  <StatusBadge
                    status={
                      piiStatus.fullyEncrypted
                        ? "全量已加密 · 可封口"
                        : "存在待轮换记录"
                    }
                    tone={piiStatus.fullyEncrypted ? "green" : "orange"}
                  />
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  disabled={piiLoading || piiRotating}
                  onClick={() => void handleReencryptPii()}
                >
                  <Icon name="shield" size={14} />
                  {piiRotating ? "正在重加密…" : "执行在线重加密轮换"}
                </button>
              </div>
            }
          >
            {piiError && !piiStatus ? (
              <QueryErrorBanner
                compact
                error={piiError}
                title="敏感数据加密状态读取失败"
                onRetry={() => void loadPiiStatus()}
              />
            ) : !piiStatus ? (
              <div className="empty-inline">
                正在读取敏感聚合信封加密与密钥轮换状态…
              </div>
            ) : (
              <>
                <p className="muted-paragraph">
                  生产切流将 PII_ALLOW_PLAINTEXT_READ 设为 false 前，请确认未加密存量行数为 0；变更 PII_ACTIVE_KEY_ID 后可分批点击右上角按钮在线无锁轮换旧密文。
                </p>
                <div className="jobs-result-grid">
                  <div>
                    <span>当前主加密密钥 ID</span>
                    <b>{piiStatus.activeKeyId}</b>
                  </div>
                  <div>
                    <span>受保护聚合类型数</span>
                    <b>{piiStatus.sensitiveTypeCount} 类</b>
                  </div>
                  <div>
                    <span>未加密存量明文行</span>
                    <b>{piiStatus.unencryptedCount} 条</b>
                  </div>
                  <div>
                    <span>待轮换旧密钥密文行</span>
                    <b>{piiStatus.staleKeyCount} 条</b>
                  </div>
                  <div>
                    <span>明文兼容读取门禁</span>
                    <b>
                      {piiStatus.allowPlaintextRead
                        ? "允许明文过渡读取"
                        : "严格拒绝明文（已封口）"}
                    </b>
                  </div>
                </div>
              </>
            )}
          </Panel>
        </div>
      )}

      {isPlatform && (
        <div className="table-card mb-18">
          <div className="table-toolbar">
            <div className="audit-toolbar-title">
              <b>平台操作日志</b>
              <span>
                {auditError && auditLogs.length === 0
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
                    onChange={(e) => setAuditQuery(e.target.value)}
                    placeholder="搜索事项、目标单号或执行人"
                  />
                </div>
                <select
                  value={auditGroup}
                  onChange={(e) => setAuditGroup(e.target.value)}
                  aria-label="按操作领域筛选"
                >
                  <option value="全部操作">全部领域</option>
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
          ) : auditError && auditLogs.length === 0 ? (
            <div className="panel-inner-banner">
              <QueryErrorBanner
                error={auditError}
                title="审计日志读取失败"
                onRetry={() => void loadAudit()}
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
                    onRetry={() => void loadAudit()}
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
                    onClick={() => void loadMoreAudit()}
                  >
                    {auditLoadingMore ? "正在加载…" : "加载更多"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="settings-grid">
        <Panel title={isPlatform ? "当前账号" : "当前店铺"}>
          <dl className="detail-kv-grid">
            <div>
              <dt>{isPlatform ? "所属工作台" : "店铺名称"}</dt>
              <dd>{displayShopName}</dd>
            </div>
            <div>
              <dt>登录账号</dt>
              <dd>{liveUser?.login || "当前演示会话"}</dd>
            </div>
            {liveUser?.id && (
              <div>
                <dt>账号编号</dt>
                <dd>
                  <CopyId id={liveUser.id} />
                </dd>
              </div>
            )}
            <div>
              <dt>生效岗位</dt>
              <dd>{activeRoles.length ? activeRoles.join(" · ") : "标准成员"}</dd>
            </div>
            {!isPlatform && shopInfo?.servicePhone && (
              <div>
                <dt>客服电话</dt>
                <dd>{shopInfo.servicePhone}</dd>
              </div>
            )}
            {!isPlatform && shopInfo?.pickupAddress && (
              <div className="full">
                <dt>默认自提地址</dt>
                <dd>{shopInfo.pickupAddress}</dd>
              </div>
            )}
          </dl>
        </Panel>
        <Panel title={`已授权权限（${activePermissions.length} 项）`}>
          {activePermissions.length === 0 ? (
            <div className="empty-inline">
              演示模式默认开放当前工作空间可见操作。
            </div>
          ) : (
            <div className="permission-pill-wrap">
              {activePermissions.map((perm) => (
                <span key={perm} className="tag tag-soft">
                  {PERMISSION_LABELS[perm] ?? perm}
                </span>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
