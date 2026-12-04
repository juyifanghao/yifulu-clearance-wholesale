import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  type MemberAccountMeta,
} from "../../../domain/permissionMembers";
import { api } from "../../../services/api";
import type { ToastMessage } from "../../../types";
import { AccountQuickPickBar, ModalDialog } from "../../../components/Overlays";
import { Icon } from "../../../components/ui";
import {
  PLATFORM_PRESET_ROLE_OPTIONS,
  ROLE_CODE_LABEL,
} from "../../../constants/domainLabels";

export function PlatformRoleGrantModal({
  open,
  knownAccounts,
  memberAccountIndex,
  onClose,
  onSaved,
  onNotify,
}: {
  open: boolean;
  knownAccounts: Array<[string, string]>;
  memberAccountIndex: Map<string, MemberAccountMeta>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [grantUserId, setGrantUserId] = useState("");
  const [grantRoles, setGrantRoles] = useState<string[]>(["REVIEWER"]);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantError, setGrantError] = useState("");

  useEffect(() => {
    if (open) setGrantError("");
  }, [open]);

  const grantSelectedHint = useMemo(
    () => formatSelectedAccountHint(grantUserId, memberAccountIndex),
    [grantUserId, memberAccountIndex],
  );

  const toggleGrantPreset = (code: string) => {
    setGrantRoles((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const submitGrantPlatformRoles = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = grantUserId.trim();
    if (!targetUser) return setGrantError("请选择或输入目标成员账号编号");
    setGrantBusy(true);
    setGrantError("");
    try {
      if (api.isLive()) {
        await api.runCommand("platform.roles", { userId: targetUser, roles: grantRoles });
        await onSaved();
      }
      const roleNames = grantRoles.map((c) => ROLE_CODE_LABEL[c] ?? c).join(" / ");
      const targetLabel = formatMemberTargetLabel(targetUser, memberAccountIndex);
      onNotify(
        grantRoles.length > 0
          ? `已为账号 ${targetLabel} 授予岗位：${roleNames}`
          : `已清空账号 ${targetLabel} 的平台预置岗位`,
        "success",
      );
      onClose();
      setGrantUserId("");
    } catch (cause) {
      setGrantError(cause instanceof Error ? cause.message : "授予平台岗位失败");
    } finally {
      setGrantBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      title="授予平台预置岗位"
      dirty={Boolean(grantUserId.trim())}
      busy={grantBusy}
      onClose={() => !grantBusy && onClose()}
    >
      <form onSubmit={submitGrantPlatformRoles}>
        <AccountQuickPickBar accounts={knownAccounts} value={grantUserId} onSelect={setGrantUserId} />
        <label className="form-field mt-10">
          <span>目标成员账号编号 <em>*</em></span>
          <input
            value={grantUserId}
            onChange={(e) => setGrantUserId(e.target.value)}
            placeholder="点击上方快捷选择，或粘贴成员账号编号"
          />
        </label>
        {grantSelectedHint && <div className="selected-account-hint">{grantSelectedHint}</div>}
        <div className="form-field mt-14">
          <span>勾选要授予的平台岗位（可多选）</span>
          <div className="preset-role-checklist">
            {PLATFORM_PRESET_ROLE_OPTIONS.map((opt) => (
              <label className="preset-role-option" key={opt.code}>
                <input
                  type="checkbox"
                  checked={grantRoles.includes(opt.code)}
                  onChange={() => toggleGrantPreset(opt.code)}
                />
                <div><b>{opt.label}</b><small>{opt.desc}</small></div>
              </label>
            ))}
          </div>
        </div>
        {grantError && (
          <div className="form-error"><Icon name="alert" size={15} /><span>{grantError}</span></div>
        )}
        <div className="modal-form-actions">
          <button type="button" className="btn btn-secondary" disabled={grantBusy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={grantBusy}>
            {grantBusy ? "授权提交中…" : "确认授予岗位"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
