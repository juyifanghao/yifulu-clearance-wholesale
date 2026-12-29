import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Trash2 } from "lucide-react";
import { InvoiceHistory } from "../../../components/InvoiceHistory";
import { QueryErrorBanner } from "../../../components/ui/LayoutPrimitives";
import {
  describeInvoiceSummary,
  formatBuyerInvoiceReason,
} from "../../../domain/invoicePresentation";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  computeBuyerOrderInvoiceableCents,
  formatYuan,
  invoiceIssuerModeLabelOf,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  shortDocNo,
} from "../storefrontFormat";
import type { InvoiceProfileItem, InvoiceRequestItem } from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import { BuyerInvoiceProfileForm } from "./BuyerInvoiceProfileForm";
import {
  storefrontToneBadgeClass,
  type InvoiceModalTarget,
} from "./buyerCenterModels";

export function BuyerInvoicesTab({
  actionGateRef,
  profiles,
  invoices,
  invoicesError,
  profilesError,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onOpenInvoiceModal,
  onReload,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  profiles: InvoiceProfileItem[];
  invoices: InvoiceRequestItem[];
  invoicesError: QueryErrorInfo | null;
  profilesError: QueryErrorInfo | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onOpenInvoiceModal: (target: InvoiceModalTarget) => void;
  onReload: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [showProfileCreator, setShowProfileCreator] = useState(false);
  const [editingProfile, setEditingProfile] =
    useState<InvoiceProfileItem | null>(null);
  const [actionBusyId, setActionBusyId] = useState("");
  const [downloadingEvidenceIds, setDownloadingEvidenceIds] = useState<
    Record<string, boolean>
  >({});
  const downloadingEvidenceRef = useRef<Set<string>>(new Set());
  const tabMountedRef = useRef(true);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

  const runExclusiveEvidenceDownload = async (
    evidenceId: string,
    filename: string,
    rethrowError: boolean,
  ) => {
    if (!evidenceId || downloadingEvidenceRef.current.has(evidenceId)) return;
    downloadingEvidenceRef.current.add(evidenceId);
    if (tabMountedRef.current) {
      setDownloadingEvidenceIds((prev) => ({ ...prev, [evidenceId]: true }));
    }
    try {
      await storefrontApi.downloadEvidenceFile(evidenceId, filename);
    } catch (cause) {
      if (rethrowError) {
        throw new Error(
          translateStorefrontError(cause, "电子发票下载失败，请稍后重试"),
        );
      }
      onNotify(
        translateStorefrontError(cause, "电子发票下载失败，请稍后重试"),
        "warning",
      );
    } finally {
      downloadingEvidenceRef.current.delete(evidenceId);
      if (tabMountedRef.current) {
        setDownloadingEvidenceIds((prev) => {
          if (!prev[evidenceId]) return prev;
          const next = { ...prev };
          delete next[evidenceId];
          return next;
        });
      }
    }
  };

  const handleDownloadInvoicePdf = (evidenceId: string, filename: string) =>
    runExclusiveEvidenceDownload(evidenceId, filename, false);

  const handleDeleteInvoiceProfile = (profileId: string) =>
    actionGateRef.current.runExclusive(
      `deleteProfile:${profileId}`,
      async (epoch) => {
        try {
          await storefrontApi.deleteInvoiceProfile(profileId);
          if (!actionGateRef.current.isCurrent(epoch)) return;
          if (tabMountedRef.current && editingProfile?.id === profileId) {
            setEditingProfile(null);
            setShowProfileCreator(false);
          }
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
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-card">
        <h2 className="m-0 text-base font-bold text-ink-storefront">
          我的发票
        </h2>
        <button
          type="button"
          className={SF_BTN_PRIMARY_SM}
          onClick={() => {
            if (showProfileCreator && !editingProfile) {
              setShowProfileCreator(false);
            } else {
              setEditingProfile(null);
              setShowProfileCreator(true);
            }
          }}
        >
          {showProfileCreator && !editingProfile
            ? "收起新增表单"
            : "+ 新增开票抬头"}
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
          key={editingProfile?.id ?? "new"}
          actionGateRef={actionGateRef}
          initialProfile={editingProfile}
          onCancel={() => {
            setShowProfileCreator(false);
            setEditingProfile(null);
          }}
          onSaved={async () => {
            if (tabMountedRef.current) {
              setShowProfileCreator(false);
              setEditingProfile(null);
            }
            await onReload();
          }}
          onNotify={onNotify}
        />
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {profiles.map((prof) => (
          <div
            key={prof.id}
            className="flex items-start justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <b className="truncate text-console font-bold text-ink-storefront">
                  {prof.title}
                </b>
                <span className="rounded bg-canvas-storefront px-2 py-0.5 text-2xs font-semibold text-ink-secondary">
                  {prof.invoiceType === "SPECIAL" ? "增值税专票" : "电子普票"}
                </span>
              </div>
              {prof.taxId && (
                <p className="font-mono text-dense text-ink-secondary">
                  税号：{prof.taxId}
                </p>
              )}
              {prof.email && (
                <small className="block text-caption text-ink-muted">
                  收票邮箱：{prof.email}
                </small>
              )}
              {prof.invoiceType === "SPECIAL" &&
                (prof.bankName || prof.bankAccount) && (
                  <small className="block break-all text-caption text-ink-muted">
                    开户行：{prof.bankName || "—"}
                    {prof.bankAccount ? ` · 账号：${prof.bankAccount}` : ""}
                  </small>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                className={SF_BTN_GHOST_SM}
                onClick={() => {
                  setEditingProfile(prof);
                  setShowProfileCreator(true);
                }}
              >
                编辑
              </button>
              <InlinePopconfirm
                prompt="确认删除抬头？"
                disabled={actionBusyId === `del_prof_${prof.id}`}
                triggerClassName="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-caption font-medium text-ink-muted transition-colors hover:bg-status-danger-soft hover:text-status-danger disabled:opacity-40"
                onConfirm={() => void handleDeleteInvoiceProfile(prof.id)}
              >
                <Trash2 size={13} />
                删除
              </InlinePopconfirm>
            </div>
          </div>
        ))}
        {profiles.length === 0 && !profilesError && !showProfileCreator && (
          <div className={`${SF_STATE_BOX} md:col-span-2`}>
            <h3 className="text-base font-bold text-ink-storefront">
              暂无常用开票抬头
            </h3>
            <p className="max-w-md text-dense text-ink-muted">
              预先维护企业税号或专票开户行信息，订单结算后可一键申请开票
            </p>
            <button
              type="button"
              className={SF_BTN_PRIMARY_SM}
              onClick={() => {
                setEditingProfile(null);
                setShowProfileCreator(true);
              }}
            >
              + 新增开票抬头
            </button>
          </div>
        )}
      </div>

      {invoices.length > 0 ? (
        <div className="space-y-3">
          <h3 className="px-1 text-console font-bold text-ink-storefront">
            开票申请记录
          </h3>
          <div className="space-y-3">
            {invoices.map((inv) => {
              const st = invoiceStateLabelOf(inv.state, inv.issuerMode);
              const issuerBadge = invoiceIssuerModeLabelOf(inv.issuerMode);
              const linkedOrder = inv._order ?? null;
              const linkedShopTaxPolicy =
                linkedOrder?.taxPolicySnapshot ?? inv._taxPolicy ?? undefined;
              const linkedHeld = linkedOrder
                ? orderHeldRefundCents(linkedOrder)
                : 0;
              const linkedInvoiceable = linkedOrder
                ? computeBuyerOrderInvoiceableCents(
                    linkedOrder,
                    linkedShopTaxPolicy,
                  )
                : {
                    invoiceableCents: 0,
                    freightExcluded: false,
                    unrefundedFreightCents: 0,
                  };
              const linkedNetPaid = linkedInvoiceable.invoiceableCents;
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
                    ? `已红冲 · 可开 ¥${formatYuan(linkedNetPaid)}${linkedInvoiceable.freightExcluded ? "（不含运费）" : ""}`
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
              const redFlushEvidenceId =
                inv.state === "RED_FLUSHED" && inv.redFlushEvidenceId
                  ? inv.redFlushEvidenceId
                  : undefined;

              return (
                <div
                  key={inv.id}
                  className="space-y-2.5 rounded-2xl border border-line bg-surface p-4 shadow-card"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="text-console font-bold text-ink-storefront">
                          {inv.title} ·{" "}
                          <span className="text-brand-storefront tabular-nums">
                            ¥{formatYuan(inv.amountCents)}
                          </span>
                        </b>
                        <span
                          className={storefrontToneBadgeClass(issuerBadge.tone)}
                        >
                          {issuerBadge.label}
                        </span>
                        <span
                          className={storefrontToneBadgeClass(
                            canResubmitRedFlushed ? "orange" : st.tone,
                          )}
                        >
                          {stateText}
                        </span>
                      </div>
                      <p className="text-dense text-ink-secondary">
                        {inv._shopName?.trim() ? `${inv._shopName.trim()} · ` : ""}
                        关联订单{" "}
                        <span className="font-mono">
                          {shortDocNo(inv.orderId)}
                        </span>{" "}
                        · {stateText}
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
                          <small className="block text-caption text-ink-muted">
                            {docSummary.buyerRedFlushSummary}
                          </small>
                        )}
                      {buyerRejectReason && (
                        <small className="block text-caption font-medium text-status-danger">
                          驳回说明：{buyerRejectReason}
                        </small>
                      )}
                      {docSummary.buyerRedFlushReason && (
                        <small
                          className={`block text-caption ${
                            docSummary.isHistoricalRedFlush
                              ? "text-ink-muted"
                              : "font-medium text-status-warning-ink"
                          }`}
                        >
                          {docSummary.redFlushReasonLabel}：
                          {docSummary.buyerRedFlushReason}
                        </small>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {issuedEvidenceId && (
                        <button
                          type="button"
                          className={SF_BTN_OUTLINE_SM}
                          disabled={Boolean(
                            downloadingEvidenceIds[issuedEvidenceId],
                          )}
                          onClick={() =>
                            void handleDownloadInvoicePdf(
                              issuedEvidenceId,
                              `电子发票-${inv.invoiceNo || shortDocNo(inv.orderId)}.pdf`,
                            )
                          }
                        >
                          {downloadingEvidenceIds[issuedEvidenceId]
                            ? "下载中…"
                            : "下载发票 PDF"}
                        </button>
                      )}
                      {redFlushEvidenceId && (
                        <button
                          type="button"
                          className={SF_BTN_OUTLINE_SM}
                          disabled={Boolean(
                            downloadingEvidenceIds[redFlushEvidenceId],
                          )}
                          onClick={() =>
                            void handleDownloadInvoicePdf(
                              redFlushEvidenceId,
                              `红字发票-${inv.redFlushInvoiceNo || inv.orderId}.pdf`,
                            )
                          }
                        >
                          {downloadingEvidenceIds[redFlushEvidenceId]
                            ? "下载中…"
                            : "下载红字发票"}
                        </button>
                      )}
                      {canResubmitRedFlushed && linkedOrder && (
                        <button
                          type="button"
                          className={SF_BTN_PRIMARY_SM}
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
                          className={SF_BTN_OUTLINE_SM}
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
                      key={`${inv.id}:${inv.version}`}
                      variant="storefront"
                      load={() => storefrontApi.loadInvoiceDetail(inv.id)}
                      download={(id, number) =>
                        runExclusiveEvidenceDownload(id, `${number}.pdf`, true)
                      }
                      currentState={inv.state}
                      currentInvoiceNo={inv.invoiceNo}
                    />
                  )}
                </div>
              );
            })}
            {hasMore && onLoadMore && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  className={SF_BTN_OUTLINE_SM}
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore ? "正在加载更多…" : "加载更多开票记录"}
                </button>
              </div>
            )}
          </div>
        </div>
      ) : !invoicesError ? (
        <div className="space-y-2">
          <h3 className="px-1 text-console font-bold text-ink-storefront">
            开票申请记录
          </h3>
          <div className={SF_STATE_BOX}>
            <h4 className="text-base font-bold text-ink-storefront">
              暂无开票申请记录
            </h4>
            <p className="max-w-md text-dense text-ink-muted">
              订单确认收货或支付完成后，可在「我的订单」发起电子普票或增值税专票申请
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
