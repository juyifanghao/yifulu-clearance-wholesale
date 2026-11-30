import { useState } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  ToastMessage,
  WechatShippingSyncItem,
} from "../../types";
import { CopyId, EmptyState, StatusBadge } from "../../components/ui";
import {
  WECHAT_SHIPPING_SYNC_STATE_LABEL,
  humanizeWechatShippingError,
} from "../../constants/domainLabels";

export function WechatShippingSection({
  visibleWechatShippings,
  canReadWechatShipping,
  canVerify,
  health,
  onReload,
  onNotify,
}: {
  visibleWechatShippings: WechatShippingSyncItem[];
  canReadWechatShipping: boolean;
  canVerify: boolean;
  health?: HealthStatus | null;
  onReload: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [retryingSyncId, setRetryingSyncId] = useState("");

  const retryWechatShippingSync = async (item: WechatShippingSyncItem) => {
    setRetryingSyncId(item.id);
    try {
      await api.runCommand("wechatShipping.retry", { syncId: item.id });
      await onReload();
      onNotify("已重新入队微信发货信息同步", "success");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "微信发货同步重试失败",
        "warning",
      );
    } finally {
      setRetryingSyncId("");
    }
  };

  if (!canReadWechatShipping) {
    return (
      <EmptyState
        title="暂无微信发货同步查看权限"
        desc="需财务或订单管理权限方可查阅"
      />
    );
  }

  return (
    <>
      {health?.wechatShippingMode === "SIMULATOR" && (
        <div className="finance-sandbox-banner" role="status">
          <strong>微信发货同步沙箱（SIMULATOR）</strong> · 返回模拟回执 SIM_WXS_*，不上报真实微信
        </div>
      )}
      <div className="data-table finance-wxship-table">
      <div className="data-thead">
        <span>同步记录 / 订单</span>
        <span>包裹与运单号</span>
        <span>微信支付流水</span>
        <span>重试次数</span>
        <span>渠道回执与说明</span>
        <span>状态</span>
        <span>操作</span>
      </div>
      {visibleWechatShippings.map((item) => {
        const waitingForFinal = item.state === "PENDING" && item.lastError === "WECHAT_SHIPPING_WAITING_FOR_FINAL";
        const awaitingVerification = item.state === "DEAD" && item.lastError === "WECHAT_SHIPPING_VERIFY_RESULT";
        const retryable =
          waitingForFinal ||
          item.state === "FAILED" ||
          item.state === "DEAD" ||
          item.state === "SKIPPED_NOT_CONFIGURED";
        const cleanError = humanizeWechatShippingError(item.lastError);
        return (
          <div className="data-tr" key={item.id}>
            <span>
              <CopyId id={item.id} />
              <small>
                订单 <CopyId id={item.orderId} />
              </small>
            </span>
            <span>
              <b>
                {item.logisticsType === 4
                  ? "门店自提核销"
                  : item.expressCompany || "快递发货"}
              </b>
              <small>
                <CopyId id={item.shipmentId} />
                {item.trackingNo ? ` · ${item.trackingNo}` : ""}
              </small>
            </span>
            <span>
              {item.transactionId ? (
                <CopyId id={item.transactionId} />
              ) : (
                <b>—</b>
              )}
            </span>
            <span>
              <b>{item.attempts} 次</b>
            </span>
            <span>
              <b>{item.providerTraceId || "—"}</b>
              {cleanError && <small className="muted-text">
                {waitingForFinal ? "其他包裹确认后自动上报末包。如需另行上报，请先核查渠道记录。"
                  : awaitingVerification ? "请先核查渠道是否已收到本次发货上报" : cleanError}
              </small>}
            </span>
            <span>
              <StatusBadge
                status={
                  awaitingVerification ? "待人工核查" : WECHAT_SHIPPING_SYNC_STATE_LABEL[item.state] ?? item.state
                }
              />
            </span>
            <span className="row-actions">
              {retryable ? (
                <button
                  type="button"
                  className="link-button"
                  disabled={!canVerify || retryingSyncId === item.id}
                  title={canVerify ? "重新同步发货信息" : "需财务核验权限"}
                  onClick={() => void retryWechatShippingSync(item)}
                >
                  {retryingSyncId === item.id ? "提交中…" : awaitingVerification || waitingForFinal ? "核查后重新上报" : "重新同步"}
                </button>
              ) : (
                <small className="muted-inline">—</small>
              )}
            </span>
          </div>
        );
      })}
      {visibleWechatShippings.length === 0 && (
        <EmptyState
          title="暂无微信发货同步记录"
          desc={
            health?.wechatShippingMode === "SIMULATOR"
              ? "模拟微信支付订单完成发货或自提核销后，系统将自动生成沙箱同步记录"
              : "真实微信支付订单发货或核销后将自动生成上报记录"
          }
        />
      )}
    </div>
    </>
  );
}
