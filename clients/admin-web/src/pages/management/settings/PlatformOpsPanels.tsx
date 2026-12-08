import type { PiiEncryptionStatusInfo, SystemJobsResult } from "../../../types";
import {
  Icon,
  Panel,
  QueryErrorBanner,
  StatusBadge,
} from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";

/**
 * 定时巡检任务执行状态面板（无状态展示组件）。
 */
export function ScheduledJobsPanel({
  isAdmin,
  lastJobsAt,
  lastJobsResult,
}: {
  isAdmin: boolean;
  lastJobsAt: string;
  lastJobsResult: SystemJobsResult | null;
}) {
  return (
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
  );
}

/**
 * 敏感数据信封加密与在线密钥轮换面板（仅平台系统管理员可见）。
 */
export function PiiEncryptionPanel({
  piiStatus,
  piiLoading,
  piiRotating,
  piiError,
  onRetry,
  onReencrypt,
}: {
  piiStatus: PiiEncryptionStatusInfo | null;
  piiLoading: boolean;
  piiRotating: boolean;
  piiError: QueryErrorInfo | null;
  onRetry: () => void;
  onReencrypt: () => void;
}) {
  return (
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
              onClick={onReencrypt}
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
            onRetry={onRetry}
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
  );
}
