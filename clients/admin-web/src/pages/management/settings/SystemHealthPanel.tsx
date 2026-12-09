import { ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Skeleton, Tag } from "antd";
import type { HealthStatus } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";

/** 平台服务与外部通道运行状态面板（Ant Design v6 Card + Tag） */
export function SystemHealthPanel({
  health,
  healthLoading,
  healthError,
  onRetry,
}: {
  health: HealthStatus | null;
  healthLoading: boolean;
  healthError: QueryErrorInfo | null;
  onRetry: () => void;
}) {
  const channelItems = health
    ? [
        {
          label: "资金运行模式",
          detail: health.liveMode
            ? "正式生产结算"
            : "演示沙箱（非真实资金）",
          badge: health.liveMode ? "正式启用" : "待切换生产",
          color: health.liveMode ? ("success" as const) : ("warning" as const),
        },
        {
          label: "微信支付通道",
          detail:
            health.wechatPayMode === "WECHAT_V3"
              ? "微信支付直连"
              : health.wechatPaySimulator
                ? "模拟微信支付（演示）"
                : "未开通",
          badge: health.wechatPayments
            ? "直连已启用"
            : health.wechatPaySimulator
              ? "模拟启用中"
              : "已关闭",
          color: health.wechatPayments
            ? ("success" as const)
            : health.wechatPaySimulator
              ? ("processing" as const)
              : ("default" as const),
        },
        {
          label: "银行对公水单核验",
          detail: health.bankTransfer ? "人工回单核验已启用" : "未启用",
          badge: health.bankTransfer ? "正常启用" : "已关闭",
          color: health.bankTransfer
            ? ("success" as const)
            : ("default" as const),
        },
        {
          label: "微信发货同步",
          detail:
            health.wechatShippingMode === "SIMULATOR"
              ? "模拟沙箱"
              : health.wechatShippingUpload
                ? "自动上报"
                : "未开通",
          badge:
            health.wechatShippingMode === "SIMULATOR"
              ? "模拟启用中"
              : health.wechatShippingUpload
                ? "已启用"
                : "未配置",
          color:
            health.wechatShippingMode === "SIMULATOR"
              ? ("processing" as const)
              : health.wechatShippingUpload
                ? ("success" as const)
                : ("default" as const),
        },
        {
          label: "物流轨迹查询",
          detail:
            health.logisticsTrackingProvider === "SIMULATOR"
              ? "模拟物流轨迹"
              : health.logisticsTrackingConfigured
                ? "实时轨迹已连通"
                : "未配置",
          badge:
            health.logisticsTrackingProvider === "SIMULATOR"
              ? "模拟启用中"
              : health.logisticsTrackingConfigured
                ? "已连通"
                : "未配置",
          color:
            health.logisticsTrackingProvider === "SIMULATOR"
              ? ("processing" as const)
              : health.logisticsTrackingConfigured
                ? ("success" as const)
                : ("default" as const),
        },
        {
          label: "电子面单",
          detail:
            health.waybillProvider === "SIMULATOR"
              ? "模拟电子面单"
              : health.waybillConfigured
                ? "电子面单已连通"
                : "未配置",
          badge:
            health.waybillProvider === "SIMULATOR"
              ? "模拟启用中"
              : health.waybillConfigured
                ? "已连通"
                : "未配置",
          color:
            health.waybillProvider === "SIMULATOR"
              ? ("processing" as const)
              : health.waybillConfigured
                ? ("success" as const)
                : ("default" as const),
        },
      ]
    : [];

  return (
    <Card
      title="服务与外部通道运行状态"
      className="border-line shadow-card"
      extra={
        healthError ? (
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={healthLoading}
            onClick={onRetry}
          >
            状态未获取 · 重试
          </Button>
        ) : health ? (
          <Tag
            color={health.status === "UP" ? "success" : "warning"}
            className="m-0"
          >
            {health.status === "UP" ? "正常运行" : "状态待核实"}
          </Tag>
        ) : (
          <span className="text-dense text-ink-muted">读取中…</span>
        )
      }
    >
      {healthError && !health ? (
        <Alert
          type="error"
          showIcon
          title="运行状态未获取"
          description={healthError.message}
          action={
            <Button size="small" onClick={onRetry}>
              重试
            </Button>
          }
        />
      ) : !health ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : (
        <div className="space-y-3">
          {healthError && (
            <Alert
              type="warning"
              showIcon
              title="最新运行状态刷新失败（以下为上次记录）"
              description={healthError.message}
              action={
                <Button size="small" onClick={onRetry}>
                  重试
                </Button>
              }
            />
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {channelItems.map((ch) => (
              <div
                key={ch.label}
                className="flex flex-col justify-between gap-1.5 rounded-lg border border-line bg-canvas-subtle p-2.5"
              >
                <span className="text-caption text-ink-muted">{ch.label}</span>
                <strong className="text-console font-semibold text-ink-primary">
                  {ch.detail}
                </strong>
                <div>
                  <Tag color={ch.color} className="m-0 text-2xs">
                    {ch.badge}
                  </Tag>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
