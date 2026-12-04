import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  type MemberAccountMeta,
} from "../../../domain/permissionMembers";
import { api } from "../../../services/api";
import type { ToastMessage } from "../../../types";
import {
  AccountQuickPickBar,
  ModalDialog,
  PresetReasonPills,
} from "../../../components/Overlays";
import { Icon } from "../../../components/ui";
import { USER_STATUS_PRESETS } from "../../../constants/domainLabels";

export interface UserStatusRequest {
  prefillUserId: string;
  enableAccount: boolean;
}

export function UserStatusModal({
  request,
  isPlatform,
  liveUserId,
  manageableStatusAccounts,
  memberAccountIndex,
  onClose,
  onSaved,
  onNotify,
}: {
  request: UserStatusRequest | null;
  isPlatform: boolean;
  liveUserId?: string;
  manageableStatusAccounts: Array<[string, string]>;
  memberAccountIndex: Map<string, MemberAccountMeta>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [statusUserId, setStatusUserId] = useState("");
  const [statusEnabled, setStatusEnabled] = useState(false);
  const [statusReason, setStatusReason] = useState("");
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    if (!request) return;
    setStatusError("");
    setStatusUserId(request.prefillUserId);
    setStatusEnabled(request.enableAccount);
    setStatusReason(
      request.enableAccount ? USER_STATUS_PRESETS.enable[0] : USER_STATUS_PRESETS.disable[0],
    );
  }, [request]);

  const statusSelectedHint = useMemo(
    () => formatSelectedAccountHint(statusUserId, memberAccountIndex),
    [statusUserId, memberAccountIndex],
  );

  const submitUserStatusChange = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = statusUserId.trim();
    const reasonText = statusReason.trim();
    if (!targetUser) return setStatusError("请选择或输入目标账号编号");
    if (liveUserId && targetUser === liveUserId) {
      return setStatusError("不能停用或变更当前正在登录的管理员账号");
    }
    if (!reasonText) return setStatusError("请填写账号状态变更的审计原因");
    setStatusBusy(true);
    setStatusError("");
    try {
      if (api.isLive()) {
        await api.runCommand("platform.userStatus", {
          userId: targetUser, enabled: statusEnabled, reason: reasonText,
        });
        await onSaved();
      }
      const targetLabel = formatMemberTargetLabel(targetUser, memberAccountIndex);
      onNotify(
        statusEnabled
          ? `账号 ${targetLabel} 已恢复`
          : `账号 ${targetLabel} 已停用`,
        statusEnabled ? "success" : "info",
      );
      onClose();
      setStatusUserId("");
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : "账号状态变更失败");
    } finally {
      setStatusBusy(false);
    }
  };

  return (
    <ModalDialog
      open={Boolean(request && isPlatform)}
      title="停用 / 恢复账号"
      dirty={Boolean(statusUserId.trim())}
      busy={statusBusy}
      onClose={() => !statusBusy && onClose()}
    >
      <form onSubmit={submitUserStatusChange}>
        <AccountQuickPickBar
          accounts={manageableStatusAccounts}
          value={statusUserId}
          onSelect={setStatusUserId}
          label="快捷选择成员："
        />
        <label className="form-field mt-10">
          <span>目标账号 <em>*</em></span>
          <input
            value={statusUserId}
            onChange={(e) => setStatusUserId(e.target.value)}
            placeholder="选择上方账号或输入用户账号 ID"
          />
        </label>
        {statusSelectedHint && <div className="selected-account-hint">{statusSelectedHint}</div>}
        <div className="segmented modal-segmented mt-12">
          <button
            type="button"
            className={!statusEnabled ? "selected" : ""}
            onClick={() => {
              setStatusEnabled(false);
              if (USER_STATUS_PRESETS.enable.includes(statusReason)) setStatusReason(USER_STATUS_PRESETS.disable[0]);
            }}
          >
            停用账号
          </button>
          <button
            type="button"
            className={statusEnabled ? "selected" : ""}
            onClick={() => {
              setStatusEnabled(true);
              if (USER_STATUS_PRESETS.disable.includes(statusReason)) setStatusReason(USER_STATUS_PRESETS.enable[0]);
            }}
          >
            恢复账号
          </button>
        </div>
        <div className="mt-12">
          <PresetReasonPills
            options={statusEnabled ? USER_STATUS_PRESETS.enable : USER_STATUS_PRESETS.disable}
            value={statusReason}
            onSelect={setStatusReason}
            label="常用原因："
          />
          <label className="form-field mt-10">
            <span>变更原因 <em>*</em></span>
            <textarea
              rows={3}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder="填写操作原因，将记入操作日志"
            />
          </label>
        </div>
        {statusError && (
          <div className="form-error"><Icon name="alert" size={15} /><span>{statusError}</span></div>
        )}
        <div className="modal-form-actions">
          <button type="button" className="btn btn-secondary" disabled={statusBusy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className={`btn ${statusEnabled ? "btn-primary" : "btn-danger"}`} disabled={statusBusy}>
            {statusBusy ? "执行中…" : statusEnabled ? "确认恢复账号" : "确认停用账号"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
