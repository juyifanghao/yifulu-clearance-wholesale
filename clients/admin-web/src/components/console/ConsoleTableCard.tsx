import { useMemo, type ReactNode } from "react";
import { Alert, Button, Empty, Table, type TableProps } from "antd";

export interface ConsoleTableErrorState {
  title?: string;
  message: string;
  retryText?: string;
  onRetry?: () => void;
}

export interface ConsoleTableCardProps<RecordType extends object> {
  header?: ReactNode;
  toolbar?: ReactNode;
  toolbarExtra?: ReactNode;
  banner?: ReactNode;
  error?: ConsoleTableErrorState | null;
  selectionBar?: ReactNode;
  columns: TableProps<RecordType>["columns"];
  dataSource: readonly RecordType[];
  rowKey: TableProps<RecordType>["rowKey"];
  rowSelection?: TableProps<RecordType>["rowSelection"];
  onRow?: TableProps<RecordType>["onRow"];
  loading?: boolean;
  size?: TableProps<RecordType>["size"];
  pagination?: TableProps<RecordType>["pagination"];
  scroll?: TableProps<RecordType>["scroll"];
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  loadedSummary?: ReactNode;
  loadMoreText?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
}

/**
 * 统一后台筛选栏 + Ant Design v6 Table 薄封装原语：
 * - 默认开启 `scroll={{ x: "max-content" }}`，根治 1366×768 高密度列挤压折行；
 * - 内置一等公民 `error` 状态（区分冷错态与有缓存热刷错态，杜绝 500 故障伪装为正常 0 条空态）；
 * - 支持透传 `onRow`、批量选择操作栏、游标分页“加载更多”底栏、受控分页与统一空态。
 */
export function ConsoleTableCard<RecordType extends object>({
  header,
  toolbar,
  toolbarExtra,
  banner,
  error,
  selectionBar,
  columns,
  dataSource,
  rowKey,
  rowSelection,
  onRow,
  loading = false,
  size = "middle",
  pagination = false,
  scroll = { x: "max-content" },
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  loadedSummary,
  loadMoreText = "加载更多记录",
  emptyTitle = "暂无匹配记录",
  emptyDescription,
  className,
}: ConsoleTableCardProps<RecordType>) {
  const isColdError = Boolean(error && dataSource.length === 0);
  const errorAlert = error ? (
    <Alert
      type="error"
      showIcon
      title={error.title ?? "数据加载失败"}
      description={error.message !== (error.title ?? "数据加载失败") ? error.message : undefined}
      action={
        error.onRetry ? (
          <Button size="small" danger onClick={error.onRetry}>
            {error.retryText ?? "重试"}
          </Button>
        ) : undefined
      }
    />
  ) : null;

  const tableDataSource = useMemo(() => [...dataSource], [dataSource]);

  return (
    <section
      className={[
        "overflow-hidden rounded-xl border border-line bg-surface shadow-card",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {header && <div className="border-b border-line px-4 pt-2">{header}</div>}

      {(toolbar || toolbarExtra) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas-subtle px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">{toolbar}</div>
          {toolbarExtra && (
            <div className="flex flex-wrap items-center gap-2">
              {toolbarExtra}
            </div>
          )}
        </div>
      )}

      {selectionBar && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-merchant-border bg-brand-merchant-soft px-4 py-2 text-dense">
          {selectionBar}
        </div>
      )}

      {(banner || errorAlert) && (
        <div className="space-y-2.5 px-4 pt-3">
          {errorAlert}
          {banner}
        </div>
      )}

      <Table<RecordType>
        columns={columns}
        dataSource={tableDataSource}
        rowKey={rowKey}
        rowSelection={rowSelection}
        onRow={onRow}
        loading={loading}
        size={size}
        pagination={pagination}
        scroll={scroll}
        locale={{
          emptyText: isColdError ? (
            <div className="py-6 text-center text-console text-ink-muted">
              数据读取异常，请点击上方「{error?.retryText ?? "重试"}」重新加载
            </div>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="space-y-1 py-2">
                  <div className="text-console font-medium text-ink-secondary">
                    {emptyTitle}
                  </div>
                  {emptyDescription && (
                    <div className="text-dense text-ink-muted">
                      {emptyDescription}
                    </div>
                  )}
                </div>
              }
            />
          ),
        }}
      />

      {hasMore && onLoadMore && (
        <div className="flex items-center justify-between gap-3 border-t border-line bg-canvas-subtle px-4 py-2.5 text-dense text-ink-muted">
          <span>{loadedSummary ?? `已加载 ${dataSource.length} 条记录`}</span>
          <Button
            size="small"
            loading={loadingMore}
            disabled={loading}
            onClick={onLoadMore}
          >
            {loadingMore ? "加载中…" : loadMoreText}
          </Button>
        </div>
      )}
    </section>
  );
}
