import type { ReactNode } from "react";
import type { QueryErrorInfo } from "../../utils/useRequestEpoch";
import { Icon } from "../primitives";

/** 页面顶部标题栏与操作区（Tailwind 样式自完备，零旧 CSS 依赖） */
export function PageTitle({
  title,
  desc,
  action,
  children,
}: {
  eyebrow?: string;
  title: string;
  desc?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="page-title flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="m-0 text-xl font-semibold text-ink-primary">{title}</h1>
        {desc && <p className="mt-0.5 mb-0 text-dense text-ink-muted">{desc}</p>}
      </div>
      <div className="page-title-actions flex flex-wrap items-center gap-2">
        {action}
        {children}
      </div>
    </div>
  );
}

/** 列表或区块空态占位组件 */
export function EmptyState({
  title = "暂无数据",
  desc = "换个筛选条件再试试",
}: {
  title?: string;
  desc?: string;
}) {
  return (
    <div className="empty-state flex flex-col items-center justify-center gap-1.5 py-10 text-center">
      <div className="empty-illustration text-ink-placeholder">
        <Icon name="box" size={28} strokeWidth={1.5} />
      </div>
      <b className="text-console font-semibold text-ink-secondary">{title}</b>
      <span className="text-dense text-ink-muted">{desc}</span>
    </div>
  );
}

/** 数据加载异常横幅（零 Antd 依赖，供买家商城与后台通用） */
export function QueryErrorBanner({
  error,
  onRetry,
  compact = false,
  title,
}: {
  error: QueryErrorInfo | string | null | undefined;
  onRetry?: () => void;
  compact?: boolean;
  title?: string;
}) {
  if (!error) return null;
  if (typeof error === "string" && !error.trim()) return null;

  const kind = typeof error === "string" ? "network" : error.kind;
  const rawMessage =
    typeof error === "string"
      ? error.trim()
      : error.message.trim() || "网络连接异常，请稍后重试";

  const iconName =
    kind === "unauthorized"
      ? "user"
      : kind === "forbidden"
        ? "shield"
        : "alert";

  const bannerMessage =
    kind === "unauthorized"
      ? "登录会话已失效，请重新登录后继续操作"
      : kind === "forbidden"
        ? "当前账号暂无该模块访问权限，或所属主体已停用"
        : `${title ?? "数据加载失败"}：${rawMessage}`;

  const toneCls =
    kind === "unauthorized" || kind === "forbidden"
      ? "border-status-warning bg-status-warning-soft text-status-warning-ink"
      : "border-status-danger bg-status-danger-soft text-status-danger";

  return (
    <div
      className={`query-error-banner is-${kind} flex flex-wrap items-center justify-between gap-3 rounded-lg border ${
        compact ? "is-compact px-3 py-2 text-caption" : "px-3.5 py-2.5 text-dense"
      } ${toneCls}`.trim()}
      role="alert"
    >
      <div className="flex items-center gap-2">
        <span className="query-error-banner-icon inline-flex shrink-0">
          <Icon name={iconName} size={compact ? 15 : 17} />
        </span>
        <div className="query-error-banner-body">
          <span>{bannerMessage}</span>
        </div>
      </div>
      {kind === "network" && onRetry && (
        <button
          type="button"
          className="btn btn-secondary btn-xs query-error-retry-btn inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 text-caption font-medium text-ink-primary hover:bg-canvas-subtle"
          onClick={onRetry}
        >
          <Icon name="refresh" size={13} />
          <span>重新加载</span>
        </button>
      )}
    </div>
  );
}
