import type { HealthStatus } from "../../../types";
import {
  Icon,
  Panel,
  QueryErrorBanner,
  StatusBadge,
} from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";

/**
 * 平台服务与外部通道运行状态面板（无状态展示组件）。
 */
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
  return (
    <Panel
      title="服务与外部通道运行状态"
      action={
        healthError ? (
          <button
            type="button"
            className="health-retry-pill"
            disabled={healthLoading}
            onClick={onRetry}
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
          onRetry={onRetry}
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
              onRetry={onRetry}
            />
          )}
          <div className="channel-matrix-grid">
            <div className="channel-matrix-item">
              <span>资金运行模式</span>
              <b>
                {health.liveMode ? "正式生产结算" : "演示沙箱（非真实资金）"}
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
  );
}
