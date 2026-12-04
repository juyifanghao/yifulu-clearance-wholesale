import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { QueryErrorBanner } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  afterSalesStateInfo,
  afterSalesTimelineLabel,
  afterSalesTypeLabelOf,
  deriveReturnShipmentDeadlineIso,
  formatDateTime,
  shortDocNo,
} from "../storefrontFormat";
import { InlinePopconfirm } from "../StorefrontWidgets";
import type { BuyerAfterSales, ShopDetail } from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import { allocationYuan } from "./buyerCenterModels";

export function BuyerAfterSalesTab({
  actionGateRef,
  afterSales,
  shopsById,
  afterSalesError,
  onReload,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  afterSales: BuyerAfterSales[];
  shopsById: Record<string, ShopDetail>;
  afterSalesError: QueryErrorInfo | null;
  onReload: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [returnTargetId, setReturnTargetId] = useState("");
  const [returnCarrier, setReturnCarrier] = useState("顺丰速运");
  const [returnTracking, setReturnTracking] = useState("");
  const [returnFormError, setReturnFormError] = useState("");
  const [disputeTargetId, setDisputeTargetId] = useState("");
  const [disputeReason, setDisputeReason] = useState("");
  const [actionBusyId, setActionBusyId] = useState("");
  const tabMountedRef = useRef(true);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

  const runLocked = (
    lockKey: string,
    busyId: string,
    task: (epoch: number) => Promise<void>,
  ) =>
    actionGateRef.current.runExclusive(lockKey, task, (busy) => {
      if (!tabMountedRef.current) return;
      setActionBusyId((prev) => (busy ? busyId : prev === busyId ? "" : prev));
    });

  const handleWithdrawAfterSales = (afId: string) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      try {
        await storefrontApi.withdrawAfterSales(afId);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已撤回售后申请", "info");
        await onReload();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause), "warning");
        }
      }
    });

  const handleReturnAfterSales = (afId: string) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      setReturnFormError("");
      try {
        await storefrontApi.returnAfterSales(
          afId,
          returnCarrier.trim(),
          returnTracking.trim(),
        );
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("退货物流单号已提交", "success");
        if (tabMountedRef.current) {
          setReturnTargetId("");
          setReturnTracking("");
          setReturnFormError("");
        }
        await onReload();
      } catch (cause) {
        if (!actionGateRef.current.isCurrent(epoch)) return;
        const message = translateStorefrontError(cause);
        if (tabMountedRef.current) setReturnFormError(message);
        onNotify(message, "warning");
        const code = (cause as { code?: string })?.code;
        if (
          code === "RETURN_SHIPMENT_WINDOW_EXPIRED" ||
          code === "INVALID_AFTERSALES_STATE"
        ) {
          void onReload();
        }
      }
    });

  const handleDisputeAfterSales = (afId: string) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      try {
        await storefrontApi.disputeAfterSales(afId, disputeReason.trim());
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已提交平台客服仲裁", "success");
        if (tabMountedRef.current) {
          setDisputeTargetId("");
          setDisputeReason("");
        }
        await onReload();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause), "warning");
        }
      }
    });

  return (
    <section className="sf-center-panel">
      <div className="sf-panel-heading">
        <h2>售后与退款</h2>
      </div>

      {afterSalesError && (
        <QueryErrorBanner
          error={afterSalesError}
          title="售后退款记录加载失败"
          onRetry={() => void onReload()}
        />
      )}

      {afterSalesError && afterSales.length === 0 ? null : afterSales.length ===
        0 ? (
        <div className="sf-state-box">
          <h3>暂无售后退款单</h3>
          <p>已付款订单如需退换或退款，可在“我的订单”点击“申请售后”</p>
        </div>
      ) : (
        <div className="sf-quote-list">
          {afterSales.map((af) => {
            const shop = shopsById[af.merchantId];
            const st = afterSalesStateInfo(af.state);
            const timeline = af.timeline ?? [];
            const returnDeadlineIso = deriveReturnShipmentDeadlineIso(
              af.state,
              af.timeline,
            );

            return (
              <article key={af.id} className="sf-quote-card">
                <div className="sf-quote-card-head">
                  <div className="sf-order-head-left">
                    <b>{shop?.shopName ?? "交易店铺"}</b>
                    <span className="sf-order-no">
                      售后单 {shortDocNo(af.id)} · 关联订单{" "}
                      {shortDocNo(af.orderId)}
                    </span>
                  </div>
                  <span className={`sf-order-status sf-tone-${st.tone}`}>
                    {st.label}
                  </span>
                </div>

                <div className="sf-af-card-body">
                  <div>
                    <p>
                      <b>服务类型：</b>
                      {afterSalesTypeLabelOf(af.type)} ·{" "}
                      <b>申请退款金额：</b>¥{allocationYuan(af)}
                    </p>
                    <p>
                      <b>申请原因：</b>
                      {af.reason}
                    </p>
                    {af.returnTracking && (
                      <p>
                        <b>退货物流：</b>
                        {af.returnCarrier} {af.returnTracking}
                      </p>
                    )}
                    {returnDeadlineIso && (
                      <p>
                        <b>最晚寄回截止：</b>
                        {formatDateTime(returnDeadlineIso)}
                      </p>
                    )}
                    {af.decisionReason && (
                      <p className="sf-af-reply">
                        <b>审核说明：</b>
                        {af.decisionReason}
                      </p>
                    )}
                  </div>

                  <div className="sf-af-actions">
                    {(af.state === "APPLIED" ||
                      af.state === "REJECTED" ||
                      af.state === "DISPUTED" ||
                      af.state === "RETURN_REQUIRED" ||
                      af.state === "APPROVED") && (
                      <InlinePopconfirm
                        prompt="确认撤回售后？"
                        disabled={actionBusyId === af.id}
                        triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                        onConfirm={() => void handleWithdrawAfterSales(af.id)}
                      >
                        撤回申请
                      </InlinePopconfirm>
                    )}
                    {af.state === "RETURN_REQUIRED" && (
                      <button
                        type="button"
                        className="sf-btn sf-btn-primary sf-btn-sm"
                        onClick={() => {
                          setReturnTargetId(af.id);
                          setReturnFormError("");
                        }}
                      >
                        填写退货运单号
                      </button>
                    )}
                    {af.state === "REJECTED" && (
                      <button
                        type="button"
                        className="sf-btn sf-btn-outline sf-btn-sm"
                        onClick={() => setDisputeTargetId(af.id)}
                      >
                        申请平台客服介入
                      </button>
                    )}
                  </div>
                </div>

                {timeline.length > 0 && (
                  <div className="sf-af-timeline-box">
                    <span className="sf-af-timeline-title">协商处理记录</span>
                    <ul className="sf-af-timeline-list">
                      {timeline.map((item, idx) => {
                        const { actorLabel, actionLabel } =
                          afterSalesTimelineLabel(item.actorRole, item.action);
                        return (
                          <li key={`${item.occurredAt}-${idx}`}>
                            <span className="sf-af-tl-role">{actorLabel}</span>
                            <b>{actionLabel}</b>
                            {item.note && (
                              <span className="sf-af-tl-note">{item.note}</span>
                            )}
                            <time>{formatDateTime(item.occurredAt)}</time>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {returnTargetId === af.id && af.state === "RETURN_REQUIRED" && (
                  <form
                    className="sf-action-drawer sf-af-inline-drawer"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleReturnAfterSales(af.id);
                    }}
                  >
                    {returnFormError && (
                      <div className="sf-inline-alert" role="alert">
                        <span>{returnFormError}</span>{" "}
                        <button
                          type="button"
                          className="sf-btn sf-btn-ghost sf-btn-sm"
                          onClick={() => void onReload()}
                        >
                          刷新售后状态
                        </button>
                      </div>
                    )}
                    <div className="sf-form-row-2">
                      <label>
                        <span>快递公司 *</span>
                        <input
                          type="text"
                          value={returnCarrier}
                          onChange={(e) => {
                            setReturnCarrier(e.target.value);
                            if (returnFormError) setReturnFormError("");
                          }}
                          required
                        />
                      </label>
                      <label>
                        <span>退货运单号 *</span>
                        <input
                          type="text"
                          value={returnTracking}
                          onChange={(e) => {
                            setReturnTracking(e.target.value);
                            if (returnFormError) setReturnFormError("");
                          }}
                          placeholder="请输入快递单号"
                          required
                        />
                      </label>
                    </div>
                    <div className="sf-action-drawer-foot">
                      <button
                        type="button"
                        className="sf-btn sf-btn-ghost sf-btn-sm"
                        onClick={() => {
                          setReturnTargetId("");
                          setReturnFormError("");
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="sf-btn sf-btn-primary sf-btn-sm"
                        disabled={actionBusyId === af.id}
                      >
                        {actionBusyId === af.id ? "提交中…" : "提交退货物流"}
                      </button>
                    </div>
                  </form>
                )}

                {disputeTargetId === af.id && (
                  <form
                    className="sf-action-drawer sf-af-inline-drawer"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleDisputeAfterSales(af.id);
                    }}
                  >
                    <label>
                      <span>补充申诉说明 *</span>
                      <input
                        type="text"
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        placeholder="请说明需要平台客服核实的情况"
                        required
                      />
                    </label>
                    <div className="sf-action-drawer-foot">
                      <button
                        type="button"
                        className="sf-btn sf-btn-ghost sf-btn-sm"
                        onClick={() => setDisputeTargetId("")}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="sf-btn sf-btn-primary sf-btn-sm"
                        disabled={actionBusyId === af.id}
                      >
                        {actionBusyId === af.id ? "提交中…" : "确认提交介入"}
                      </button>
                    </div>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
