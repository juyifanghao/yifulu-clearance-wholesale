import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Input,
  Radio,
  Segmented,
  Space,
  Tag,
} from "antd";
import { ConsoleEvidencePreviewGroup } from "../../../components/console/ConsoleEvidenceUpload";
import { CopyId } from "../../../components/primitives";
import { sellerTypeFullLabel } from "../../../components/ui/StatusBadges";
import {
  MERCHANT_APPROVE_PRESETS as APPROVE_PRESETS,
  MERCHANT_REJECT_PRESETS as REJECT_PRESETS,
} from "../../../constants/domainLabels";
import { useReviewMerchantMutation } from "../../../queries/platform/platformMerchantsQueries";
import type { Merchant, SellerType, ToastMessage } from "../../../types";
import { formatCategories } from "../../../utils/format";

export const SELLER_TYPE_CARD_OPTIONS: ReadonlyArray<{
  value: SellerType;
  title: string;
  desc: string;
}> = [
  {
    value: "MERCHANT",
    title: "认证商家",
    desc: "标准实名商贸企业主体，支持清仓与批发双板块经营",
  },
  {
    value: "FACTORY",
    title: "源头工厂",
    desc: "自有产线与大宗供货能力，前台展示源头工厂认证标识",
  },
  {
    value: "SELF_OPERATED",
    title: "平台自营",
    desc: "平台直营仓店体系，买家订单支持在系统内申请电子发票",
  },
];

export function MerchantReviewDrawer({
  merchant,
  liveUserId,
  allowedSellerTypes,
  isSelfMerchant,
  onClose,
  onMerchantUpdated,
  onNotify,
}: {
  merchant: Merchant;
  liveUserId?: string;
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
  const [modalError, setModalError] = useState("");

  const reviewMutation = useReviewMerchantMutation(liveUserId, {
    onSuccess: (updated, payload) => {
      onMerchantUpdated?.(updated);
      onNotify?.(
        payload.approve
          ? `商家「${updated.name}」已准入开通（${sellerTypeFullLabel[updated.sellerType ?? "MERCHANT"]}）`
          : `商家「${updated.name}」入驻申请已驳回`,
        payload.approve ? "success" : "info",
      );
      onClose();
    },
    onError: (cause) => {
      const msg = cause instanceof Error ? cause.message : "商家准入审核失败";
      setModalError(msg);
      onNotify?.(msg, "warning");
    },
  });

  const submitMerchantReview = (event: FormEvent) => {
    event.preventDefault();
    if (!reviewReason.trim()) {
      setModalError("请填写审核意见说明");
      return;
    }
    const effectivePayee =
      reviewPayeeRef.trim() || `mch_payee_${merchant.id.slice(-8)}`;
    setModalError("");
    reviewMutation.submit({
      merchantId: merchant.id,
      approve: reviewApprove,
      sellerType: reviewApprove ? reviewSellerType : null,
      payeeRef: reviewApprove ? effectivePayee : "",
      reason: reviewReason.trim(),
    });
  };

  const visibleSellerOptions = SELLER_TYPE_CARD_OPTIONS.filter(
    (opt) =>
      allowedSellerTypes.length === 0 || allowedSellerTypes.includes(opt.value),
  );
  const presets = reviewApprove ? APPROVE_PRESETS : REJECT_PRESETS;

  return (
    <Drawer
      open
      size="large"
      title={`商家准入审核 · ${merchant.name}`}
      closable={!reviewMutation.isPending}
      keyboard={!reviewMutation.isPending}
      mask={{ closable: !reviewMutation.isPending }}
      onClose={() => !reviewMutation.isPending && onClose()}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={reviewMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger={!reviewApprove}
            htmlType="submit"
            form="merchant-review-form"
            loading={reviewMutation.isPending}
          >
            {reviewApprove ? "确认准入通过并生效" : "确认驳回入驻申请"}
          </Button>
        </div>
      }
    >
      <form
        id="merchant-review-form"
        className="space-y-4"
        onSubmit={submitMerchantReview}
      >
        {isSelfMerchant && (
          <Alert
            type="warning"
            showIcon
            title="当前账号与申请商家为同一主体，请由其他审核员处理。"
          />
        )}

        {merchant.qualificationRef && (
          <ConsoleEvidencePreviewGroup
            evidenceIds={[merchant.qualificationRef]}
            labelPrefix="营业执照与资质原件"
          />
        )}

        <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="申请主体名称">
            {merchant.name}
          </Descriptions.Item>
          <Descriptions.Item label="申请人账号">
            {merchant.ownerId ? (
              <CopyId id={merchant.ownerId} />
            ) : (
              merchant.owner
            )}
          </Descriptions.Item>
          <Descriptions.Item label="申请经营类目" span={2}>
            {formatCategories(merchant.category)}
          </Descriptions.Item>
        </Descriptions>

        <Segmented<"approve" | "reject">
          block
          value={reviewApprove ? "approve" : "reject"}
          options={[
            { label: "核验通过（准予入驻）", value: "approve" },
            { label: "驳回补充材料", value: "reject" },
          ]}
          onChange={(val) => {
            const nextApprove = val === "approve";
            setReviewApprove(nextApprove);
            if (
              nextApprove &&
              (!reviewReason || REJECT_PRESETS.includes(reviewReason))
            ) {
              setReviewReason(APPROVE_PRESETS[0]);
            } else if (
              !nextApprove &&
              APPROVE_PRESETS.includes(reviewReason)
            ) {
              setReviewReason("");
            }
          }}
        />

        {reviewApprove && (
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-console font-medium text-ink-primary">
                核定卖家身份类型 <span className="text-status-danger">*</span>
              </div>
              <Radio.Group
                value={reviewSellerType}
                onChange={(e) =>
                  setReviewSellerType(e.target.value as SellerType)
                }
                className="w-full"
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {visibleSellerOptions.map((card) => (
                    <label
                      key={card.value}
                      className={[
                        "flex cursor-pointer flex-col gap-1 rounded-lg border p-3 transition",
                        reviewSellerType === card.value
                          ? "border-brand-platform bg-brand-platform-soft"
                          : "border-line bg-surface hover:border-line-strong",
                      ].join(" ")}
                    >
                      <Radio value={card.value}>
                        <strong className="text-console">{card.title}</strong>
                      </Radio>
                      <span className="text-caption text-ink-muted">
                        {card.desc}
                      </span>
                    </label>
                  ))}
                </div>
              </Radio.Group>
            </div>

            <div className="rounded-lg border border-line bg-canvas-subtle p-3">
              {!showCustomPayee ? (
                <div className="flex items-center justify-between text-console">
                  <span className="text-ink-secondary">
                    收款结算户：自动分配（{defaultPayee}）
                  </span>
                  <Button
                    type="link"
                    size="small"
                    onClick={() => setShowCustomPayee(true)}
                  >
                    自定义
                  </Button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-console">
                    <span className="font-medium text-ink-primary">
                      自定义收款结算户标识
                    </span>
                    <Button
                      type="link"
                      size="small"
                      onClick={() => {
                        setReviewPayeeRef(defaultPayee);
                        setShowCustomPayee(false);
                      }}
                    >
                      恢复自动生成
                    </Button>
                  </div>
                  <Input
                    value={reviewPayeeRef}
                    onChange={(e) => setReviewPayeeRef(e.target.value)}
                    placeholder="例如：mch_payee_001"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-dense text-ink-muted">
            {reviewApprove ? "常用核准备注：" : "常用驳回原因："}
          </div>
          <Space size={[6, 6]} wrap>
            {presets.map((opt) => (
              <Tag
                key={opt}
                color={reviewReason.trim() === opt ? "blue" : "default"}
                className="m-0 cursor-pointer"
                onClick={() => setReviewReason(opt)}
              >
                {opt}
              </Tag>
            ))}
          </Space>
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              {reviewApprove ? "准入核定备注" : "驳回修改说明"}{" "}
              <span className="text-status-danger">*</span>
            </div>
            <Input.TextArea
              rows={3}
              value={reviewReason}
              onChange={(e) => setReviewReason(e.target.value)}
              placeholder={
                reviewApprove
                  ? "记录营业执照与类目核验结论"
                  : "请明确说明需重新上传或补充的资质材料"
              }
            />
          </div>
        </div>

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </form>
    </Drawer>
  );
}
