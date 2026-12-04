import { useEffect, useMemo, useReducer, useState, type FormEvent } from "react";
import type { BuyerOrder, BuyerShipment } from "./storefrontTypes";
import { shortDocNo } from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SfIcon } from "./StorefrontIcons";
import { MultiImageUploadGrid } from "./StorefrontWidgets";
import {
  summarizeOrderAfterSalesPools,
  type AfterSalesType,
  type ResolvedLineCap,
} from "../../domain/afterSalesPoolCap";
import { AfterSalesPoolsSection } from "./aftersales/AfterSalesPoolsSection";
import {
  INITIAL_AFTERSALES_DRAFT,
  afterSalesDraftReducer,
  computeCanIncludeFreight,
  computeOrderLineCaps,
  computeSelectableParcels,
  lineBudgetRemainingQty,
  validateAfterSalesLines,
} from "./aftersales/afterSalesOpenModel";
import { useAfterSalesPools } from "./aftersales/useAfterSalesPools";

export { lineBudgetRemainingQty };

export function AfterSalesOpenModal({
  order,
  shipments,
  onClose,
  onSubmitted,
  onNotify,
}: {
  order: BuyerOrder | null;
  shipments: BuyerShipment[];
  onClose: () => void;
  onSubmitted: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [draft, dispatchDraft] = useReducer(
    afterSalesDraftReducer,
    INITIAL_AFTERSALES_DRAFT,
  );
  const [modalError, setModalError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const {
    pools,
    poolsLoading,
    poolsError,
    reloadPools,
    refreshPoolsAfterError,
  } = useAfterSalesPools(order, shipments, dispatchDraft);

  const totalReceivedQty = useMemo(() => {
    if (!order) return 0;
    return Object.values(order.received ?? {}).reduce(
      (s, n) => s + Number(n ?? 0),
      0,
    );
  }, [order]);

  const totalShippedQty = useMemo(() => {
    if (!order) return 0;
    return Object.values(order.shipped ?? {}).reduce(
      (s, n) => s + Number(n ?? 0),
      0,
    );
  }, [order]);

  const refundableFreightCents = useMemo(() => {
    if (!order) return 0;
    return Math.max(
      0,
      order.freightCents -
        Number(order.refundBudget?.freightHeld ?? 0) -
        Number(order.refundBudget?.freightPaid ?? 0),
    );
  }, [order]);

  useEffect(() => {
    if (!order) return;
    setModalError("");
    dispatchDraft({ type: "RESET_ORDER", order });
  }, [order]);

  useEffect(() => {
    if (!order) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, onClose]);

  const poolSummary = useMemo(
    () => summarizeOrderAfterSalesPools(pools),
    [pools],
  );

  const selectableParcels = useMemo(
    () => computeSelectableParcels(order, shipments, pools),
    [order, pools, shipments],
  );

  const lineCaps = useMemo(() => {
    if (!order) return {} as Record<string, ResolvedLineCap>;
    return computeOrderLineCaps(
      order,
      shipments,
      pools,
      draft.afType,
      draft.refundTarget,
    );
  }, [order, shipments, pools, draft.afType, draft.refundTarget]);

  const canReturnRefund = pools
    ? poolSummary.totalPostReceiptAvailable > 0
    : totalReceivedQty > 0;

  const canIncludeFreight = useMemo(
    () =>
      computeCanIncludeFreight(
        order,
        draft.afQtys,
        refundableFreightCents,
        totalShippedQty,
      ),
    [draft.afQtys, order, refundableFreightCents, totalShippedQty],
  );

  useEffect(() => {
    dispatchDraft({ type: "SET_INCLUDE_FREIGHT", value: canIncludeFreight });
  }, [canIncludeFreight]);

  if (!order) return null;

  const computeNumericCaps = (nextType: AfterSalesType, nextTarget: string) => {
    const nextCaps = computeOrderLineCaps(
      order,
      shipments,
      pools,
      nextType,
      nextTarget,
    );
    const numericCaps: Record<string, number> = {};
    for (const line of order.lines) {
      numericCaps[line.lineId] = nextCaps[line.lineId]?.maxQty ?? 0;
    }
    return numericCaps;
  };

  const switchAfType = (nextType: AfterSalesType) => {
    if (nextType === "RETURN_REFUND" && !canReturnRefund) return;
    setModalError("");
    dispatchDraft({
      type: "SET_TYPE",
      afType: nextType,
      lineIds: order.lines.map((line) => line.lineId),
      numericCaps: computeNumericCaps(
        nextType,
        nextType === "RETURN_REFUND" ? "" : draft.refundTarget,
      ),
    });
  };

  const switchRefundTarget = (nextTarget: string) => {
    setModalError("");
    dispatchDraft({
      type: "SET_TARGET",
      refundTarget: nextTarget,
      lineIds: order.lines.map((line) => line.lineId),
      numericCaps: computeNumericCaps(draft.afType, nextTarget),
    });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (poolsLoading) {
      setModalError("正在核对各来源池可退上限，请稍候");
      return;
    }
    if (poolsError || !pools) {
      setModalError(poolsError || "尚未获取到最新可退上限，请先重新核对");
      return;
    }
    if (!draft.afReason.trim()) {
      setModalError("请简要填写申请退款或售后的具体原因");
      return;
    }
    if (draft.afFiles.length === 0) {
      setModalError("请至少上传 1 张现场问题实拍照片（最多 8 张）");
      return;
    }

    const validated = validateAfterSalesLines(
      order,
      lineCaps,
      draft.afQtys,
      draft.afType,
      draft.refundTarget,
    );
    if (!validated.ok) {
      setModalError(validated.error);
      return;
    }

    setSubmitting(true);
    setModalError("");
    try {
      const uploaded = await Promise.all(
        draft.afFiles.slice(0, 8).map((file) =>
          storefrontApi.uploadBuyerEvidence(file, "AFTERSALES"),
        ),
      );
      const evidenceIds = uploaded.map((u) => u.id);
      await storefrontApi.openAfterSales({
        orderId: order.id,
        type: draft.afType,
        ...(draft.afType === "REFUND_ONLY" && draft.refundTarget
          ? draft.refundTarget === "POST_RECEIPT" ||
            draft.refundTarget === "PRE_RECEIPT"
            ? { refundPool: draft.refundTarget }
            : { refundPool: "PRE_RECEIPT", shipmentId: draft.refundTarget }
          : {}),
        quantities: validated.quantities,
        includeFreight: Boolean(canIncludeFreight && draft.afIncludeFreight),
        reason: draft.afReason.trim(),
        evidenceIds,
      });
      onNotify("售后申请已提交，等待卖家处理", "success");
      onClose();
      await onSubmitted();
    } catch (cause) {
      setModalError(translateStorefrontError(cause, "提交售后申请失败"));
      void refreshPoolsAfterError(draft.afType, draft.refundTarget);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal sf-af-open-modal"
        role="dialog"
        aria-modal="true"
        aria-label="申请售后服务"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>申请售后服务（订单 {shortDocNo(order.id)}）</h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭售后窗口"
          >
            <SfIcon name="close" size={18} />
          </button>
        </div>
        <form className="sf-compact-modal-body" onSubmit={handleSubmit}>
          <AfterSalesPoolsSection
            order={order}
            afType={draft.afType}
            refundTarget={draft.refundTarget}
            afQtys={draft.afQtys}
            afIncludeFreight={draft.afIncludeFreight}
            pools={pools}
            poolsLoading={poolsLoading}
            poolsError={poolsError}
            poolSummary={poolSummary}
            selectableParcels={selectableParcels}
            lineCaps={lineCaps}
            totalReceivedQty={totalReceivedQty}
            totalShippedQty={totalShippedQty}
            canReturnRefund={canReturnRefund}
            canIncludeFreight={canIncludeFreight}
            refundableFreightCents={refundableFreightCents}
            onSwitchType={switchAfType}
            onSwitchTarget={switchRefundTarget}
            onReloadPools={reloadPools}
            onLineQtyChange={(lineId, value) =>
              dispatchDraft({ type: "SET_LINE_QTY", lineId, value })
            }
            onIncludeFreightChange={(value) =>
              dispatchDraft({ type: "SET_INCLUDE_FREIGHT", value })
            }
          />

          <label className="sf-block-field">
            <span>售后原因说明 *</span>
            <textarea
              rows={2}
              value={draft.afReason}
              onChange={(e) =>
                dispatchDraft({ type: "SET_REASON", value: e.target.value })
              }
              placeholder="请说明商品问题或退款协商情况，便于卖家快速处理"
              required
            />
          </label>

          <div className="sf-block-field">
            <span>现场问题实拍图 *（必传，最多 8 张）</span>
            <MultiImageUploadGrid
              files={draft.afFiles}
              maxCount={8}
              onFilesChange={(next) => {
                dispatchDraft({ type: "SET_FILES", files: next });
                setModalError("");
              }}
            />
          </div>

          {modalError && <div className="sf-inline-alert">{modalError}</div>}

          <div className="sf-compact-modal-foot">
            <button
              type="button"
              className="sf-btn sf-btn-ghost"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              className="sf-btn sf-btn-primary"
              disabled={submitting || poolsLoading || Boolean(poolsError) || !pools}
            >
              {submitting ? "正在上传并提交…" : "提交售后申请"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
