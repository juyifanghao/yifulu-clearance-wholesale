import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { QueryErrorBanner } from "../../../components/ui/LayoutPrimitives";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SF_INPUT,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  afterSalesStateInfo,
  afterSalesTimelineLabel,
  afterSalesTypeLabelOf,
  deriveReturnShipmentDeadlineIso,
  formatDateTime,
  shortDocNo,
} from "../storefrontFormat";
import type { BuyerAfterSales, ShopDetail } from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import { allocationYuan, storefrontToneBadgeClass } from "./buyerCenterModels";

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
    <section className="space-y-4">
      <div className="rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-card">
        <h2 className="m-0 text-base font-bold text-ink-storefront">
          售后与退款
        </h2>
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
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            暂无售后退款单
          </h3>
          <p className="text-console text-ink-muted">
            已付款订单如需退换或退款，可在“我的订单”点击“申请售后”
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {afterSales.map((af) => {
            const shop = shopsById[af.merchantId];
            const st = afterSalesStateInfo(af.state);
            const timeline = af.timeline ?? [];
            const returnDeadlineIso = deriveReturnShipmentDeadlineIso(
              af.state,
              af.timeline,
            );

            return (
              <article
                key={af.id}
                className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5 text-dense">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-bold text-ink-storefront">
                      {shop?.shopName ?? "交易店铺"}
                    </b>
                    <span className="font-mono text-caption text-ink-muted">
                      售后单 {shortDocNo(af.id)} · 关联订单{" "}
                      {shortDocNo(af.orderId)}
                    </span>
                  </div>
                  <span className={storefrontToneBadgeClass(st.tone)}>
                    {st.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-start justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1 space-y-1.5 text-console text-ink-secondary">
                    <p>
                      <b className="text-ink-storefront">服务类型：</b>
                      {afterSalesTypeLabelOf(af.type)} ·{" "}
                      <b className="text-ink-storefront">申请退款金额：</b>
                      <span className="font-bold text-brand-storefront tabular-nums">
                        ¥{allocationYuan(af)}
                      </span>
                    </p>
                    <p>
                      <b className="text-ink-storefront">申请原因：</b>
                      {af.reason}
                    </p>
                    {af.returnTracking && (
                      <p>
                        <b className="text-ink-storefront">退货物流：</b>
                        {af.returnCarrier} {af.returnTracking}
                      </p>
                    )}
                    {returnDeadlineIso && (
                      <p>
                        <b className="text-ink-storefront">最晚寄回截止：</b>
                        {formatDateTime(returnDeadlineIso)}
                      </p>
                    )}
                    {af.decisionReason && (
                      <p className="rounded-lg border border-brand-storefront-border bg-brand-storefront-soft px-3 py-1.5 text-dense">
                        <b className="text-ink-storefront">审核说明：</b>
                        {af.decisionReason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(af.state === "APPLIED" ||
                      af.state === "REJECTED" ||
                      af.state === "DISPUTED" ||
                      af.state === "RETURN_REQUIRED" ||
                      af.state === "APPROVED") && (
                      <InlinePopconfirm
                        prompt="确认撤回售后？"
                        disabled={actionBusyId === af.id}
                        triggerClassName={SF_BTN_GHOST_SM}
                        onConfirm={() => void handleWithdrawAfterSales(af.id)}
                      >
                        撤回申请
                      </InlinePopconfirm>
                    )}
                    {af.state === "RETURN_REQUIRED" && (
                      <button
                        type="button"
                        className={SF_BTN_PRIMARY_SM}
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
                        className={SF_BTN_OUTLINE_SM}
                        onClick={() => setDisputeTargetId(af.id)}
                      >
                        申请平台客服介入
                      </button>
                    )}
                  </div>
                </div>

                {timeline.length > 0 && (
                  <div className="border-t border-line bg-canvas-subtle px-4 py-3">
                    <span className="mb-2 block text-caption font-bold text-ink-muted">
                      协商处理记录
                    </span>
                    <ul className="space-y-1.5 text-dense">
                      {timeline.map((item, idx) => {
                        const { actorLabel, actionLabel } =
                          afterSalesTimelineLabel(item.actorRole, item.action);
                        return (
                          <li
                            key={`${item.occurredAt}-${idx}`}
                            className="flex flex-wrap items-center gap-2 text-ink-secondary"
                          >
                            <span className="rounded bg-surface px-1.5 py-0.5 text-2xs font-semibold text-ink-muted">
                              {actorLabel}
                            </span>
                            <b className="font-semibold text-ink-storefront">
                              {actionLabel}
                            </b>
                            {item.note && <span>{item.note}</span>}
                            <time className="ml-auto text-caption text-ink-muted tabular-nums">
                              {formatDateTime(item.occurredAt)}
                            </time>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {returnTargetId === af.id && af.state === "RETURN_REQUIRED" && (
                  <form
                    className="space-y-3 border-t border-line bg-canvas-subtle p-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleReturnAfterSales(af.id);
                    }}
                  >
                    {returnFormError && (
                      <div
                        className={`${SF_ALERT_ERROR} flex flex-wrap items-center justify-between gap-2`}
                        role="alert"
                      >
                        <span>{returnFormError}</span>
                        <button
                          type="button"
                          className={SF_BTN_GHOST_SM}
                          onClick={() => void onReload()}
                        >
                          刷新售后状态
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-dense font-medium text-ink-secondary">
                          快递公司 *
                        </span>
                        <input
                          type="text"
                          value={returnCarrier}
                          onChange={(e) => {
                            setReturnCarrier(e.target.value);
                            if (returnFormError) setReturnFormError("");
                          }}
                          className={SF_INPUT}
                          required
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-dense font-medium text-ink-secondary">
                          退货运单号 *
                        </span>
                        <input
                          type="text"
                          value={returnTracking}
                          onChange={(e) => {
                            setReturnTracking(e.target.value);
                            if (returnFormError) setReturnFormError("");
                          }}
                          className={SF_INPUT}
                          placeholder="请输入快递单号"
                          required
                        />
                      </label>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className={SF_BTN_GHOST_SM}
                        onClick={() => {
                          setReturnTargetId("");
                          setReturnFormError("");
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className={SF_BTN_PRIMARY_SM}
                        disabled={actionBusyId === af.id}
                      >
                        {actionBusyId === af.id ? "提交中…" : "提交退货物流"}
                      </button>
                    </div>
                  </form>
                )}

                {disputeTargetId === af.id && (
                  <form
                    className="space-y-3 border-t border-line bg-canvas-subtle p-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleDisputeAfterSales(af.id);
                    }}
                  >
                    <label className="block space-y-1">
                      <span className="text-dense font-medium text-ink-secondary">
                        补充申诉说明 *
                      </span>
                      <input
                        type="text"
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        className={SF_INPUT}
                        placeholder="请说明需要平台客服核实的情况"
                        required
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className={SF_BTN_GHOST_SM}
                        onClick={() => setDisputeTargetId("")}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className={SF_BTN_PRIMARY_SM}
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
