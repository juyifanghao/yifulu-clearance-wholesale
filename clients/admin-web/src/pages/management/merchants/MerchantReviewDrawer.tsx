import { useState, type FormEvent } from "react";
import { EvidenceImage } from "../../../components/EvidenceImage";
import {
  Drawer,
  PresetReasonPills,
  SellerTypeRadioGroup,
} from "../../../components/Overlays";
import {
  CopyId,
  Icon,
  formatCategories,
  sellerTypeFullLabel,
} from "../../../components/ui";
import {
  MERCHANT_APPROVE_PRESETS as APPROVE_PRESETS,
  MERCHANT_REJECT_PRESETS as REJECT_PRESETS,
} from "../../../constants/domainLabels";
import { api } from "../../../services/api";
import type { Merchant, SellerType, ToastMessage } from "../../../types";

export function MerchantReviewDrawer({
  merchant,
  allowedSellerTypes,
  isSelfMerchant,
  onClose,
  onMerchantUpdated,
  onNotify,
}: {
  merchant: Merchant;
  allowedSellerTypes: SellerType[];
  isSelfMerchant: boolean;
  onClose: () => void;
  onMerchantUpdated?: (merchant: Merchant) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const defaultSellerType =
    merchant.sellerType && allowedSellerTypes.includes(merchant.sellerType)
      ? merchant.sellerType
      : (allowedSellerTypes[0] ?? "MERCHANT");
  const defaultPayee =
    merchant.payeeRef || `mch_payee_${merchant.id.slice(-8)}`;

  const [reviewApprove, setReviewApprove] = useState(true);
  const [reviewSellerType, setReviewSellerType] =
    useState<SellerType>(defaultSellerType);
  const [reviewPayeeRef, setReviewPayeeRef] = useState(defaultPayee);
  const [showCustomPayee, setShowCustomPayee] = useState(false);
  const [reviewReason, setReviewReason] = useState(APPROVE_PRESETS[0]);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const submitMerchantReview = async (event: FormEvent) => {
    event.preventDefault();
    if (!reviewReason.trim()) {
      setModalError("请填写审核意见说明");
      return;
    }
    const effectivePayee =
      reviewPayeeRef.trim() || `mch_payee_${merchant.id.slice(-8)}`;
    setBusy(true);
    setModalError("");
    try {
      let updated: Merchant;
      if (api.isLive()) {
        updated = await api.reviewMerchant({
          merchantId: merchant.id,
          approve: reviewApprove,
          sellerType: reviewApprove ? reviewSellerType : null,
          payeeRef: reviewApprove ? effectivePayee : "",
          reason: reviewReason.trim(),
        });
      } else {
        updated = {
          ...merchant,
          status: reviewApprove ? "ACTIVE" : "REJECTED",
          rawState: reviewApprove ? "ACTIVE" : "REJECTED",
          sellerType: reviewApprove ? reviewSellerType : "MERCHANT",
          payeeRef: reviewApprove ? effectivePayee : "",
          reason: reviewReason.trim(),
        };
      }
      onMerchantUpdated?.(updated);
      onNotify?.(
        reviewApprove
          ? `商家「${updated.name}」已准入开通（${sellerTypeFullLabel[updated.sellerType ?? "MERCHANT"]}）`
          : `商家「${updated.name}」入驻申请已驳回`,
        reviewApprove ? "success" : "info",
      );
      onClose();
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "商家准入审核失败";
      setModalError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      width="lg"
      dirty={Boolean(
        !reviewApprove ||
          showCustomPayee ||
          reviewReason.trim() !== APPROVE_PRESETS[0],
      )}
      busy={busy}
      title={`商家准入审核 · ${merchant.name}`}
      subtitle={`申请经营类目：${formatCategories(merchant.category)}`}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            form="merchant-review-form"
            className={`btn ${reviewApprove ? "btn-primary" : "btn-danger"}`}
            disabled={busy}
          >
            {busy
              ? "提交中…"
              : reviewApprove
                ? "确认准入通过并生效"
                : "确认驳回入驻申请"}
          </button>
        </>
      }
    >
      <form id="merchant-review-form" onSubmit={submitMerchantReview}>
        {isSelfMerchant && (
          <div className="section-tip tip-orange">
            <Icon name="alert" size={17} />
            <span>
              当前账号与申请商家为同一主体，请由其他审核员处理。
            </span>
          </div>
        )}

        <EvidenceImage
          evidenceId={merchant.qualificationRef}
          alt={`${merchant.name} 申请入驻营业资质`}
          label="营业执照与资质原件"
          className="mb-14"
        />

        <dl className="detail-kv-grid mb-14">
          <div>
            <dt>申请主体名称</dt>
            <dd>{merchant.name}</dd>
          </div>
          <div>
            <dt>申请人账号</dt>
            <dd>
              {merchant.ownerId ? (
                <CopyId id={merchant.ownerId} />
              ) : (
                merchant.owner
              )}
            </dd>
          </div>
          <div className="full">
            <dt>申请经营类目</dt>
            <dd>{formatCategories(merchant.category)}</dd>
          </div>
        </dl>

        <div className="segmented modal-segmented">
          <button
            type="button"
            className={reviewApprove ? "selected" : ""}
            onClick={() => {
              setReviewApprove(true);
              if (!reviewReason || REJECT_PRESETS.includes(reviewReason)) {
                setReviewReason(APPROVE_PRESETS[0]);
              }
            }}
          >
            核验通过（准予入驻）
          </button>
          <button
            type="button"
            className={!reviewApprove ? "selected" : ""}
            onClick={() => {
              setReviewApprove(false);
              if (APPROVE_PRESETS.includes(reviewReason)) {
                setReviewReason("");
              }
            }}
          >
            驳回补充材料
          </button>
        </div>

        {reviewApprove && (
          <>
            <div className="form-field mt-14">
              <span>
                核定卖家身份类型 <em>*</em>
              </span>
              <SellerTypeRadioGroup
                value={reviewSellerType}
                allowedTypes={allowedSellerTypes}
                onChange={setReviewSellerType}
              />
            </div>

            <div className="payee-collapse-box mt-12">
              {!showCustomPayee ? (
                <div className="payee-collapse-summary">
                  <span>收款结算户：自动分配</span>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setShowCustomPayee(true)}
                  >
                    自定义
                  </button>
                </div>
              ) : (
                <label className="form-field">
                  <span className="row-title">
                    <span>自定义收款结算户标识</span>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        setReviewPayeeRef(defaultPayee);
                        setShowCustomPayee(false);
                      }}
                    >
                      恢复自动生成
                    </button>
                  </span>
                  <input
                    value={reviewPayeeRef}
                    onChange={(e) => setReviewPayeeRef(e.target.value)}
                    placeholder="例如：mch_payee_001"
                  />
                </label>
              )}
            </div>
          </>
        )}

        <div className="mt-14">
          <PresetReasonPills
            options={reviewApprove ? APPROVE_PRESETS : REJECT_PRESETS}
            value={reviewReason}
            onSelect={setReviewReason}
            label={reviewApprove ? "常用核准备注：" : "常用驳回原因："}
          />
          <label className="form-field mt-10">
            <span>
              {reviewApprove ? "准入核定备注" : "驳回修改说明"} <em>*</em>
            </span>
            <textarea
              rows={3}
              value={reviewReason}
              onChange={(e) => setReviewReason(e.target.value)}
              placeholder={
                reviewApprove
                  ? "记录营业执照与类目核验结论"
                  : "请明确说明需重新上传或补充的资质材料"
              }
            />
          </label>
        </div>

        {modalError && (
          <div className="form-error">
            <Icon name="alert" size={15} />
            <span>{modalError}</span>
          </div>
        )}
      </form>
    </Drawer>
  );
}
