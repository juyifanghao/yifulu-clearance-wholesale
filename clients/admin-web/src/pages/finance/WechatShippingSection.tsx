import { useState } from "react";
import { Alert, Button, Empty, type TableColumnsType } from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/ui";
import { humanizeWechatShippingError } from "../../constants/domainLabels";
import { useRetryWechatShippingMutation } from "../../queries/financeQueries";
import { formatClientError } from "../../services/httpClient";
import type {
  HealthStatus,
  ToastMessage,
  WechatShippingSyncItem,
} from "../../types";

export function WechatShippingSection({
  userId,
  visibleWechatShippings,
  canReadWechatShipping,
  canVerify,
  health,
  loading = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onFinanceMutated,
  onNotify,
}: {
  userId?: string;
  visibleWechatShippings: WechatShippingSyncItem[];
  canReadWechatShipping: boolean;
  canVerify: boolean;
  health?: HealthStatus | null;
  loading?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [activeSyncId, setActiveSyncId] = useState("");

  const retryMutation = useRetryWechatShippingMutation(userId, {
    onSuccess: () => {
      setActiveSyncId("");
      onFinanceMutated?.();
      onNotify("已重新入队微信发货信息同步", "success");
    },
    onError: (cause) => {
      setActiveSyncId("");
      onNotify(
        formatClientError(cause, "platform", "微信发货同步重试失败"),
        "warning",
      );
    },
  });

  if (!canReadWechatShipping) {
    return (
      <div className="rounded-xl border border-line bg-surface py-10">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无微信发货同步查看权限，需财务或订单管理权限方可查阅"
        />
      </div>
    );
  }

  const columns: TableColumnsType<WechatShippingSyncItem> = [
    {
      title: "同步记录 / 订单",
      key: "ids",
      width: 190,
      render: (_, item) => (
        <div className="space-y-1">
          <div>
            <CopyId id={item.id} />
          </div>
          <div className="text-dense text-ink-muted">
            订单 <CopyId id={item.orderId} />
          </div>
        </div>
      ),
    },
    {
      title: "包裹与运单号",
      key: "shipment",
      width: 220,
      render: (_, item) => (
        <div className="space-y-0.5">
          <div className="font-semibold text-ink-primary">
            {item.logisticsType === 4
              ? "门店自提核销"
              : item.expressCompany || "快递发货"}
          </div>
          <div className="text-dense text-ink-muted">
            <CopyId id={item.shipmentId} />
            {item.trackingNo ? ` · ${item.trackingNo}` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "微信支付流水",
      key: "tx",
      width: 170,
      render: (_, item) =>
        item.transactionId ? <CopyId id={item.transactionId} /> : <b>—</b>,
    },
    {
      title: "重试次数",
      key: "attempts",
      width: 100,
      render: (_, item) => <b>{item.attempts} 次</b>,
    },
    {
      title: "渠道回执与说明",
      key: "trace",
      render: (_, item) => {
        const waitingForFinal =
          item.state === "PENDING" &&
          item.lastError === "WECHAT_SHIPPING_WAITING_FOR_FINAL";
        const awaitingVerification =
          item.state === "DEAD" &&
          item.lastError === "WECHAT_SHIPPING_VERIFY_RESULT";
        const cleanError = humanizeWechatShippingError(item.lastError);
        return (
          <div className="space-y-0.5">
            <div className="font-medium text-ink-primary">
              {item.providerTraceId || "—"}
            </div>
            {cleanError && (
              <div className="text-dense text-ink-muted">
                {waitingForFinal
                  ? "其他包裹确认后自动上报末包。如需另行上报，请先核查渠道记录。"
                  : awaitingVerification
                    ? "请先核查渠道是否已收到本次发货上报"
                    : cleanError}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "状态",
      key: "state",
      width: 140,
      render: (_, item) => {
        const awaitingVerification =
          item.state === "DEAD" &&
          item.lastError === "WECHAT_SHIPPING_VERIFY_RESULT";
        return (
          <ConsoleStatusTag
            domain="wechatShipping"
            code={awaitingVerification ? "VERIFY_REQUIRED" : item.state}
          />
        );
      },
    },
    {
      title: "操作",
      key: "actions",
      width: 160,
      render: (_, item) => {
        const waitingForFinal =
          item.state === "PENDING" &&
          item.lastError === "WECHAT_SHIPPING_WAITING_FOR_FINAL";
        const awaitingVerification =
          item.state === "DEAD" &&
          item.lastError === "WECHAT_SHIPPING_VERIFY_RESULT";
        const retryable =
          waitingForFinal ||
          item.state === "FAILED" ||
          item.state === "DEAD" ||
          item.state === "SKIPPED_NOT_CONFIGURED";
        if (!retryable) {
          return <span className="text-dense text-ink-muted">—</span>;
        }
        const isCurrentPending =
          retryMutation.isPending && activeSyncId === item.id;
        return (
          <Button
            size="small"
            disabled={!canVerify || retryMutation.isPending}
            loading={isCurrentPending}
            title={canVerify ? "重新同步发货信息" : "需财务核验权限"}
            onClick={() => {
              setActiveSyncId(item.id);
              retryMutation.submit({ syncId: item.id });
            }}
          >
            {isCurrentPending
              ? "提交中…"
              : awaitingVerification || waitingForFinal
                ? "核查后重新上报"
                : "重新同步"}
          </Button>
        );
      },
    },
  ];

  return (
    <ConsoleTableCard<WechatShippingSyncItem>
      banner={
        health?.wechatShippingMode === "SIMULATOR" ? (
          <Alert
            type="info"
            showIcon
            role="status"
            title="微信发货同步沙箱（SIMULATOR） · 返回模拟回执 SIM_WXS_*，不上报真实微信"
            className="mb-3"
          />
        ) : null
      }
      columns={columns}
      dataSource={visibleWechatShippings}
      rowKey="id"
      loading={loading}
      hasMore={hasMore}
      loadingMore={loadingMore}
      onLoadMore={onLoadMore}
      emptyTitle="暂无微信发货同步记录"
      emptyDescription={
        health?.wechatShippingMode === "SIMULATOR"
          ? "模拟微信支付订单完成发货或自提核销后，系统将自动生成沙箱同步记录"
          : "真实微信支付订单发货或核销后将自动生成上报记录"
      }
    />
  );
}
