import { useEffect, useMemo, useRef, useState } from "react";
import { ImageLightbox } from "../../../components/Overlays";
import { CopyId, Icon, shortCode } from "../../../components/ui";
import { resolveAfterSalesTimelineLabel } from "../../../domain/afterSalesTimeline";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import { formatMoneyFromCents } from "../../../domain/money";
import type { ToastMessage } from "../../../types";
import type { MerchantAfterSalesDetail } from "../api/merchantAfterSalesApi";
import type { MerchantStorefrontView } from "../api/merchantStoreApi";
import { SupplierDrawer, copyTextToClipboard } from "../shared";
import { AfterSalesActionForms } from "./AfterSalesActionForms";
import { AfterSalesEvidenceGallery } from "./AfterSalesEvidenceGallery";
import {
  STATE_META,
  formatReturnAddressSummary,
  formatTimelineNote,
  resolveAfterSalesStateMeta,
} from "./afterSalesModel";
import { useAfterSalesDrawerActions } from "./useAfterSalesDrawerActions";

export interface AfterSalesCaseDrawerProps {
  detail: MerchantAfterSalesDetail;
  storefront: MerchantStorefrontView | null;
  canReview: boolean;
  canRefundRequest: boolean;
  onMockMutate: (nextState: string, reasonText?: string) => void;
  onChanged: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

/** 商家端售后工单详情与处置抽屉 */
export function AfterSalesCaseDrawer({
  detail,
  storefront,
  canReview,
  canRefundRequest,
  onMockMutate,
  onChanged,
  onNotify,
  onClose,
}: AfterSalesCaseDrawerProps) {
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [copiedReturnAddr, setCopiedReturnAddr] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const actions = useAfterSalesDrawerActions({
    detail,
    canReview,
    canRefundRequest,
    onMockMutate,
    onChanged,
    onNotify,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const returnAddressSummary = useMemo(
    () => formatReturnAddressSummary(storefront),
    [storefront],
  );

  const handleCopyReturnAddress = async () => {
    if (!returnAddressSummary) return;
    const ok = await copyTextToClipboard(returnAddressSummary);
    if (ok) {
      setCopiedReturnAddr(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(
        () => setCopiedReturnAddr(false),
        1500,
      );
      onNotify("本店退货收件地址已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const meta = resolveAfterSalesStateMeta(detail.state);

  return (
    <SupplierDrawer
      title="售后工单详情"
      subtitle={`#${shortCode(detail.id)} · ${meta.label}`}
      dirty={actions.dirty}
      busy={actions.busyAction !== null}
      onClose={onClose}
      className="order-drawer aftersales-drawer"
    >
      <div className="order-drawer-scroll">
        <dl className="order-info-list">
          <div>
            <dt>关联订单</dt>
            <dd>
              <CopyId id={detail.orderId} />
            </dd>
          </div>
          <div>
            <dt>申请买家</dt>
            <dd>{detail.buyerDisplay || <CopyId id={detail.ownerId} />}</dd>
          </div>
          <div>
            <dt>售后类型</dt>
            <dd>{detail.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}</dd>
          </div>
          <div>
            <dt>涉及商品</dt>
            <dd>{detail.orderLinesSummary}</dd>
          </div>
          <div>
            <dt>申请退款金额</dt>
            <dd className="is-price">
              {formatMoneyFromCents(detail.totalRefundCents)}
              {detail.freightCents > 0
                ? `（含运费 ${formatMoneyFromCents(detail.freightCents)}）`
                : ""}
            </dd>
          </div>
          <div>
            <dt>当前状态</dt>
            <dd>
              <i className={`supplier-status-pill tone-${meta.tone}`}>
                {meta.label}
              </i>
            </dd>
          </div>
        </dl>

        <AfterSalesEvidenceGallery
          reason={detail.reason}
          evidenceIds={detail.evidenceIds}
          onZoom={setZoomUrl}
        />

        {detail.type === "RETURN_REFUND" && returnAddressSummary && (
          <div className="return-address-helper">
            <div>
              <span>本店默认退货收件地址</span>
              <b>{returnAddressSummary}</b>
            </div>
            <button
              type="button"
              className="copy-action-btn"
              onClick={() => void handleCopyReturnAddress()}
            >
              {copiedReturnAddr ? "已复制地址" : "复制退货地址"}
            </button>
          </div>
        )}

        {(detail.returnCarrier || detail.returnTracking) && (
          <>
            <div className="order-section-title">买家退货物流单号</div>
            <div className="merchant-reason-box">
              <b>
                {detail.returnCarrier} · {detail.returnTracking}
              </b>
            </div>
          </>
        )}

        <AfterSalesActionForms
          detail={detail}
          canReview={canReview}
          canRefundRequest={canRefundRequest}
          reviewNote={actions.reviewNote}
          inspectNote={actions.inspectNote}
          busyAction={actions.busyAction}
          onReviewNoteChange={actions.setReviewNote}
          onInspectNoteChange={actions.setInspectNote}
          onClearError={() => actions.setError("")}
          onReview={(approve, alsoRequestRefund) =>
            void actions.handleReview(approve, alsoRequestRefund)
          }
          onInspect={(decision) => void actions.handleInspect(decision)}
          onRefundRequest={() => void actions.handleRefundRequest()}
        />

        {detail.timeline.length > 0 && (
          <>
            <div className="order-section-title">处理进度时间线</div>
            <div className="merchant-timeline">
              {detail.timeline.map((entry, idx) => {
                const { actorLabel, actionLabel } =
                  resolveAfterSalesTimelineLabel(
                    entry.actorRole,
                    entry.action,
                    "merchant",
                    STATE_META[entry.targetState]?.label ?? "状态更新",
                  );
                return (
                  <div className="merchant-timeline-item" key={idx}>
                    <div>
                      <b>
                        [{actorLabel}] {actionLabel}
                      </b>
                      <small>
                        {formatShanghaiDateTime(entry.occurredAt, true)}
                      </small>
                    </div>
                    {entry.note && <p>{formatTimelineNote(entry.note)}</p>}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {actions.error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {actions.error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={actions.busyAction !== null}
          onClick={onClose}
        >
          关闭
        </button>
      </div>

      <ImageLightbox
        src={zoomUrl}
        alt="买家售后举证大图"
        onClose={() => setZoomUrl(null)}
      />
    </SupplierDrawer>
  );
}
