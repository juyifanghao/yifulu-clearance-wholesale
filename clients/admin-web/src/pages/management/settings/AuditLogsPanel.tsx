import { SearchOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  Select,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { CopyId } from "../../../components/primitives";
import {
  AUDIT_GROUPS,
  classifyAuditGroup,
  humanizeAuditCommand,
  humanizeAuditTarget,
} from "../../../constants/domainLabels";
import type { AuditLogItem } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { ALL_AUDIT_GROUPS } from "./settingsModel";

/** 平台操作日志筛选与分页表格面板（ConsoleTableCard + Ant Design v6） */
export function AuditLogsPanel({
  canReadAudit,
  auditLogsCount,
  visibleAuditLogs,
  auditLoading,
  auditLoadingMore,
  auditError,
  hasMoreAudit,
  auditQuery,
  auditGroup,
  onQueryChange,
  onGroupChange,
  onDateRangeChange,
  onRetry,
  onLoadMore,
}: {
  canReadAudit: boolean;
  auditLogsCount: number;
  visibleAuditLogs: readonly AuditLogItem[];
  auditLoading: boolean;
  auditLoadingMore: boolean;
  auditError: QueryErrorInfo | null;
  hasMoreAudit: boolean;
  auditQuery: string;
  auditGroup: string;
  onQueryChange: (value: string) => void;
  onGroupChange: (value: string) => void;
  onDateRangeChange?: (range: [string, string] | null) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  if (!canReadAudit) {
    return (
      <Card title="平台操作日志" className="border-line shadow-card">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无操作日志查看权限，请联系管理员开通查看权限"
        />
      </Card>
    );
  }

  const columns: TableProps<AuditLogItem>["columns"] = [
    {
      title: "操作事项",
      key: "command",
      render: (_, entry) => (
        <div>
          <div className="text-console font-semibold text-ink-primary">
            {humanizeAuditCommand(entry.command)}
          </div>
          <div className="mt-0.5 text-caption text-ink-muted">
            流水 <CopyId id={entry.id} />
          </div>
        </div>
      ),
    },
    {
      title: "业务领域",
      key: "group",
      render: (_, entry) => (
        <Tag color="blue" className="m-0">
          {classifyAuditGroup(entry.command)}
        </Tag>
      ),
    },
    {
      title: "作用对象",
      key: "target",
      render: (_, entry) => (
        <div>
          <div className="text-console font-medium text-ink-primary">
            {humanizeAuditTarget(entry.targetType)}
          </div>
          {entry.targetId && (
            <div className="text-caption text-ink-muted">
              <CopyId id={entry.targetId} />
            </div>
          )}
        </div>
      ),
    },
    {
      title: "所属商家范围",
      key: "merchant",
      render: (_, entry) =>
        entry.merchantId ? (
          <CopyId id={entry.merchantId} />
        ) : (
          <span className="text-dense text-ink-muted">平台全局</span>
        ),
    },
    {
      title: "执行账号",
      key: "owner",
      render: (_, entry) => <CopyId id={entry.ownerId} />,
    },
    {
      title: "记录时间",
      dataIndex: "occurredAt",
      key: "occurredAt",
      render: (occurredAt: string) => (
        <span className="text-dense text-ink-muted">{occurredAt}</span>
      ),
    },
  ];

  return (
    <ConsoleTableCard<AuditLogItem>
      toolbar={
        <>
          <div className="mr-2 flex items-center gap-2">
            <strong className="text-console font-semibold text-ink-primary">
              平台操作日志
            </strong>
            <span className="text-caption text-ink-muted">
              {auditError && auditLogsCount === 0
                ? "读取异常"
                : `已加载 ${visibleAuditLogs.length} 条`}
            </span>
          </div>
          <Input
            allowClear
            prefix={<SearchOutlined className="text-ink-placeholder" />}
            value={auditQuery}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索事项、目标单号或执行人"
            className="w-60 sm:w-72"
          />
          <Select
            value={auditGroup}
            onChange={onGroupChange}
            aria-label="按操作领域筛选"
            className="w-40"
            options={[
              { label: "全部领域", value: ALL_AUDIT_GROUPS },
              ...AUDIT_GROUPS.map((group) => ({ label: group, value: group })),
            ]}
          />
          {onDateRangeChange && (
            <DatePicker.RangePicker
              allowClear
              placeholder={["审计开始日期", "审计结束日期"]}
              onChange={(_, dateStrings) => {
                const [start, end] = dateStrings;
                onDateRangeChange(start && end ? [start, end] : null);
              }}
            />
          )}
        </>
      }
      banner={
        auditError ? (
          <Alert
            type={auditLogsCount === 0 ? "error" : "warning"}
            showIcon
            title={
              auditLogsCount === 0
                ? "审计日志读取失败"
                : "刷新审计日志失败（当前展示已缓存记录）"
            }
            description={auditError.message}
            action={
              <Button size="small" onClick={onRetry}>
                重试
              </Button>
            }
          />
        ) : undefined
      }
      columns={columns}
      dataSource={visibleAuditLogs}
      rowKey="id"
      loading={auditLoading}
      hasMore={hasMoreAudit}
      loadingMore={auditLoadingMore}
      onLoadMore={onLoadMore}
      loadMoreText="加载更多"
      emptyTitle="暂无匹配的审计记录"
    />
  );
}
