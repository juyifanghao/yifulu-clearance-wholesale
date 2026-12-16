import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  summarizeOrderAfterSalesPools,
  type AfterSalesType,
  type ResolvedLineCap,
} from "../../domain/afterSalesPoolCap";
import { AfterSalesPoolsSection } from "./aftersales/AfterSalesPoolsSection";
import {
  INITIAL_AFTERSALES_DRAFT,
  afterSalesDraftReducer,
  buildPartialAssetReturnOpenPayload,
  computeCanIncludeFreight,
  computeOrderLineCaps,
  computeSelectableParcels,
  extractClearanceTakeAllContext,
  lineBudgetRemainingCents,
  lineBudgetRemainingQty,
  validateAfterSalesLines,
  validateCompensationLineAmounts,
  validatePartialAssetReturnClaims,
} from "./aftersales/afterSalesOpenModel";
import { useAfterSalesPools } from "./aftersales/useAfterSalesPools";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST,
  SF_BTN_PRIMARY,
  SF_TEXTAREA,
  StorefrontDialog,
} from "./StorefrontPrimitives";
import { MultiImageUploadGrid } from "./StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { shortDocNo } from "./storefrontFormat";
import type { BuyerOrder, BuyerShipment } from "./storefrontTypes";

export { lineBudgetRemainingQty };

export function AfterSalesOpenModal({
  userId,
  order,
  shipments,
  onClose,
  onSubmitted,
  onNotify,
}: {
  userId?: string | null;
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
  const uploadedEvidenceRef = useRef<WeakMap<File, string>>(new WeakMap());

  const {
    pools,
    poolsLoading,
    poolsError,
    reloadPools,
    refreshPoolsAfterError,
  } = useAfterSalesPools(userId, order, shipments, dispatchDraft);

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
    uploadedEvidenceRef.current = new WeakMap();
    dispatchDraft({ type: "RESET_ORDER", order });
  }, [order]);

  useEffect(() => {
    if (!submitting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [submitting]);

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

  const canNegotiatedCompensation = useMemo(() => {
    if (!order || totalShippedQty <= 0) return false;
    return order.lines.some(
      (line) =>
        Number(order.shipped?.[line.lineId] ?? 0) > 0 &&
        lineBudgetRemainingQty(order, line.lineId, line.quantity) > 0 &&
        lineBudgetRemainingCents(order, line.lineId, line.goodsCents) > 0,
    );
  }, [order, totalShippedQty]);

  const clearanceTakeAll = useMemo(
    () => extractClearanceTakeAllContext(order),
    [order],
  );

  const isAmountBasedMode =
    draft.resolutionMode === "NEGOTIATED_COMPENSATION" ||
    draft.resolutionMode === "PARTIAL_ASSET_RETURN";

  const canIncludeFreight = useMemo(
    () =>
      isAmountBasedMode
        ? false
        : computeCanIncludeFreight(
            order,
            draft.afQtys,
            refundableFreightCents,
            totalShippedQty,
          ),
    [
      draft.afQtys,
      isAmountBasedMode,
      order,
      refundableFreightCents,
      totalShippedQty,
    ],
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

  const safeClose = () => {
    if (!submitting) onClose();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const isCompensation = draft.resolutionMode === "NEGOTIATED_COMPENSATION";
    const isPartialAssetReturn =
      draft.resolutionMode === "PARTIAL_ASSET_RETURN";
    const isAmountBased = isCompensation || isPartialAssetReturn;
    if (!isAmountBased && poolsLoading) {
      setModalError("正在核对各来源池可退上限，请稍候");
      return;
    }
    if (!isAmountBased && (poolsError || !pools)) {
      setModalError(poolsError || "尚未获取到最新可退上限，请先重新核对");
      return;
    }
    const trimmedReason = draft.afReason.trim();
    if (!trimmedReason) {
      setModalError("请简要填写申请退款或售后的具体原因");
      return;
    }
    if (trimmedReason.length > 1000) {
      setModalError("售后原因说明最多 1000 个字符，请精简后再提交");
      return;
    }
    if (draft.afFiles.length === 0) {
      setModalError("请至少上传 1 张现场问题实拍照片（最多 8 张）");
      return;
    }

    const validatedPartialReturn = isPartialAssetReturn
      ? validatePartialAssetReturnClaims(order, draft.assetClaims, trimmedReason)
      : null;
    if (validatedPartialReturn && !validatedPartialReturn.ok) {
      setModalError(validatedPartialReturn.error);
      return;
    }

    const validatedCompensation = isCompensation
      ? validateCompensationLineAmounts(order, draft.afAmountsYuan)
      : null;
    if (validatedCompensation && !validatedCompensation.ok) {
      setModalError(validatedCompensation.error);
      return;
    }
    const validated = isAmountBased
      ? null
      : validateAfterSalesLines(
          order,
          lineCaps,
          draft.afQtys,
          draft.afType,
          draft.refundTarget,
        );
    if (validated && !validated.ok) {
      setModalError(validated.error);
      return;
    }

    setSubmitting(true);
    setModalError("");
    try {
      const evidenceIds = await Promise.all(
        draft.afFiles.slice(0, 8).map(async (file) => {
          const cachedId = uploadedEvidenceRef.current.get(file);
          if (cachedId) return cachedId;
          const uploaded = await storefrontApi.uploadBuyerEvidence(
            file,
            "AFTERSALES",
          );
          uploadedEvidenceRef.current.set(file, uploaded.id);
          return uploaded.id;
        }),
      );
      if (isPartialAssetReturn) {
        const built = buildPartialAssetReturnOpenPayload({
          order,
          claims: draft.assetClaims,
          reason: trimmedReason,
          evidenceIds,
        });
        if (!built.ok) {
          setModalError(built.error);
          return;
        }
        await storefrontApi.openAfterSales(built.payload);
      } else if (isCompensation && validatedCompensation?.ok) {
        await storefrontApi.openAfterSales({
          orderId: order.id,
          type: "REFUND_ONLY",
          resolutionMode: "NEGOTIATED_COMPENSATION",
          requestedLineAmountsCents:
            validatedCompensation.requestedLineAmountsCents,
          includeFreight: false,
          reason: trimmedReason,
          evidenceIds,
        });
      } else if (validated?.ok) {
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
          reason: trimmedReason,
          evidenceIds,
        });
      }
      onNotify("售后申请已提交，等待卖家处理", "success");
      onClose();
      await onSubmitted();
    } catch (cause) {
      setModalError(translateStorefrontError(cause, "提交售后申请失败"));
      if (!isAmountBased) {
        void refreshPoolsAfterError(draft.afType, draft.refundTarget);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <StorefrontDialog
      open
      onClose={safeClose}
      ariaLabel="申请售后服务"
      title={`申请售后服务（订单 ${shortDocNo(order.id)}）`}
      closeLabel="关闭售后窗口"
      maxWidthClass="max-w-xl"
      disableDismiss={submitting}
    >
      <form
        noValidate
        className="space-y-4 overflow-y-auto p-5"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <AfterSalesPoolsSection
          order={order}
          resolutionMode={draft.resolutionMode}
          canNegotiatedCompensation={canNegotiatedCompensation}
          isTakeAllClearance={clearanceTakeAll.isTakeAllClearance}
          canPartialAssetReturn={clearanceTakeAll.canPartialAssetReturn}
          clearanceAssets={clearanceTakeAll.assets}
          clearanceRemainingCents={clearanceTakeAll.totalRemainingCents}
          assetClaims={draft.assetClaims}
          afType={draft.afType}
          refundTarget={draft.refundTarget}
          afQtys={draft.afQtys}
          afAmountsYuan={draft.afAmountsYuan}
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
          onSwitchResolutionMode={(mode) => {
            if (modalError) setModalError("");
            dispatchDraft({ type: "SET_RESOLUTION_MODE", mode, order });
          }}
          onSwitchType={switchAfType}
          onSwitchTarget={switchRefundTarget}
          onReloadPools={reloadPools}
          onLineQtyChange={(lineId, value) => {
            if (modalError) setModalError("");
            dispatchDraft({ type: "SET_LINE_QTY", lineId, value });
          }}
          onLineAmountYuanChange={(lineId, value) => {
            if (modalError) setModalError("");
            dispatchDraft({ type: "SET_LINE_AMOUNT_YUAN", lineId, value });
          }}
          onAddAssetClaim={() => {
            if (modalError) setModalError("");
            dispatchDraft({ type: "ADD_ASSET_CLAIM", order });
          }}
          onRemoveAssetClaim={(claimId) => {
            if (modalError) setModalError("");
            dispatchDraft({ type: "REMOVE_ASSET_CLAIM", claimId });
          }}
          onUpdateAssetClaim={(claimId, patch) => {
            if (modalError) setModalError("");
            dispatchDraft({ type: "UPDATE_ASSET_CLAIM", claimId, patch });
          }}
          onIncludeFreightChange={(value) =>
            dispatchDraft({ type: "SET_INCLUDE_FREIGHT", value })
          }
        />

        <label className="block space-y-1">
          <span className="text-dense font-bold text-ink-storefront">
            售后原因说明 *
          </span>
          <textarea
            rows={2}
            maxLength={1000}
            value={draft.afReason}
            onChange={(e) => {
              if (modalError) setModalError("");
              dispatchDraft({ type: "SET_REASON", value: e.target.value });
            }}
            className={SF_TEXTAREA}
            placeholder="请说明商品问题或退款协商情况，便于卖家快速处理（最多 1000 字）"
            required
          />
        </label>

        <div className="space-y-1.5">
          <span className="block text-dense font-bold text-ink-storefront">
            现场问题实拍图 *（必传，最多 8 张）
          </span>
          <MultiImageUploadGrid
            files={draft.afFiles}
            maxCount={8}
            onFilesChange={(next) => {
              dispatchDraft({ type: "SET_FILES", files: next });
              setModalError("");
            }}
          />
        </div>

        {modalError && <div className={SF_ALERT_ERROR}>{modalError}</div>}

        <div className="flex justify-end gap-2.5 border-t border-line pt-3.5">
          <button
            type="button"
            className={SF_BTN_GHOST}
            disabled={submitting}
            onClick={safeClose}
          >
            取消
          </button>
          <button
            type="submit"
            className={SF_BTN_PRIMARY}
            disabled={
              submitting ||
              (!isAmountBasedMode &&
                (poolsLoading || Boolean(poolsError) || !pools))
            }
          >
            {submitting ? "正在上传并提交…" : "提交售后申请"}
          </button>
        </div>
      </form>
    </StorefrontDialog>
  );
}
