import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { BuyerOrder, BuyerShipment } from "./storefrontTypes";
import { formatYuan, shortDocNo } from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SfIcon } from "./StorefrontIcons";
import { MultiImageUploadGrid } from "./StorefrontWidgets";
import {
  clampAfterSalesQuantities,
  listSelectableInTransitShipments,
  resolveAfterSalesLineCap,
  shipmentPhysicalInTransitQty,
  summarizeOrderAfterSalesPools,
  type AfterSalesPoolsSnapshot,
  type AfterSalesType,
  type ResolvedLineCap,
} from "../../domain/afterSalesPoolCap";

export function lineBudgetRemainingQty(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
): number {
  const held = Number(order.refundBudget?.heldQty?.[lineId] ?? 0);
  const paid = Number(order.refundBudget?.paidQty?.[lineId] ?? 0);
  return Math.max(0, lineQty - held - paid);
}

function buildFallbackCap(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
  afType: AfterSalesType,
): ResolvedLineCap {
  const rem = lineBudgetRemainingQty(order, lineId, lineQty);
  const rec = Number(order.received?.[lineId] ?? 0);
  const maxQty = afType === "RETURN_REFUND" ? Math.min(rem, rec) : rem;
  return {
    maxQty,
    received: rec,
    postReceiptAvailable: Math.min(rem, rec),
    postReceiptOccupied: 0,
    shipmentPhysicalInTransit: null,
    shipmentOccupied: 0,
    needsPoolSelection: false,
    needsShipmentSelection: false,
    blockedCode: "",
    caption:
      afType === "RETURN_REFUND"
        ? `已签收 ${rec} · 最多可退 ${maxQty}`
        : `最多可退 ${maxQty}`,
  };
}

function computeOrderLineCaps(
  targetOrder: BuyerOrder,
  shipments: BuyerShipment[],
  snapshot: AfterSalesPoolsSnapshot | null,
  targetType: AfterSalesType,
  targetValue: string,
): Record<string, ResolvedLineCap> {
  const effectiveTarget = targetType === "RETURN_REFUND" ? "" : targetValue;
  const selectedShipment =
    effectiveTarget &&
    effectiveTarget !== "PRE_RECEIPT" &&
    effectiveTarget !== "POST_RECEIPT"
      ? shipments.find(
          (s) => s.id === effectiveTarget && s.orderId === targetOrder.id,
        )
      : undefined;
  const result: Record<string, ResolvedLineCap> = {};
  for (const line of targetOrder.lines) {
    const linePool = snapshot?.lines?.[line.lineId];
    if (linePool) {
      const physical = selectedShipment
        ? shipmentPhysicalInTransitQty(selectedShipment, line.lineId)
        : null;
      result[line.lineId] = resolveAfterSalesLineCap(
        linePool,
        targetType,
        effectiveTarget,
        physical,
      );
    } else {
      result[line.lineId] = buildFallbackCap(
        targetOrder,
        line.lineId,
        line.quantity,
        targetType,
      );
    }
  }
  return result;
}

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
  const [afType, setAfType] = useState<AfterSalesType>("REFUND_ONLY");
  const [afReason, setAfReason] = useState("");
  const [refundTarget, setRefundTarget] = useState("");
  const [afQtys, setAfQtys] = useState<Record<string, string>>({});
  const [afFiles, setAfFiles] = useState<File[]>([]);
  const [afIncludeFreight, setAfIncludeFreight] = useState(false);
  const [pools, setPools] = useState<AfterSalesPoolsSnapshot | null>(null);
  const [poolsLoading, setPoolsLoading] = useState(false);
  const [poolsError, setPoolsError] = useState("");
  const [poolsReloadTick, setPoolsReloadTick] = useState(0);
  const [modalError, setModalError] = useState("");
  const [submitting, setSubmitting] = useState(false);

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
    setAfType("REFUND_ONLY");
    setAfReason("");
    setRefundTarget("");
    setAfFiles([]);
    setModalError("");
    const defaults: Record<string, string> = {};
    for (const line of order.lines) {
      defaults[line.lineId] = String(
        lineBudgetRemainingQty(order, line.lineId, line.quantity),
      );
    }
    setAfQtys(defaults);
  }, [order]);

  useEffect(() => {
    if (!order) return;
    let cancelled = false;
    setPools(null);
    setPoolsError("");
    setPoolsLoading(true);
    storefrontApi
      .loadAfterSalesPools(order.id)
      .then((snapshot) => {
        if (cancelled) return;
        setPools(snapshot);
        setPoolsLoading(false);
        const nextQtys: Record<string, string> = {};
        for (const line of order.lines) {
          const linePool = snapshot.lines?.[line.lineId];
          const maxQty = linePool
            ? resolveAfterSalesLineCap(linePool, "REFUND_ONLY", "").maxQty
            : lineBudgetRemainingQty(order, line.lineId, line.quantity);
          nextQtys[line.lineId] = String(maxQty);
        }
        setAfQtys(nextQtys);
      })
      .catch((cause) => {
        if (cancelled) return;
        setPoolsError(
          translateStorefrontError(cause, "获取各来源池可退上限失败，请重试"),
        );
        setPoolsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [order, poolsReloadTick]);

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

  const selectableParcels = useMemo(() => {
    if (!order) return [];
    if (pools) {
      return listSelectableInTransitShipments(order.id, shipments, pools);
    }
    return shipments
      .filter(
        (parcel) =>
          parcel.orderId === order.id &&
          parcel.method === "SHIP" &&
          Object.entries(parcel.quantities).some(
            ([line, qty]) =>
              qty >
              (parcel.received?.[line] ?? 0) +
                (parcel.inTransitRefunded?.[line] ?? 0),
          ),
      )
      .map((shipment) => ({
        shipment,
        remainingQty: Object.keys(shipment.quantities).reduce(
          (sum, line) => sum + shipmentPhysicalInTransitQty(shipment, line),
          0,
        ),
      }));
  }, [order, pools, shipments]);

  const lineCaps = useMemo(() => {
    if (!order) return {} as Record<string, ResolvedLineCap>;
    return computeOrderLineCaps(order, shipments, pools, afType, refundTarget);
  }, [order, shipments, pools, afType, refundTarget]);

  const canReturnRefund = pools
    ? poolSummary.totalPostReceiptAvailable > 0
    : totalReceivedQty > 0;

  const canIncludeFreight = useMemo(() => {
    if (!order || refundableFreightCents <= 0 || totalShippedQty > 0) {
      return false;
    }
    return order.lines.every((line) => {
      const rem = lineBudgetRemainingQty(order, line.lineId, line.quantity);
      const val = Math.floor(Number(afQtys[line.lineId] ?? "0") || 0);
      return (
        val === rem &&
        rem ===
          line.quantity - Number(order.refundBudget?.paidQty?.[line.lineId] ?? 0)
      );
    });
  }, [afQtys, order, refundableFreightCents, totalShippedQty]);

  useEffect(() => {
    setAfIncludeFreight(canIncludeFreight);
  }, [canIncludeFreight]);

  if (!order) return null;

  const applyClampedCaps = (nextType: AfterSalesType, nextTarget: string) => {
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
    setAfQtys((prev) =>
      clampAfterSalesQuantities(
        order.lines.map((line) => line.lineId),
        prev,
        numericCaps,
      ),
    );
  };

  const switchAfType = (nextType: AfterSalesType) => {
    if (nextType === "RETURN_REFUND" && !canReturnRefund) return;
    setAfType(nextType);
    setModalError("");
    applyClampedCaps(nextType, nextType === "RETURN_REFUND" ? "" : refundTarget);
  };

  const switchRefundTarget = (nextTarget: string) => {
    setRefundTarget(nextTarget);
    setModalError("");
    applyClampedCaps(afType, nextTarget);
  };

  const refreshPoolsAfterError = async () => {
    try {
      const fresh = await storefrontApi.loadAfterSalesPools(order.id);
      setPools(fresh);
      const freshSummary = summarizeOrderAfterSalesPools(fresh);
      let nextType: AfterSalesType = afType;
      if (nextType === "RETURN_REFUND" && freshSummary.totalPostReceiptAvailable <= 0) {
        nextType = "REFUND_ONLY";
        setAfType(nextType);
      }
      const freshParcelIds = new Set(
        listSelectableInTransitShipments(order.id, shipments, fresh).map(
          (item) => item.shipment.id,
        ),
      );
      let nextTarget = refundTarget;
      if (
        nextTarget &&
        nextTarget !== "PRE_RECEIPT" &&
        nextTarget !== "POST_RECEIPT" &&
        !freshParcelIds.has(nextTarget)
      ) {
        nextTarget = "";
        setRefundTarget("");
      }
      const freshCaps = computeOrderLineCaps(
        order,
        shipments,
        fresh,
        nextType,
        nextTarget,
      );
      const numericCaps: Record<string, number> = {};
      for (const line of order.lines) {
        numericCaps[line.lineId] = freshCaps[line.lineId]?.maxQty ?? 0;
      }
      setAfQtys((prev) =>
        clampAfterSalesQuantities(
          order.lines.map((line) => line.lineId),
          prev,
          numericCaps,
        ),
      );
    } catch {
      // Keep original submission error visible; user can still retry manually.
    }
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
    if (!afReason.trim()) {
      setModalError("请简要填写申请退款或售后的具体原因");
      return;
    }
    if (afFiles.length === 0) {
      setModalError("请至少上传 1 张现场问题实拍照片（最多 8 张）");
      return;
    }

    const quantities: Record<string, number> = {};
    for (const line of order.lines) {
      const cap = lineCaps[line.lineId];
      const maxAllowed = cap?.maxQty ?? 0;
      const raw = Math.floor(Number(afQtys[line.lineId] ?? "0") || 0);
      if (raw > 0 && cap?.blockedCode) {
        setModalError(
          translateStorefrontError({ code: cap.blockedCode }, "当前商品暂不可发起售后"),
        );
        return;
      }
      if (raw > 0 && afType === "REFUND_ONLY" && !refundTarget && cap?.needsPoolSelection) {
        setModalError("请选择本次退款对应已签收还是未签收商品");
        return;
      }
      if (raw > maxAllowed) {
        setModalError(
          `商品「${line.title}」最多可退 ${maxAllowed} 件，请调整数量`,
        );
        return;
      }
      if (raw > 0) {
        quantities[line.lineId] = raw;
      }
    }

    if (Object.keys(quantities).length === 0) {
      setModalError("请至少为一项商品填写大于 0 的售后数量");
      return;
    }

    setSubmitting(true);
    setModalError("");
    try {
      const uploaded = await Promise.all(
        afFiles.slice(0, 8).map((file) =>
          storefrontApi.uploadBuyerEvidence(file, "AFTERSALES"),
        ),
      );
      const evidenceIds = uploaded.map((u) => u.id);
      await storefrontApi.openAfterSales({
        orderId: order.id,
        type: afType,
        ...(afType === "REFUND_ONLY" && refundTarget
          ? refundTarget === "POST_RECEIPT" || refundTarget === "PRE_RECEIPT"
            ? { refundPool: refundTarget }
            : { refundPool: "PRE_RECEIPT", shipmentId: refundTarget }
          : {}),
        quantities,
        includeFreight: Boolean(canIncludeFreight && afIncludeFreight),
        reason: afReason.trim(),
        evidenceIds,
      });
      onNotify("售后申请已提交，等待卖家处理", "success");
      onClose();
      await onSubmitted();
    } catch (cause) {
      setModalError(translateStorefrontError(cause, "提交售后申请失败"));
      void refreshPoolsAfterError();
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
          <div className="sf-block-field">
            <span>选择服务类型 *</span>
            <div className="sf-af-type-radios" role="radiogroup">
              <button
                type="button"
                role="radio"
                aria-checked={afType === "REFUND_ONLY"}
                className={`sf-af-radio-card ${afType === "REFUND_ONLY" ? "is-selected" : ""}`}
                onClick={() => switchAfType("REFUND_ONLY")}
              >
                <b>仅退款</b>
                <small>未发货、少件破损或协商免退货退款</small>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={afType === "RETURN_REFUND"}
                disabled={!canReturnRefund}
                className={`sf-af-radio-card ${afType === "RETURN_REFUND" ? "is-selected" : ""} ${!canReturnRefund ? "is-disabled" : ""}`}
                onClick={() => switchAfType("RETURN_REFUND")}
              >
                <b>退货退款</b>
                <small>
                  {totalReceivedQty === 0
                    ? "包裹签收后可申请退货退款"
                    : !canReturnRefund
                      ? "已签收商品暂无剩余可退数量"
                      : "已签收商品寄回退货并退款"}
                </small>
              </button>
            </div>
          </div>

          {poolsLoading && (
            <div className="sf-inline-notice">
              正在核对各来源池剩余可退数量…
            </div>
          )}
          {poolsError && (
            <div className="sf-inline-alert">
              <span>{poolsError}</span>{" "}
              <button
                type="button"
                className="sf-btn sf-btn-ghost sf-btn-sm"
                onClick={() => setPoolsReloadTick((n) => n + 1)}
              >
                重新核对
              </button>
            </div>
          )}

          <div className="sf-block-field">
            <span>申请数量 *</span>
            {afType === "REFUND_ONLY" && totalShippedQty > 0 && (
              <label>
                退款对应的货物
                <select
                  value={refundTarget}
                  onChange={(event) => switchRefundTarget(event.target.value)}
                >
                  <option value="">自动识别唯一来源</option>
                  <option value="PRE_RECEIPT">
                    未签收商品
                    {pools ? `（可退 ${poolSummary.totalPreReceiptAvailable} 件）` : ""}
                  </option>
                  {totalReceivedQty > 0 &&
                    (!pools || poolSummary.totalPostReceiptAvailable > 0) && (
                      <option value="POST_RECEIPT">
                        已签收商品
                        {pools
                          ? `（可退 ${poolSummary.totalPostReceiptAvailable} 件）`
                          : ""}
                      </option>
                    )}
                  {selectableParcels.map(({ shipment: parcel, remainingQty }) => (
                    <option key={parcel.id} value={parcel.id}>
                      在途包裹 · {parcel.carrier} {parcel.trackingNo || parcel.id}
                      {pools ? `（可退 ${remainingQty} 件）` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {afType === "REFUND_ONLY" &&
              pools &&
              !refundTarget &&
              poolSummary.anyRequiresPoolSelection && (
                <small>
                  当前订单同时存在已签收与未签收可退商品，请在上方选择本次退款对应的货物来源
                </small>
              )}
            <div className="sf-af-lines-picker">
              {order.lines.map((line) => {
                const cap = lineCaps[line.lineId];
                const maxLineQty = cap?.maxQty ?? 0;
                return (
                  <div key={line.lineId} className="sf-af-line-pick">
                    <div className="sf-af-line-pick-title">
                      <b>{line.title}</b>
                      <small>{cap?.caption ?? `最多可退 ${maxLineQty}`}</small>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={maxLineQty}
                      disabled={poolsLoading || Boolean(poolsError) || maxLineQty <= 0}
                      value={afQtys[line.lineId] ?? "0"}
                      onChange={(e) =>
                        setAfQtys((prev) => ({
                          ...prev,
                          [line.lineId]: e.target.value,
                        }))
                      }
                      aria-label={`${line.title} 售后数量`}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {order.freightCents > 0 && (
            <div className="sf-af-freight-row">
              <label className="sf-af-freight-toggle">
                <input
                  type="checkbox"
                  checked={Boolean(canIncludeFreight && afIncludeFreight)}
                  disabled={!canIncludeFreight}
                  onChange={(e) => setAfIncludeFreight(e.target.checked)}
                />
                <span>
                  包含运费全额退（¥{formatYuan(refundableFreightCents)}）
                </span>
              </label>
              {!canIncludeFreight && (
                <small>整单未发货且全量退款时自动退还运费</small>
              )}
            </div>
          )}

          <label className="sf-block-field">
            <span>售后原因说明 *</span>
            <textarea
              rows={2}
              value={afReason}
              onChange={(e) => setAfReason(e.target.value)}
              placeholder="请说明商品问题或退款协商情况，便于卖家快速处理"
              required
            />
          </label>

          <div className="sf-block-field">
            <span>现场问题实拍图 *（必传，最多 8 张）</span>
            <MultiImageUploadGrid
              files={afFiles}
              maxCount={8}
              onFilesChange={(next) => {
                setAfFiles(next);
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
