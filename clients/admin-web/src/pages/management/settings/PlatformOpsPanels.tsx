import { CalendarOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Skeleton, Space, Statistic, Tag } from "antd";
import type { PiiEncryptionStatusInfo, SystemJobsResult } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";

/** 定时巡检任务执行状态面板（Ant Design v6 Card + Statistic） */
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
    <Card
      title="定时任务"
      className="border-line shadow-card"
      extra={
        lastJobsAt ? (
          <span className="text-dense text-ink-muted">
            上次执行 {lastJobsAt}
          </span>
        ) : undefined
      }
    >
      <p className="mb-3 text-console text-ink-secondary">
        手动触发超时未付关单、消息补发及支付/发货状态同步。
      </p>
      {lastJobsResult ? (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
            <Statistic
              title="超时未付自动关单"
              value={lastJobsResult.expiredOrders}
              suffix="笔"
            />
          </div>
          <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
            <Statistic
              title="站内事件通知投递"
              value={lastJobsResult.deliveredEvents}
              suffix="条"
            />
          </div>
          <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
            <Statistic
              title="微信支付状态核查"
              value={lastJobsResult.wechatSweep?.checked ?? 0}
              suffix="笔"
            />
          </div>
          <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
            <Statistic
              title="发货信息上报同步"
              value={lastJobsResult.wechatShippingSweep?.synced ?? 0}
              suffix="笔"
            />
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 rounded-lg border border-dashed border-line bg-canvas-subtle px-4 py-6 text-console text-ink-muted">
          <CalendarOutlined />
          <span>
            {isAdmin
              ? "本次会话尚未手动执行"
              : "后台任务由系统按周期自动调度。"}
          </span>
        </div>
      )}
    </Card>
  );
}

/** 敏感数据信封加密与在线密钥轮换面板（仅平台系统管理员可见）。 */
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
    <Card
      title="敏感数据信封加密与密钥轮换 (AES-256-GCM)"
      className="border-line shadow-card"
      extra={
        <Space size={8}>
          {piiStatus && (
            <Tag
              color={piiStatus.fullyEncrypted ? "success" : "warning"}
              className="m-0"
            >
              {piiStatus.fullyEncrypted
                ? "全量已加密 · 可封口"
                : "存在待轮换记录"}
            </Tag>
          )}
          <Button
            size="small"
            icon={<SafetyCertificateOutlined />}
            disabled={piiLoading}
            loading={piiRotating}
            onClick={onReencrypt}
          >
            {piiRotating ? "正在重加密…" : "执行在线重加密轮换"}
          </Button>
        </Space>
      }
    >
      {piiError && !piiStatus ? (
        <Alert
          type="error"
          showIcon
          title="敏感数据加密状态读取失败"
          description={piiError.message}
          action={
            <Button size="small" onClick={onRetry}>
              重试
            </Button>
          }
        />
      ) : !piiStatus ? (
        <Skeleton active paragraph={{ rows: 2 }} />
      ) : (
        <div className="space-y-3">
          <p className="m-0 text-console text-ink-secondary">
            生产切流将 PII_ALLOW_PLAINTEXT_READ 设为 false
            前，请确认未加密存量行数为 0；变更 PII_ACTIVE_KEY_ID
            后可分批点击右上角按钮在线无锁轮换旧密文。
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
              <div className="text-caption text-ink-muted">
                当前主加密密钥 ID
              </div>
              <strong className="mt-1 block text-console text-ink-primary">
                {piiStatus.activeKeyId}
              </strong>
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
              <div className="text-caption text-ink-muted">
                受保护聚合类型数
              </div>
              <strong className="mt-1 block text-console text-ink-primary">
                {piiStatus.sensitiveTypeCount} 类
              </strong>
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
              <div className="text-caption text-ink-muted">
                未加密存量明文行
              </div>
              <strong className="mt-1 block text-console text-ink-primary">
                {piiStatus.unencryptedCount} 条
              </strong>
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
              <div className="text-caption text-ink-muted">
                待轮换旧密钥密文行
              </div>
              <strong className="mt-1 block text-console text-ink-primary">
                {piiStatus.staleKeyCount} 条
              </strong>
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle p-2.5">
              <div className="text-caption text-ink-muted">
                明文兼容读取门禁
              </div>
              <strong className="mt-1 block text-console text-ink-primary">
                {piiStatus.allowPlaintextRead
                  ? "允许明文过渡读取"
                  : "严格拒绝明文（已封口）"}
              </strong>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
