import { useState, type FormEvent } from "react";
import {
  Drawer,
  PresetReasonPills,
  SellerTypeRadioGroup,
} from "../../../components/Overlays";
import { Icon, sellerTypeFullLabel } from "../../../components/ui";
import { MERCHANT_GOV_PRESETS as GOV_PRESETS } from "../../../constants/domainLabels";
import { api } from "../../../services/api";
import type { Merchant, SellerType, ToastMessage } from "../../../types";
import type { MerchantGovAction } from "./MerchantDetailDrawer";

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
  allowedSellerTypes,
  isSelfMerchant,
  onClose,
  onMerchantUpdated,
  onNotify,
}: {
  merchant: Merchant;
  action: MerchantGovAction;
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
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const submitGovAction = async (event: FormEvent) => {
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
    setBusy(true);
    setModalError("");
    try {
      let updated: Merchant;
      if (api.isLive()) {
        if (action === "sellerType") {
          updated = await api.changeMerchantSellerType({
            merchantId: merchant.id,
            sellerType: govSellerType,
            reason: govReason.trim(),
          });
        } else if (action === "suspend") {
          updated = await api.suspendMerchant({
            merchantId: merchant.id,
            reason: govReason.trim(),
          });
        } else {
          updated = await api.restoreMerchant({
            merchantId: merchant.id,
            reason: govReason.trim(),
          });
        }
      } else {
        updated = {
          ...merchant,
          status:
            action === "suspend"
              ? "SUSPENDED"
              : action === "restore"
                ? "ACTIVE"
                : merchant.status,
          sellerType:
            action === "sellerType" ? govSellerType : merchant.sellerType,
          reason: govReason.trim(),
        };
      }
      onMerchantUpdated?.(updated);
      onNotify?.(
        action === "sellerType"
          ? `已将「${updated.name}」卖家身份变更为 ${sellerTypeFullLabel[govSellerType]}`
          : action === "suspend"
            ? `已暂停「${updated.name}」经营权限`
            : `已恢复「${updated.name}」正常经营`,
        action === "suspend" ? "info" : "success",
      );
      onClose();
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "商家治理操作失败";
      setModalError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      width="md"
      dirty={Boolean(govReason.trim())}
      busy={busy}
      title={
        action === "sellerType"
          ? `变更卖家身份 · ${merchant.name}`
          : action === "suspend"
            ? `暂停商家经营 · ${merchant.name}`
            : `恢复商家经营 · ${merchant.name}`
      }
      subtitle={`当前身份：${sellerTypeFullLabel[merchant.sellerType ?? "MERCHANT"]}`}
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
            form="merchant-gov-form"
            className={`btn ${action === "suspend" ? "btn-danger" : "btn-primary"}`}
            disabled={busy}
          >
            {busy
              ? "提交中…"
              : action === "suspend"
                ? "确认暂停经营"
                : "确认提交变更"}
          </button>
        </>
      }
    >
      <form id="merchant-gov-form" onSubmit={submitGovAction}>
        {isSelfMerchant && (
          <div className="section-tip tip-orange">
            <Icon name="alert" size={17} />
            <span>不能操作本人或所属商家，请由其他审核员处理。</span>
          </div>
        )}

        {action === "sellerType" && (
          <div className="form-field mb-14">
            <span>
              选择变更后的卖家身份 <em>*</em>
            </span>
            <SellerTypeRadioGroup
              value={govSellerType}
              currentValue={merchant.sellerType ?? "MERCHANT"}
              allowedTypes={allowedSellerTypes}
              onChange={setGovSellerType}
            />
          </div>
        )}

        <PresetReasonPills
          options={GOV_PRESETS[action]}
          value={govReason}
          onSelect={setGovReason}
          label="常用原因："
        />
        <label className="form-field mt-10">
          <span>
            变更原因说明 <em>*</em>
          </span>
          <textarea
            rows={3}
            value={govReason}
            onChange={(e) => setGovReason(e.target.value)}
            placeholder="请填写本次身份或经营状态变更的核查依据"
          />
        </label>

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
