import type { ReactNode } from "react";
import type { QueryErrorInfo } from "../../utils/useRequestEpoch";
import { Icon } from "../primitives";

/** 页面顶部标题栏与操作区 */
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
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      <div className="page-title-actions">
        {action}
        {children}
      </div>
    </div>
  );
}

/** 列表或区块空态占位组件（供尚未迁移的商家工作台空态复用） */
export function EmptyState({
  title = "暂无数据",
  desc = "换个筛选条件再试试",
}: {
  title?: string;
  desc?: string;
}) {
  return (
    <div className="empty-state">
      <div className="empty-illustration">
        <Icon name="box" size={28} strokeWidth={1.5} />
      </div>
      <b>{title}</b>
      <span>{desc}</span>
    </div>
  );
}

/** 数据加载异常横幅（区分未登录、无权限与网络重试三类语义） */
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

  return (
    <div
      className={`query-error-banner is-${kind} ${compact ? "is-compact" : ""}`.trim()}
      role="alert"
    >
      <span className="query-error-banner-icon">
        <Icon name={iconName} size={compact ? 15 : 17} />
      </span>
      <div className="query-error-banner-body">
        <span>{bannerMessage}</span>
      </div>
      {kind === "network" && onRetry && (
        <button
          type="button"
          className="btn btn-secondary btn-xs query-error-retry-btn"
          onClick={onRetry}
        >
          <Icon name="refresh" size={13} />
          <span>重新加载</span>
        </button>
      )}
    </div>
  );
}
