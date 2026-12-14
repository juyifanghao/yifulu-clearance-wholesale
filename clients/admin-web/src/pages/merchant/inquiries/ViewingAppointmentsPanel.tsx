import { SearchOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Col,
  Input,
  Row,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { CopyId } from "../../../components/primitives";
import type { ToastMessage } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/queryError";
import { AppointmentReplyDrawer } from "./AppointmentReplyDrawer";
import {
  APPOINTMENT_TAB_LABELS,
  type AppointmentTab,
  type EnrichedMerchantAppointmentItem,
  formatAppointmentTime,
  formatMerchantAppointmentReply,
  resolveMerchantAppointmentMeta,
} from "./inquiryHelpers";

const APT_TONE_COLOR: Readonly<
  Record<string, "warning" | "success" | "error" | "default">
> = {
  orange: "warning",
  green: "success",
  red: "error",
  gray: "default",
};

export interface ViewingAppointmentsPanelProps {
  liveUserId?: string;
  merchantId?: string;
  aptTab: AppointmentTab;
  query: string;
  appointments: ReadonlyArray<EnrichedMerchantAppointmentItem>;
  filteredAppointments: ReadonlyArray<EnrichedMerchantAppointmentItem>;
  aptCounts: Record<AppointmentTab, number>;
  nowMs?: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: QueryErrorInfo | null;
  selectedAppointment: EnrichedMerchantAppointmentItem | null;
  canReply: boolean;
  isMerchantActive?: boolean;
  lotTitleMap: ReadonlyMap<string, string>;
  onTabChange: (tab: AppointmentTab) => void;
  onQueryChange: (query: string) => void;
  onSelectAppointment: (id: string | null) => void;
  onReload: () => Promise<void> | void;
  onLoadMore: () => Promise<void> | void;
  onReplied: (updated: EnrichedMerchantAppointmentItem) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ViewingAppointmentsPanel({
  liveUserId,
  merchantId,
  aptTab,
  query,
  appointments,
  filteredAppointments,
  aptCounts,
  nowMs = Date.now(),
  hasMore,
  loading,
  loadingMore,
  error,
  selectedAppointment,
  canReply,
  isMerchantActive = true,
  lotTitleMap,
  onTabChange,
  onQueryChange,
  onSelectAppointment,
  onReload,
  onLoadMore,
  onReplied,
  onNotify,
}: ViewingAppointmentsPanelProps) {
  const hideCountsForEmptyError = Boolean(error && appointments.length === 0);

  const columns: TableProps<EnrichedMerchantAppointmentItem>["columns"] = [
    {
      title: "预约单 / 批次",
      key: "id",
      width: 124,
      render: (_, apt) => (
        <div className="space-y-0.5">
          <CopyId id={apt.id} />
          <div className="text-caption text-ink-muted">
            批次 <CopyId id={apt.lotId} />
          </div>
        </div>
      ),
    },
    {
      title: "预约清仓商品与备注",
      key: "lot",
      width: 210,
      render: (_, apt) => (
        <div className="max-w-[200px] space-y-0.5">
          <div className="truncate text-dense font-semibold text-ink-primary">
            {apt.lotTitle}
          </div>
          <div
            className="line-clamp-2 break-all whitespace-normal text-caption text-ink-muted"
            title={apt.message || "申请现场查验清仓实物"}
          >
            {apt.message || "申请现场查验清仓实物"}
          </div>
        </div>
      ),
    },
    {
      title: "预约客户与电话",
      dataIndex: "buyerDisplay",
      key: "buyer",
      width: 148,
      render: (buyer: string) => (
        <span className="text-dense font-medium text-ink-primary">{buyer}</span>
      ),
    },
    {
      title: "期望到场时间",
      key: "requestedAt",
      width: 124,
      render: (_, apt) => (
        <strong className="text-dense text-ink-primary">
          {formatAppointmentTime(apt.requestedAt)}
        </strong>
      ),
    },
    {
      title: "接待状态",
      key: "state",
      width: 108,
      render: (_, apt) => {
        const meta = resolveMerchantAppointmentMeta(apt, nowMs);
        return (
          <Tag color={APT_TONE_COLOR[meta.tone] ?? "default"} className="m-0">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: "商家接待回复",
      key: "reply",
      width: 180,
      render: (_, apt) => {
        const replyLabel = formatMerchantAppointmentReply(apt, nowMs);
        return (
          <div
            className="line-clamp-2 max-w-[172px] break-all whitespace-normal text-caption text-ink-secondary"
            title={replyLabel}
          >
            {replyLabel}
          </div>
        );
      },
    },
    {
      title: "操作",
      key: "action",
      width: 96,
      fixed: "right",
      render: (_, apt) => {
        const meta = resolveMerchantAppointmentMeta(apt, nowMs);
        return (
          <Button
            size="small"
            type={
              meta.actionable && canReply && isMerchantActive
                ? "primary"
                : "default"
            }
            onClick={(event) => {
              event.stopPropagation();
              onSelectAppointment(apt.id);
            }}
          >
            {meta.actionable && canReply && isMerchantActive
              ? "回复接待"
              : "查看详情"}
          </Button>
        );
      },
    },
  ];

  const kpis: Array<{
    key: AppointmentTab;
    label: string;
    value: string | number;
    highlight?: boolean;
  }> = [
    {
      key: "ALL",
      label: "全部看货预约",
      value: hideCountsForEmptyError ? "—" : aptCounts.ALL,
    },
    {
      key: "REQUESTED",
      label: APPOINTMENT_TAB_LABELS.REQUESTED,
      value: hideCountsForEmptyError ? "—" : aptCounts.REQUESTED,
      highlight: !hideCountsForEmptyError && aptCounts.REQUESTED > 0,
    },
    {
      key: "CONFIRMED",
      label: APPOINTMENT_TAB_LABELS.CONFIRMED,
      value: hideCountsForEmptyError ? "—" : aptCounts.CONFIRMED,
    },
    {
      key: "DECLINED",
      label: APPOINTMENT_TAB_LABELS.DECLINED,
      value: hideCountsForEmptyError ? "—" : aptCounts.DECLINED,
    },
  ];

  return (
    <div className="space-y-4">
      <Row gutter={[12, 12]}>
        {kpis.map((item) => (
          <Col xs={12} sm={6} key={item.key}>
            <Card
              size="small"
              hoverable
              onClick={() => onTabChange(item.key)}
              className={
                aptTab === item.key
                  ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                  : "border-line bg-surface shadow-card"
              }
            >
              <Statistic
                title={
                  <span className="text-caption text-ink-secondary">
                    {item.label}
                  </span>
                }
                value={item.value}
                styles={{
                  content: {
                    color: item.highlight ? "#ff5000" : undefined,
                    fontSize: 22,
                    fontWeight: 700,
                  },
                }}
              />
            </Card>
          </Col>
        ))}
      </Row>

      <ConsoleTableCard<EnrichedMerchantAppointmentItem>
        header={
          <Tabs
            activeKey={aptTab}
            onChange={(key) => onTabChange(key as AppointmentTab)}
            className="mb-0"
            items={[
              {
                key: "ALL",
                label: `${APPOINTMENT_TAB_LABELS.ALL} (${hideCountsForEmptyError ? "—" : aptCounts.ALL})`,
              },
              {
                key: "REQUESTED",
                label: `${APPOINTMENT_TAB_LABELS.REQUESTED} (${hideCountsForEmptyError ? "—" : aptCounts.REQUESTED})`,
              },
              {
                key: "CONFIRMED",
                label: `${APPOINTMENT_TAB_LABELS.CONFIRMED} (${hideCountsForEmptyError ? "—" : aptCounts.CONFIRMED})`,
              },
              {
                key: "DECLINED",
                label: `${APPOINTMENT_TAB_LABELS.DECLINED} (${hideCountsForEmptyError ? "—" : aptCounts.DECLINED})`,
              },
            ]}
          />
        }
        toolbar={
          <>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="搜索清仓物资名称 / 批次号 / 预约客户 / 联系电话 / 备注"
              aria-label="搜索实地看货预约"
              className="w-80"
            />
            {query && (
              <Button size="small" onClick={() => onQueryChange("")}>
                清空搜索
              </Button>
            )}
          </>
        }
        error={
          error
            ? {
                title: "读取实地看货预约记录失败",
                message: error.message,
                retryText: "重试",
                onRetry: () => void onReload(),
              }
            : null
        }
        columns={columns}
        dataSource={hideCountsForEmptyError ? [] : filteredAppointments}
        rowKey="id"
        loading={loading}
        scroll={{ x: 960 }}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={() => void onLoadMore()}
        loadedSummary={`已加载 ${appointments.length} 条预约记录（当前筛选 ${filteredAppointments.length} 条）`}
        loadMoreText="加载更多"
        emptyTitle="当前没有匹配的实地看货预约"
        emptyDescription="采购商在清仓商品详情页发起现场看货预约后，将实时同步至此处"
      />

      {selectedAppointment && (
        <AppointmentReplyDrawer
          key={`${selectedAppointment.id}-${selectedAppointment.state}-${selectedAppointment.version}`}
          liveUserId={liveUserId}
          merchantId={merchantId}
          appointment={selectedAppointment}
          canReply={canReply}
          isMerchantActive={isMerchantActive}
          lotTitleMap={lotTitleMap}
          nowMs={nowMs}
          onReplied={onReplied}
          onNotify={onNotify}
          onClose={() => onSelectAppointment(null)}
        />
      )}
    </div>
  );
}
