import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from "react";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import type { KeyedActionGate } from "./buyerCenterGuards";
import {
  INITIAL_STANDALONE_INVOICE_DRAFT,
  type StandaloneInvoiceDraft,
} from "./buyerCenterModels";

export function BuyerInvoiceProfileForm({
  actionGateRef,
  onSaved,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [draft, setDraft] = useState<StandaloneInvoiceDraft>(
    INITIAL_STANDALONE_INVOICE_DRAFT,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const formMountedRef = useRef(true);

  useEffect(() => {
    formMountedRef.current = true;
    return () => {
      formMountedRef.current = false;
    };
  }, []);

  const patchDraft = <K extends keyof StandaloneInvoiceDraft>(
    field: K,
    value: StandaloneInvoiceDraft[K],
  ) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await actionGateRef.current.runExclusive(
      "saveProfile",
      async (epoch) => {
        if (formMountedRef.current) setError("");
        try {
          await storefrontApi.saveInvoiceProfile({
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
          if (!actionGateRef.current.isCurrent(epoch)) return;
          onNotify("开票抬头已保存", "success");
          if (formMountedRef.current) {
            setDraft(INITIAL_STANDALONE_INVOICE_DRAFT);
          }
          await onSaved();
        } catch (cause) {
          if (actionGateRef.current.isCurrent(epoch)) {
            const msg = translateStorefrontError(cause, "保存开票抬头失败");
            if (formMountedRef.current) setError(msg);
          }
        }
      },
      (nextBusy) => {
        if (formMountedRef.current) setBusy(nextBusy);
      },
    );
  };

  return (
    <form
      className="sf-action-drawer sf-invoice-profile-form"
      onSubmit={handleSubmit}
    >
      <div className="sf-form-row-2">
        <label>
          <span>发票类型</span>
          <select
            value={draft.invoiceType}
            onChange={(e) =>
              patchDraft("invoiceType", e.target.value as "NORMAL" | "SPECIAL")
            }
          >
            <option value="NORMAL">增值税普通发票（电子）</option>
            <option value="SPECIAL">增值税专用发票</option>
          </select>
        </label>
        {draft.invoiceType === "NORMAL" && (
          <label>
            <span>抬头类型</span>
            <select
              value={draft.buyerKind}
              onChange={(e) =>
                patchDraft(
                  "buyerKind",
                  e.target.value as "ENTERPRISE" | "PERSONAL",
                )
              }
            >
              <option value="ENTERPRISE">企业 / 机构单位</option>
              <option value="PERSONAL">个人</option>
            </select>
          </label>
        )}
      </div>

      <div className="sf-form-row-2">
        <label>
          <span>发票抬头名称 *</span>
          <input
            type="text"
            value={draft.title}
            onChange={(e) => patchDraft("title", e.target.value)}
            placeholder="如：杭州某某商业管理有限公司"
            required
          />
        </label>
        {(draft.invoiceType === "SPECIAL" ||
          draft.buyerKind === "ENTERPRISE") && (
          <label>
            <span>纳税人识别号（15~20位）*</span>
            <input
              type="text"
              value={draft.taxId}
              onChange={(e) => patchDraft("taxId", e.target.value)}
              placeholder="91330102MA27XXXXXX"
              required
            />
          </label>
        )}
      </div>

      <label>
        <span>收票电子邮箱（选填）</span>
        <input
          type="email"
          value={draft.email}
          onChange={(e) => patchDraft("email", e.target.value)}
          placeholder="finance@company.com"
        />
      </label>

      {draft.invoiceType === "SPECIAL" && (
        <div className="sf-form-row-2">
          <label>
            <span>开户银行 *</span>
            <input
              type="text"
              value={draft.bankName}
              onChange={(e) => patchDraft("bankName", e.target.value)}
              required
            />
          </label>
          <label>
            <span>银行账号 *</span>
            <input
              type="text"
              value={draft.bankAccount}
              onChange={(e) => patchDraft("bankAccount", e.target.value)}
              required
            />
          </label>
          <label>
            <span>注册地址 *</span>
            <input
              type="text"
              value={draft.registerAddress}
              onChange={(e) => patchDraft("registerAddress", e.target.value)}
              required
            />
          </label>
          <label>
            <span>注册电话 *</span>
            <input
              type="text"
              value={draft.registerPhone}
              onChange={(e) => patchDraft("registerPhone", e.target.value)}
              required
            />
          </label>
        </div>
      )}

      {error && <div className="sf-inline-alert">{error}</div>}

      <div className="sf-action-drawer-foot">
        <button
          type="submit"
          className="sf-btn sf-btn-primary sf-btn-sm"
          disabled={busy}
        >
          {busy ? "正在保存…" : "保存开票抬头"}
        </button>
      </div>
    </form>
  );
}
