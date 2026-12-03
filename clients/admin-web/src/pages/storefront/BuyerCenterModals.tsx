import { useEffect, useState, type FormEvent } from "react";
import type {
  BuyerOrder,
  BuyerShipment,
  InvoiceProfileItem,
  InvoiceRequestItem,
  TrackingResultView,
} from "./storefrontTypes";
import {
  formatDateTime,
  formatYuan,
  orderRefundedCents,
  shortDocNo,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SfIcon } from "./StorefrontIcons";
import { formatBuyerInvoiceReason } from "../../domain/invoicePresentation";

export function TrackingDetailModal({
  shipment,
  loading,
  data,
  notice,
  onCopy,
  onClose,
}: {
  shipment: BuyerShipment | null;
  loading: boolean;
  data: TrackingResultView | null;
  notice: string;
  onCopy: (value: string, label: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!shipment) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shipment, onClose]);

  if (!shipment) return null;
  const trackingNo = shipment.trackingNo;

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal"
        role="dialog"
        aria-modal="true"
        aria-label="物流轨迹详情"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>包裹物流轨迹</h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭物流窗口"
          >
            <SfIcon name="close" size={18} />
          </button>
        </div>
        <div className="sf-compact-modal-body">
          <div className="sf-tracking-summary">
            <div>
              <span>承运物流：</span>
              <b>{shipment.carrier || "快递承运"}</b>
            </div>
            <div>
              <span>运单编号：</span>
              <b>{shipment.trackingNo || "—"}</b>
              {trackingNo && (
                <button
                  type="button"
                  className="sf-copy-mini"
                  onClick={() => onCopy(trackingNo, "快递运单号")}
                >
                  复制单号
                </button>
              )}
            </div>
          </div>

          {data?.provider === "SIMULATOR" && (
            <div className="sf-sandbox-tracking-banner" role="status">
              <SfIcon name="spark" size={14} />
              <span>
                <strong>模拟物流沙箱轨迹（SIMULATOR）</strong> · 非真实快递
              </span>
            </div>
          )}

          {loading ? (
            <div className="sf-state-box">
              <div className="sf-spinner" />
              <p>正在查询最新物流节点…</p>
            </div>
          ) : data && data.events.length > 0 ? (
            <ul className="sf-tracking-timeline">
              {data.events.map((ev, idx) => (
                <li key={idx} className={idx === 0 ? "is-latest" : ""}>
                  <b>{ev.description}</b>
                  <small>
                    {formatDateTime(ev.time)}
                    {ev.location ? ` · ${ev.location}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <div className="sf-inline-notice">
              {notice ||
                "包裹已由承运快递发出，可复制上方运单号查询实时配送进度。"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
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
  const [invType, setInvType] = useState<"NORMAL" | "SPECIAL">("NORMAL");
  const [invBuyerKind, setInvBuyerKind] = useState<"ENTERPRISE" | "PERSONAL">(
    "ENTERPRISE",
  );
  const [invTitle, setInvTitle] = useState("");
  const [invTaxId, setInvTaxId] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invBankName, setInvBankName] = useState("");
  const [invBankAccount, setInvBankAccount] = useState("");
  const [invRegAddress, setInvRegAddress] = useState("");
  const [invRegPhone, setInvRegPhone] = useState("");
  const [modalError, setModalError] = useState("");
  const [submitting, setSubmitting] = useState(false);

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
      setInvType(existingInvoice.invoiceType === "SPECIAL" ? "SPECIAL" : "NORMAL");
      setInvBuyerKind(
        existingInvoice.buyerKind === "PERSONAL" ? "PERSONAL" : "ENTERPRISE",
      );
      setInvTitle(existingInvoice.title || "");
      setInvTaxId(existingInvoice.taxId || "");
      setInvEmail(existingInvoice.email || "");
      setInvBankName(existingInvoice.bankName || "");
      setInvBankAccount(existingInvoice.bankAccount || "");
      setInvRegAddress(existingInvoice.registerAddress || "");
      setInvRegPhone(existingInvoice.registerPhone || "");
    } else {
      setSelectedProfileId(profiles.length > 0 ? profiles[0].id : "NEW");
    }
  }, [order, existingInvoice, profiles]);

  useEffect(() => {
    if (!order) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, onClose]);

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
          invoiceType: invType,
          buyerKind: invType === "SPECIAL" ? "ENTERPRISE" : invBuyerKind,
          title: invTitle.trim(),
          taxId: invTaxId.trim(),
          email: invEmail.trim(),
          bankName: invBankName.trim(),
          bankAccount: invBankAccount.trim(),
          registerAddress: invRegAddress.trim(),
          registerPhone: invRegPhone.trim(),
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
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-compact-modal"
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-compact-modal-head">
          <h3>{modalTitle}</h3>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭开票窗口"
          >
            <SfIcon name="close" size={18} />
          </button>
        </div>
        <form className="sf-compact-modal-body" onSubmit={handleSubmit}>
          {isRedFlushedResubmit || refundedCents > 0 ? (
            <div className="sf-inv-net-summary">
              <div className="sf-inv-net-row">
                <span>原订单金额</span>
                <b>¥{formatYuan(order.totalCents)}</b>
              </div>
              {refundedCents > 0 && (
                <div className="sf-inv-net-row">
                  <span>已退款金额</span>
                  <b>- ¥{formatYuan(refundedCents)}</b>
                </div>
              )}
              <div className="sf-inv-net-row is-total">
                <span>可开票金额</span>
                <strong>¥{formatYuan(invoiceableCents)}</strong>
              </div>
              {existingInvoice?.invoiceNo && (
                <small className="sf-inv-net-audit">
                  原发票号 {existingInvoice.invoiceNo} 已红冲
                  {existingInvoice.redFlushInvoiceNo
                    ? `（红字票号 ${existingInvoice.redFlushInvoiceNo}）`
                    : ""}
                  {buyerRedFlushReason ? ` · ${buyerRedFlushReason}` : ""}
                </small>
              )}
            </div>
          ) : (
            <p className="sf-modal-subtext">
              可开票金额：<b>¥{formatYuan(invoiceableCents)}</b>
            </p>
          )}

          {profiles.length > 0 && (
            <label className="sf-block-field">
              <span>选择开票抬头</span>
              <select
                value={selectedProfileId}
                onChange={(e) => setSelectedProfileId(e.target.value)}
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
            <div className="sf-new-profile-fields">
              <div className="sf-form-row-2">
                <label className="sf-block-field">
                  <span>发票类型</span>
                  <select
                    value={invType}
                    onChange={(e) =>
                      setInvType(e.target.value as "NORMAL" | "SPECIAL")
                    }
                  >
                    <option value="NORMAL">普通电子发票</option>
                    <option value="SPECIAL">增值税专用发票</option>
                  </select>
                </label>
                {invType === "NORMAL" && (
                  <label className="sf-block-field">
                    <span>抬头主体</span>
                    <select
                      value={invBuyerKind}
                      onChange={(e) =>
                        setInvBuyerKind(
                          e.target.value as "ENTERPRISE" | "PERSONAL",
                        )
                      }
                    >
                      <option value="ENTERPRISE">企业单位</option>
                      <option value="PERSONAL">个人</option>
                    </select>
                  </label>
                )}
              </div>

              <label className="sf-block-field">
                <span>发票抬头名称 *</span>
                <input
                  type="text"
                  value={invTitle}
                  onChange={(e) => setInvTitle(e.target.value)}
                  placeholder="请输入企业全称或个人姓名"
                  required
                />
              </label>

              {(invType === "SPECIAL" || invBuyerKind === "ENTERPRISE") && (
                <label className="sf-block-field">
                  <span>纳税人识别号（15~20位）*</span>
                  <input
                    type="text"
                    value={invTaxId}
                    onChange={(e) => setInvTaxId(e.target.value)}
                    placeholder="91330102MA27XXXXXX"
                    required
                  />
                </label>
              )}

              <label className="sf-block-field">
                <span>收票邮箱（选填）</span>
                <input
                  type="email"
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                  placeholder="finance@example.com"
                />
              </label>

              {invType === "SPECIAL" && (
                <div className="sf-form-row-2">
                  <label className="sf-block-field">
                    <span>开户银行 *</span>
                    <input
                      type="text"
                      value={invBankName}
                      onChange={(e) => setInvBankName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="sf-block-field">
                    <span>银行账号 *</span>
                    <input
                      type="text"
                      value={invBankAccount}
                      onChange={(e) => setInvBankAccount(e.target.value)}
                      required
                    />
                  </label>
                  <label className="sf-block-field">
                    <span>注册地址 *</span>
                    <input
                      type="text"
                      value={invRegAddress}
                      onChange={(e) => setInvRegAddress(e.target.value)}
                      required
                    />
                  </label>
                  <label className="sf-block-field">
                    <span>注册电话 *</span>
                    <input
                      type="text"
                      value={invRegPhone}
                      onChange={(e) => setInvRegPhone(e.target.value)}
                      required
                    />
                  </label>
                </div>
              )}
            </div>
          )}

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
      </div>
    </div>
  );
}
