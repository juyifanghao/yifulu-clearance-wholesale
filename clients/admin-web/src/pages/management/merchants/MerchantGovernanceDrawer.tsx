import { useState, type FormEvent } from "react";
import { Alert, Button, Drawer, Input, Radio, Space, Tag } from "antd";
import { sellerTypeFullLabel } from "../../../components/ui/StatusBadges";
import { MERCHANT_GOV_PRESETS as GOV_PRESETS } from "../../../constants/domainLabels";
import {
  useChangeMerchantSellerTypeMutation,
  useRestoreMerchantMutation,
  useSuspendMerchantMutation,
} from "../../../queries/platform/platformMerchantsQueries";
import type { Merchant, SellerType, ToastMessage } from "../../../types";
import type { MerchantGovAction } from "./MerchantDetailDrawer";
import { SELLER_TYPE_CARD_OPTIONS } from "./MerchantReviewDrawer";

function pickDefaultNextSellerType(
  merchant: Merchant,
  allowedSellerTypes: SellerType[],
): SellerType {
  const current = merchant.sellerType ?? "MERCHANT";
  const candidateOrder: SellerType[] =
    current === "MERCHANT"
      ? ["FACTORY", "SELF_OPERATED", "MERCHANT"]
      : current === "FACTORY"
        ? ["SELF_OPERATED", "MERCHANT", "FACTORY"]
        : ["MERCHANT", "FACTORY", "SELF_OPERATED"];
  return (
    candidateOrder.find(
      (t) => t !== current && allowedSellerTypes.includes(t),
    ) ??
    allowedSellerTypes[0] ??
    "MERCHANT"
  );
}

export function MerchantGovernanceDrawer({
  merchant,
  action,
  liveUserId,
  allowedSellerTypes,
  isSelfMerchant,
  onClose,
  onMerchantUpdated,
  onNotify,
}: {
  merchant: Merchant;
  action: MerchantGovAction;
  liveUserId?: string;
  allowedSellerTypes: SellerType[];
  isSelfMerchant: boolean;
  onClose: () => void;
  onMerchantUpdated?: (merchant: Merchant) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [govSellerType, setGovSellerType] = useState<SellerType>(() =>
    pickDefaultNextSellerType(merchant, allowedSellerTypes),
  );
  const [govReason, setGovReason] = useState("");
  const [modalError, setModalError] = useState("");

  const handleError = (cause: unknown) => {
    const msg = cause instanceof Error ? cause.message : "商家治理操作失败";
    setModalError(msg);
    onNotify?.(msg, "warning");
  };

  const sellerTypeMutation = useChangeMerchantSellerTypeMutation(liveUserId, {
    onSuccess: (updated, vars) => {
      onMerchantUpdated?.(updated);
      onNotify?.(
        `已将「${updated.name}」卖家身份变更为 ${sellerTypeFullLabel[vars.sellerType]}`,
        "success",
      );
      onClose();
    },
    onError: handleError,
  });

  const suspendMutation = useSuspendMerchantMutation(liveUserId, {
    onSuccess: (updated) => {
      onMerchantUpdated?.(updated);
      onNotify?.(`已暂停「${updated.name}」经营权限`, "info");
      onClose();
    },
    onError: handleError,
  });

  const restoreMutation = useRestoreMerchantMutation(liveUserId, {
    onSuccess: (updated) => {
      onMerchantUpdated?.(updated);
      onNotify?.(`已恢复「${updated.name}」正常经营`, "success");
      onClose();
    },
    onError: handleError,
  });

  const busy =
    sellerTypeMutation.isPending ||
    suspendMutation.isPending ||
    restoreMutation.isPending;

  const submitGovAction = (event: FormEvent) => {
    event.preventDefault();
    if (!govReason.trim()) {
      setModalError("请填写变更原因说明");
      return;
    }
    if (
      action === "sellerType" &&
      govSellerType === (merchant.sellerType ?? "MERCHANT")
    ) {
      setModalError("所选身份与当前类型一致，请选择需要变更的目标类型");
      return;
    }
    setModalError("");
    if (action === "sellerType") {
      sellerTypeMutation.submit({
        merchantId: merchant.id,
        sellerType: govSellerType,
        reason: govReason.trim(),
      });
    } else if (action === "suspend") {
      suspendMutation.submit({
        merchantId: merchant.id,
        reason: govReason.trim(),
      });
    } else {
      restoreMutation.submit({
        merchantId: merchant.id,
        reason: govReason.trim(),
      });
    }
  };

  const visibleSellerOptions = SELLER_TYPE_CARD_OPTIONS.filter(
    (opt) =>
      allowedSellerTypes.length === 0 || allowedSellerTypes.includes(opt.value),
  );

  return (
    <Drawer
      open
      size="default"
      destroyOnHidden
      title={
        action === "sellerType"
          ? `变更卖家身份 · ${merchant.name}`
          : action === "suspend"
            ? `暂停商家经营 · ${merchant.name}`
            : `恢复商家经营 · ${merchant.name}`
      }
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
      onClose={() => !busy && onClose()}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger={action === "suspend"}
            htmlType="submit"
            form="merchant-gov-form"
            loading={busy}
          >
            {action === "suspend" ? "确认暂停经营" : "确认提交变更"}
          </Button>
        </div>
      }
    >
      <form
        id="merchant-gov-form"
        className="space-y-4"
        onSubmit={submitGovAction}
      >
        <div className="text-dense text-ink-muted">
          当前身份：{sellerTypeFullLabel[merchant.sellerType ?? "MERCHANT"]}
        </div>

        {isSelfMerchant && (
          <Alert
            type="warning"
            showIcon
            title="不能操作本人或所属商家，请由其他审核员处理。"
          />
        )}

        {action === "sellerType" && (
          <div>
            <div className="mb-1.5 text-console font-medium text-ink-primary">
              选择变更后的卖家身份 <span className="text-status-danger">*</span>
            </div>
            <Radio.Group
              value={govSellerType}
              onChange={(e) => setGovSellerType(e.target.value as SellerType)}
              className="w-full"
            >
              <div className="space-y-2">
                {visibleSellerOptions.map((card) => {
                  const isCurrent =
                    (merchant.sellerType ?? "MERCHANT") === card.value;
                  return (
                    <label
                      key={card.value}
                      className={[
                        "flex cursor-pointer flex-col gap-1 rounded-lg border p-3 transition",
                        govSellerType === card.value
                          ? "border-brand-platform bg-brand-platform-soft"
                          : "border-line bg-surface hover:border-line-strong",
                      ].join(" ")}
                    >
                      <Radio value={card.value}>
                        <strong className="text-console">
                          {card.title}
                          {isCurrent ? "（当前）" : ""}
                        </strong>
                      </Radio>
                      <span className="text-caption text-ink-muted">
                        {card.desc}
                      </span>
                    </label>
                  );
                })}
              </div>
            </Radio.Group>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-dense text-ink-muted">常用原因：</div>
          <Space size={[6, 6]} wrap>
            {GOV_PRESETS[action].map((opt) => (
              <Tag
                key={opt}
                color={govReason.trim() === opt ? "blue" : "default"}
                className="m-0 cursor-pointer"
                onClick={() => setGovReason(opt)}
              >
                {opt}
              </Tag>
            ))}
          </Space>
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              变更原因说明 <span className="text-status-danger">*</span>
            </div>
            <Input.TextArea
              rows={3}
              value={govReason}
              onChange={(e) => setGovReason(e.target.value)}
              placeholder="填写变更原因"
            />
          </div>
        </div>

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </form>
    </Drawer>
  );
}
