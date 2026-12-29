import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from "react";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_PRIMARY_SM,
  SF_INPUT,
} from "../StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import type { InvoiceProfileItem } from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import {
  INITIAL_STANDALONE_INVOICE_DRAFT,
  type StandaloneInvoiceDraft,
} from "./buyerCenterModels";

export const INVOICE_FIELD_MAX_LENGTH = {
  title: 120,
  taxId: 20,
  email: 120,
  bankName: 120,
  bankAccount: 60,
  registerAddress: 200,
  registerPhone: 40,
} as const;

export function applyInvoiceDraftPatch<
  T extends StandaloneInvoiceDraft,
  K extends keyof T,
>(prev: T, field: K, value: T[K]): T {
  const next = { ...prev, [field]: value };
  if (field === "invoiceType") {
    if (value === "SPECIAL") {
      next.buyerKind = "ENTERPRISE";
    } else {
      next.bankName = "";
      next.bankAccount = "";
      next.registerAddress = "";
      next.registerPhone = "";
      if (next.buyerKind === "PERSONAL") {
        next.taxId = "";
      }
    }
  } else if (field === "buyerKind") {
    if (value === "PERSONAL" && next.invoiceType !== "SPECIAL") {
      next.taxId = "";
    }
  }
  return next;
}

export function buildSanitizedInvoiceProfilePayload(
  draft: StandaloneInvoiceDraft,
  profileId?: string | null,
) {
  const isSpecial = draft.invoiceType === "SPECIAL";
  const buyerKind = isSpecial ? "ENTERPRISE" : draft.buyerKind;
  const needsTaxId = isSpecial || buyerKind === "ENTERPRISE";
  return {
    ...(profileId ? { profileId } : {}),
    invoiceType: draft.invoiceType,
    buyerKind,
    title: draft.title.trim(),
    taxId: needsTaxId ? draft.taxId.trim() : "",
    email: draft.email.trim(),
    bankName: isSpecial ? draft.bankName.trim() : "",
    bankAccount: isSpecial ? draft.bankAccount.trim() : "",
    registerAddress: isSpecial ? draft.registerAddress.trim() : "",
    registerPhone: isSpecial ? draft.registerPhone.trim() : "",
  };
}

function draftFromInvoiceProfile(
  profile?: InvoiceProfileItem | null,
): StandaloneInvoiceDraft {
  if (!profile) return INITIAL_STANDALONE_INVOICE_DRAFT;
  const invoiceType = profile.invoiceType === "SPECIAL" ? "SPECIAL" : "NORMAL";
  const buyerKind =
    invoiceType === "SPECIAL"
      ? "ENTERPRISE"
      : profile.buyerKind === "PERSONAL"
        ? "PERSONAL"
        : "ENTERPRISE";
  const needsTaxId = invoiceType === "SPECIAL" || buyerKind === "ENTERPRISE";
  return {
    invoiceType,
    buyerKind,
    title: profile.title || "",
    taxId: needsTaxId ? profile.taxId || "" : "",
    email: profile.email || "",
    bankName: invoiceType === "SPECIAL" ? profile.bankName || "" : "",
    bankAccount: invoiceType === "SPECIAL" ? profile.bankAccount || "" : "",
    registerAddress:
      invoiceType === "SPECIAL" ? profile.registerAddress || "" : "",
    registerPhone: invoiceType === "SPECIAL" ? profile.registerPhone || "" : "",
  };
}

export function BuyerInvoiceProfileForm({
  actionGateRef,
  initialProfile = null,
  onSaved,
  onCancel,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  initialProfile?: InvoiceProfileItem | null;
  onSaved: () => Promise<void>;
  onCancel?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [draft, setDraft] = useState<StandaloneInvoiceDraft>(() =>
    draftFromInvoiceProfile(initialProfile),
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

  useEffect(() => {
    setDraft(draftFromInvoiceProfile(initialProfile));
    setError("");
  }, [initialProfile]);

  const patchDraft = <K extends keyof StandaloneInvoiceDraft>(
    field: K,
    value: StandaloneInvoiceDraft[K],
  ) => {
    setError("");
    setDraft((prev) => applyInvoiceDraftPatch(prev, field, value));
  };

  const isEditing = Boolean(initialProfile?.id);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await actionGateRef.current.runExclusive(
      "saveProfile",
      async (epoch) => {
        if (formMountedRef.current) setError("");
        try {
          await storefrontApi.saveInvoiceProfile(
            buildSanitizedInvoiceProfilePayload(draft, initialProfile?.id),
          );
          if (!actionGateRef.current.isCurrent(epoch)) return;
          onNotify(isEditing ? "开票抬头已更新" : "开票抬头已保存", "success");
          if (formMountedRef.current && !isEditing) {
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
        <div className="space-y-1.5">
          <span className="block text-dense font-medium text-ink-secondary">
            发票类型
          </span>
          <div
            role="radiogroup"
            aria-label="发票类型"
            className="grid grid-cols-2 gap-1 rounded-xl bg-canvas-storefront p-1"
          >
            {(
              [
                ["NORMAL", "增值税普通发票（电子）"],
                ["SPECIAL", "增值税专用发票"],
              ] as const
            ).map(([value, label]) => {
              const active = draft.invoiceType === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  onClick={() => patchDraft("invoiceType", value)}
                  className={`rounded-lg px-2.5 py-1.5 text-center text-dense transition-all ${
                    active
                      ? "bg-surface font-semibold text-brand-storefront shadow-xs ring-1 ring-brand-storefront-border"
                      : "font-medium text-ink-secondary hover:text-ink-storefront"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        {draft.invoiceType === "NORMAL" && (
          <div className="space-y-1.5">
            <span className="block text-dense font-medium text-ink-secondary">
              抬头类型
            </span>
            <div
              role="radiogroup"
              aria-label="抬头类型"
              className="grid grid-cols-2 gap-1 rounded-xl bg-canvas-storefront p-1"
            >
              {(
                [
                  ["ENTERPRISE", "企业 / 机构单位"],
                  ["PERSONAL", "个人"],
                ] as const
              ).map(([value, label]) => {
                const active = draft.buyerKind === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    onClick={() => patchDraft("buyerKind", value)}
                    className={`rounded-lg px-2.5 py-1.5 text-center text-dense transition-all ${
                      active
                        ? "bg-surface font-semibold text-brand-storefront shadow-xs ring-1 ring-brand-storefront-border"
                        : "font-medium text-ink-secondary hover:text-ink-storefront"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            发票抬头名称 *
          </span>
          <input
            type="text"
            maxLength={INVOICE_FIELD_MAX_LENGTH.title}
            value={draft.title}
            onChange={(e) => patchDraft("title", e.target.value)}
            className={SF_INPUT}
            placeholder="企业全称或个人姓名"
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
              maxLength={INVOICE_FIELD_MAX_LENGTH.taxId}
              value={draft.taxId}
              onChange={(e) => patchDraft("taxId", e.target.value)}
              className={SF_INPUT}
              placeholder="15~20位税号"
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
          maxLength={INVOICE_FIELD_MAX_LENGTH.email}
          value={draft.email}
          onChange={(e) => patchDraft("email", e.target.value)}
          className={SF_INPUT}
          placeholder="接收电子票邮箱"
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
              maxLength={INVOICE_FIELD_MAX_LENGTH.bankName}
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
              maxLength={INVOICE_FIELD_MAX_LENGTH.bankAccount}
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
              maxLength={INVOICE_FIELD_MAX_LENGTH.registerAddress}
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
              maxLength={INVOICE_FIELD_MAX_LENGTH.registerPhone}
              value={draft.registerPhone}
              onChange={(e) => patchDraft("registerPhone", e.target.value)}
              className={SF_INPUT}
              required
            />
          </label>
        </div>
      )}

      {error && <div className={SF_ALERT_ERROR}>{error}</div>}

      <div className="flex justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            className={SF_BTN_GHOST_SM}
            disabled={busy}
            onClick={onCancel}
          >
            取消
          </button>
        )}
        <button type="submit" className={SF_BTN_PRIMARY_SM} disabled={busy}>
          {busy ? "正在保存…" : isEditing ? "保存修改" : "保存开票抬头"}
        </button>
      </div>
    </form>
  );
}
