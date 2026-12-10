import { useEffect, useState, type FormEvent } from "react";
import { formatBuyerInvoiceReason } from "../../domain/invoicePresentation";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST,
  SF_BTN_PRIMARY,
  SF_INPUT,
  SF_SELECT,
  StorefrontDialog,
} from "./StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  formatYuan,
  orderRefundedCents,
  shortDocNo,
} from "./storefrontFormat";
import type {
  BuyerOrder,
  InvoiceProfileItem,
  InvoiceRequestItem,
} from "./storefrontTypes";

export { TrackingDetailModal } from "./TrackingDetailModal";

interface InvoiceProfileDraft {
  invoiceType: "NORMAL" | "SPECIAL";
  buyerKind: "ENTERPRISE" | "PERSONAL";
  title: string;
  taxId: string;
  email: string;
  bankName: string;
  bankAccount: string;
  registerAddress: string;
  registerPhone: string;
}

const INITIAL_INVOICE_DRAFT: InvoiceProfileDraft = {
  invoiceType: "NORMAL",
  buyerKind: "ENTERPRISE",
  title: "",
  taxId: "",
  email: "",
  bankName: "",
  bankAccount: "",
  registerAddress: "",
  registerPhone: "",
};

function draftFromExistingInvoice(inv: InvoiceRequestItem): InvoiceProfileDraft {
  return {
    invoiceType: inv.invoiceType === "SPECIAL" ? "SPECIAL" : "NORMAL",
    buyerKind: inv.buyerKind === "PERSONAL" ? "PERSONAL" : "ENTERPRISE",
    title: inv.title || "",
    taxId: inv.taxId || "",
    email: inv.email || "",
    bankName: inv.bankName || "",
    bankAccount: inv.bankAccount || "",
    registerAddress: inv.registerAddress || "",
    registerPhone: inv.registerPhone || "",
  };
}

export function InvoiceRequestModal({
  order,
  existingInvoice = null,
  profiles,
  onClose,
  onSubmitted,
  onNotify,
}: {
  order: BuyerOrder | null;
  existingInvoice?: InvoiceRequestItem | null;
  profiles: InvoiceProfileItem[];
  onClose: () => void;
  onSubmitted: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [selectedProfileId, setSelectedProfileId] = useState("NEW");
  const [draft, setDraft] = useState<InvoiceProfileDraft>(
    INITIAL_INVOICE_DRAFT,
  );
  const [modalError, setModalError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const patchDraft = <K extends keyof InvoiceProfileDraft>(
    field: K,
    value: InvoiceProfileDraft[K],
  ) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
  };

  useEffect(() => {
    if (!order) return;
    setModalError("");
    const matchedProfile = existingInvoice
      ? profiles.find(
          (p) =>
            p.title === existingInvoice.title &&
            p.invoiceType === existingInvoice.invoiceType,
        )
      : undefined;
    if (matchedProfile) {
      setSelectedProfileId(matchedProfile.id);
    } else if (existingInvoice) {
      setSelectedProfileId("NEW");
      setDraft(draftFromExistingInvoice(existingInvoice));
    } else {
      setSelectedProfileId(profiles.length > 0 ? profiles[0].id : "NEW");
      setDraft(INITIAL_INVOICE_DRAFT);
    }
  }, [order, existingInvoice, profiles]);

  if (!order) return null;

  const refundedCents = orderRefundedCents(order);
  const invoiceableCents = Math.max(0, order.totalCents - refundedCents);
  const isRedFlushedResubmit = existingInvoice?.state === "RED_FLUSHED";
  const isRejectedResubmit = existingInvoice?.state === "REJECTED";

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setModalError("");
    try {
      if (selectedProfileId !== "NEW") {
        await storefrontApi.requestInvoice({
          orderId: order.id,
          profileId: selectedProfileId,
        });
      } else {
        const savedProfile = await storefrontApi.saveInvoiceProfile({
          invoiceType: draft.invoiceType,
          buyerKind:
            draft.invoiceType === "SPECIAL" ? "ENTERPRISE" : draft.buyerKind,
          title: draft.title.trim(),
          taxId: draft.taxId.trim(),
          email: draft.email.trim(),
          bankName: draft.bankName.trim(),
          bankAccount: draft.bankAccount.trim(),
          registerAddress: draft.registerAddress.trim(),
          registerPhone: draft.registerPhone.trim(),
        });
        await storefrontApi.requestInvoice({
          orderId: order.id,
          profileId: savedProfile.id,
        });
      }
      onNotify(
        isRedFlushedResubmit
          ? "已重新提交开票申请，开具后可下载新票"
          : "电子发票申请已提交，开具后可直接下载 PDF",
        "success",
      );
      onClose();
      await onSubmitted();
    } catch (cause) {
      setModalError(translateStorefrontError(cause, "提交开票申请失败"));
    } finally {
      setSubmitting(false);
    }
  };

  const buyerRedFlushReason = formatBuyerInvoiceReason(
    existingInvoice?.redFlushReason,
  );

  const modalTitle = isRedFlushedResubmit
    ? `重新申请开票（订单 ${shortDocNo(order.id)}）`
    : isRejectedResubmit
      ? `重新申请电子发票（订单 ${shortDocNo(order.id)}）`
      : `申请电子发票（订单 ${shortDocNo(order.id)}）`;

  return (
    <StorefrontDialog
      open
      onClose={onClose}
      ariaLabel={modalTitle}
      title={modalTitle}
      closeLabel="关闭开票窗口"
      maxWidthClass="max-w-lg"
      disableDismiss={submitting}
    >
      <form
        className="space-y-3.5 overflow-y-auto p-5"
        onSubmit={(e) => void handleSubmit(e)}
      >
        {isRedFlushedResubmit || refundedCents > 0 ? (
          <div className="space-y-1.5 rounded-xl border border-brand-storefront-border bg-brand-storefront-soft/60 p-3.5 text-dense">
            <div className="flex items-center justify-between text-ink-secondary">
              <span>原订单金额</span>
              <b className="tabular-nums">¥{formatYuan(order.totalCents)}</b>
            </div>
            {refundedCents > 0 && (
              <div className="flex items-center justify-between text-ink-secondary">
                <span>已退款金额</span>
                <b className="tabular-nums">- ¥{formatYuan(refundedCents)}</b>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-brand-storefront-border pt-1.5 font-bold text-ink-storefront">
              <span>可开票金额</span>
              <strong className="text-brand-storefront tabular-nums">
                ¥{formatYuan(invoiceableCents)}
              </strong>
            </div>
            {existingInvoice?.invoiceNo && (
              <small className="block pt-0.5 text-caption text-ink-muted">
                原发票号 {existingInvoice.invoiceNo} 已红冲
                {existingInvoice.redFlushInvoiceNo
                  ? `（红字票号 ${existingInvoice.redFlushInvoiceNo}）`
                  : ""}
                {buyerRedFlushReason ? ` · ${buyerRedFlushReason}` : ""}
              </small>
            )}
          </div>
        ) : (
          <p className="text-console text-ink-secondary">
            可开票金额：
            <b className="font-bold text-brand-storefront tabular-nums">
              ¥{formatYuan(invoiceableCents)}
            </b>
          </p>
        )}

        {profiles.length > 0 && (
          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              选择开票抬头
            </span>
            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className={SF_SELECT}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}（{p.invoiceType === "SPECIAL" ? "专票" : "普票"}）
                </option>
              ))}
              <option value="NEW">+ 新建并使用新抬头</option>
            </select>
          </label>
        )}

        {selectedProfileId === "NEW" && (
          <div className="space-y-3 rounded-xl border border-line bg-canvas-subtle p-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  发票类型
                </span>
                <select
                  value={draft.invoiceType}
                  onChange={(e) =>
                    patchDraft(
                      "invoiceType",
                      e.target.value as "NORMAL" | "SPECIAL",
                    )
                  }
                  className={SF_SELECT}
                >
                  <option value="NORMAL">普通电子发票</option>
                  <option value="SPECIAL">增值税专用发票</option>
                </select>
              </label>
              {draft.invoiceType === "NORMAL" && (
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    抬头主体
                  </span>
                  <select
                    value={draft.buyerKind}
                    onChange={(e) =>
                      patchDraft(
                        "buyerKind",
                        e.target.value as "ENTERPRISE" | "PERSONAL",
                      )
                    }
                    className={SF_SELECT}
                  >
                    <option value="ENTERPRISE">企业单位</option>
                    <option value="PERSONAL">个人</option>
                  </select>
                </label>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                发票抬头名称 *
              </span>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => patchDraft("title", e.target.value)}
                className={SF_INPUT}
                placeholder="请输入企业全称或个人姓名"
                required
              />
            </label>

            {(draft.invoiceType === "SPECIAL" ||
              draft.buyerKind === "ENTERPRISE") && (
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  纳税人识别号（15~20位）*
                </span>
                <input
                  type="text"
                  value={draft.taxId}
                  onChange={(e) => patchDraft("taxId", e.target.value)}
                  className={SF_INPUT}
                  placeholder="91330102MA27XXXXXX"
                  required
                />
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                收票邮箱（选填）
              </span>
              <input
                type="email"
                value={draft.email}
                onChange={(e) => patchDraft("email", e.target.value)}
                className={SF_INPUT}
                placeholder="finance@example.com"
              />
            </label>

            {draft.invoiceType === "SPECIAL" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    开户银行 *
                  </span>
                  <input
                    type="text"
                    value={draft.bankName}
                    onChange={(e) => patchDraft("bankName", e.target.value)}
                    className={SF_INPUT}
                    required
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    银行账号 *
                  </span>
                  <input
                    type="text"
                    value={draft.bankAccount}
                    onChange={(e) => patchDraft("bankAccount", e.target.value)}
                    className={SF_INPUT}
                    required
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    注册地址 *
                  </span>
                  <input
                    type="text"
                    value={draft.registerAddress}
                    onChange={(e) =>
                      patchDraft("registerAddress", e.target.value)
                    }
                    className={SF_INPUT}
                    required
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    注册电话 *
                  </span>
                  <input
                    type="text"
                    value={draft.registerPhone}
                    onChange={(e) =>
                      patchDraft("registerPhone", e.target.value)
                    }
                    className={SF_INPUT}
                    required
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {modalError && <div className={SF_ALERT_ERROR}>{modalError}</div>}

        <div className="flex justify-end gap-2.5 border-t border-line pt-3.5">
          <button
            type="button"
            className={SF_BTN_GHOST}
            disabled={submitting}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className={SF_BTN_PRIMARY}
            disabled={submitting || invoiceableCents <= 0}
          >
            {submitting
              ? "提交中…"
              : isRedFlushedResubmit
                ? "重新开票"
                : "提交开票申请"}
          </button>
        </div>
      </form>
    </StorefrontDialog>
  );
}
