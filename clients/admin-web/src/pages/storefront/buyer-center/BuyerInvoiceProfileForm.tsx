import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from "react";
import {
  SF_ALERT_ERROR,
  SF_BTN_PRIMARY_SM,
  SF_INPUT,
  SF_SELECT,
} from "../StorefrontPrimitives";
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
      className="space-y-3.5 rounded-2xl border border-line bg-surface p-4 shadow-card"
      onSubmit={(e) => void handleSubmit(e)}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            发票类型
          </span>
          <select
            value={draft.invoiceType}
            onChange={(e) =>
              patchDraft("invoiceType", e.target.value as "NORMAL" | "SPECIAL")
            }
            className={SF_SELECT}
          >
            <option value="NORMAL">增值税普通发票（电子）</option>
            <option value="SPECIAL">增值税专用发票</option>
          </select>
        </label>
        {draft.invoiceType === "NORMAL" && (
          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              抬头类型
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
              <option value="ENTERPRISE">企业 / 机构单位</option>
              <option value="PERSONAL">个人</option>
            </select>
          </label>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            发票抬头名称 *
          </span>
          <input
            type="text"
            value={draft.title}
            onChange={(e) => patchDraft("title", e.target.value)}
            className={SF_INPUT}
            placeholder="如：杭州某某商业管理有限公司"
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
      </div>

      <label className="block space-y-1">
        <span className="text-dense font-medium text-ink-secondary">
          收票电子邮箱（选填）
        </span>
        <input
          type="email"
          value={draft.email}
          onChange={(e) => patchDraft("email", e.target.value)}
          className={SF_INPUT}
          placeholder="finance@company.com"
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
              onChange={(e) => patchDraft("registerAddress", e.target.value)}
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
              onChange={(e) => patchDraft("registerPhone", e.target.value)}
              className={SF_INPUT}
              required
            />
          </label>
        </div>
      )}

      {error && <div className={SF_ALERT_ERROR}>{error}</div>}

      <div className="flex justify-end">
        <button type="submit" className={SF_BTN_PRIMARY_SM} disabled={busy}>
          {busy ? "正在保存…" : "保存开票抬头"}
        </button>
      </div>
    </form>
  );
}
