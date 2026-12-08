import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { InvoiceHistory } from "../../../components/InvoiceHistory";
import { QueryErrorBanner } from "../../../components/ui";
import {
  describeInvoiceSummary,
  formatBuyerInvoiceReason,
} from "../../../domain/invoicePresentation";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  formatYuan,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  orderRefundedCents,
  shortDocNo,
} from "../storefrontFormat";
import { SfIcon } from "../StorefrontIcons";
import { InlinePopconfirm } from "../StorefrontWidgets";
import type {
  BuyerOrder,
  InvoiceProfileItem,
  InvoiceRequestItem,
} from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import { BuyerInvoiceProfileForm } from "./BuyerInvoiceProfileForm";
import type { InvoiceModalTarget } from "./buyerCenterModels";

export function BuyerInvoicesTab({
  actionGateRef,
  profiles,
  invoices,
  ordersById,
  invoicesError,
  profilesError,
  onOpenInvoiceModal,
  onReload,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  profiles: InvoiceProfileItem[];
  invoices: InvoiceRequestItem[];
  ordersById: Map<string, BuyerOrder>;
  invoicesError: QueryErrorInfo | null;
  profilesError: QueryErrorInfo | null;
  onOpenInvoiceModal: (target: InvoiceModalTarget) => void;
  onReload: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [showProfileCreator, setShowProfileCreator] = useState(false);
  const [actionBusyId, setActionBusyId] = useState("");
  const tabMountedRef = useRef(true);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

  const handleDeleteInvoiceProfile = (profileId: string) =>
    actionGateRef.current.runExclusive(
      `deleteProfile:${profileId}`,
      async (epoch) => {
        try {
          await storefrontApi.deleteInvoiceProfile(profileId);
          if (!actionGateRef.current.isCurrent(epoch)) return;
          onNotify("开票抬头已删除", "info");
          await onReload();
        } catch (cause) {
          if (actionGateRef.current.isCurrent(epoch)) {
            onNotify(translateStorefrontError(cause), "warning");
          }
        }
      },
      (busy) => {
        if (!tabMountedRef.current) return;
        const busyId = `del_prof_${profileId}`;
        setActionBusyId((prev) =>
          busy ? busyId : prev === busyId ? "" : prev,
        );
      },
    );

  return (
    <section className="sf-center-panel">
      <div className="sf-panel-heading sf-panel-heading-flex">
        <div>
          <h2>我的发票</h2>
        </div>
        <button
          type="button"
          className="sf-btn sf-btn-primary sf-btn-sm"
          onClick={() => setShowProfileCreator((prev) => !prev)}
        >
          {showProfileCreator ? "收起新增表单" : "+ 新增开票抬头"}
        </button>
      </div>

      {(invoicesError || profilesError) && (
        <QueryErrorBanner
          error={invoicesError ?? profilesError}
          title="发票与开票抬头加载失败"
          onRetry={() => void onReload()}
        />
      )}

      {showProfileCreator && (
        <BuyerInvoiceProfileForm
          actionGateRef={actionGateRef}
          onSaved={async () => {
            if (tabMountedRef.current) setShowProfileCreator(false);
            await onReload();
          }}
          onNotify={onNotify}
        />
      )}

      <div className="sf-profile-grid">
        {profiles.map((prof) => (
          <div key={prof.id} className="sf-profile-card">
            <div>
              <div className="sf-profile-card-head">
                <b>{prof.title}</b>
                <span className="sf-tag sf-tag-neutral">
                  {prof.invoiceType === "SPECIAL" ? "增值税专票" : "电子普票"}
                </span>
              </div>
              {prof.taxId && <p>税号：{prof.taxId}</p>}
              {prof.email && <small>收票邮箱：{prof.email}</small>}
            </div>
            <InlinePopconfirm
              prompt="确认删除抬头？"
              disabled={actionBusyId === `del_prof_${prof.id}`}
              triggerClassName="sf-cart-del-btn"
              onConfirm={() => void handleDeleteInvoiceProfile(prof.id)}
            >
              <SfIcon name="trash" size={14} />
              删除
            </InlinePopconfirm>
          </div>
        ))}
        {profiles.length === 0 && !profilesError && !showProfileCreator && (
          <div className="sf-inline-notice">暂无开票抬头</div>
        )}
      </div>

      {invoices.length > 0 ? (
        <div className="sf-invoice-records">
          <h3>开票申请记录</h3>
          <div className="sf-quote-list">
            {invoices.map((inv) => {
              const st = invoiceStateLabelOf(inv.state);
              const linkedOrder = ordersById.get(inv.orderId) ?? null;
              const linkedRefunded = linkedOrder
                ? orderRefundedCents(linkedOrder)
                : 0;
              const linkedHeld = linkedOrder
                ? orderHeldRefundCents(linkedOrder)
                : 0;
              const linkedNetPaid = linkedOrder
                ? Math.max(0, linkedOrder.totalCents - linkedRefunded)
                : 0;
              const canResubmitRedFlushed =
                inv.state === "RED_FLUSHED" &&
                !inv.redAmountVerificationRequired &&
                Boolean(linkedOrder) &&
                linkedNetPaid > 0 &&
                linkedHeld === 0;
              const stateText = inv.redAmountVerificationRequired
                ? "红冲金额待核"
                : inv.state === "RED_FLUSHED"
                  ? canResubmitRedFlushed
                    ? `已红冲 · 可开 ¥${formatYuan(linkedNetPaid)}`
                    : linkedOrder && linkedNetPaid > 0 && linkedHeld > 0
                      ? "已红冲 · 售后完结后可重开"
                      : "已红冲"
                  : st.label;

              const docSummary = describeInvoiceSummary(inv);
              const buyerRejectReason = formatBuyerInvoiceReason(
                inv.rejectReason,
              );
              const issuedEvidenceId =
                inv.state === "ISSUED" ? inv.evidenceId : undefined;

              return (
                <div key={inv.id} className="sf-profile-card sf-inv-record-card">
                  <div className="sf-inv-record-top">
                    <div className="sf-inv-record-main">
                      <b>
                        {inv.title} · ¥{formatYuan(inv.amountCents)}
                      </b>
                      <p>
                        关联订单 {shortDocNo(inv.orderId)} · {stateText}
                        {docSummary.currentBlueInvoiceNo
                          ? ` · ${docSummary.currentBlueLabel} ${docSummary.currentBlueInvoiceNo}`
                          : ""}
                        {!docSummary.isHistoricalRedFlush &&
                        docSummary.buyerRedFlushSummary
                          ? ` · ${docSummary.buyerRedFlushSummary}`
                          : ""}
                      </p>
                      {docSummary.isHistoricalRedFlush &&
                        docSummary.buyerRedFlushSummary && (
                          <small className="sf-inv-history-note">
                            {docSummary.buyerRedFlushSummary}
                          </small>
                        )}
                      {buyerRejectReason && (
                        <small className="sf-cart-line-warn">
                          驳回说明：{buyerRejectReason}
                        </small>
                      )}
                      {docSummary.buyerRedFlushReason && (
                        <small
                          className={
                            docSummary.isHistoricalRedFlush
                              ? "sf-inv-history-note"
                              : "sf-inv-redflush-note"
                          }
                        >
                          {docSummary.redFlushReasonLabel}：
                          {docSummary.buyerRedFlushReason}
                        </small>
                      )}
                    </div>
                    <div className="sf-inv-record-actions">
                      {issuedEvidenceId && (
                        <button
                          type="button"
                          className="sf-btn sf-btn-outline sf-btn-sm"
                          onClick={() =>
                            void storefrontApi.downloadEvidenceFile(
                              issuedEvidenceId,
                              `电子发票-${inv.invoiceNo || shortDocNo(inv.orderId)}.pdf`,
                            )
                          }
                        >
                          下载发票 PDF
                        </button>
                      )}
                      {canResubmitRedFlushed && linkedOrder && (
                        <button
                          type="button"
                          className="sf-btn sf-btn-primary sf-btn-sm"
                          onClick={() =>
                            onOpenInvoiceModal({
                              order: linkedOrder,
                              existingInvoice: inv,
                            })
                          }
                        >
                          重新开票
                        </button>
                      )}
                      {inv.state === "REJECTED" && linkedOrder && (
                        <button
                          type="button"
                          className="sf-btn sf-btn-outline sf-btn-sm"
                          onClick={() =>
                            onOpenInvoiceModal({
                              order: linkedOrder,
                              existingInvoice: inv,
                            })
                          }
                        >
                          重新申请开票
                        </button>
                      )}
                    </div>
                  </div>
                  {(inv.invoiceNo ||
                    inv.redFlushInvoiceNo ||
                    Boolean(inv.history?.length)) && (
                    <InvoiceHistory
                      key={inv.id + ":" + inv.version}
                      load={() => storefrontApi.loadInvoiceDetail(inv.id)}
                      download={(id, number) =>
                        storefrontApi.downloadEvidenceFile(id, number + ".pdf")
                      }
                      currentState={inv.state}
                      currentInvoiceNo={inv.invoiceNo}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : !invoicesError ? (
        <div className="sf-invoice-records">
          <h3>开票申请记录</h3>
          <div className="sf-inline-notice">暂无开票记录</div>
        </div>
      ) : null}
    </section>
  );
}
