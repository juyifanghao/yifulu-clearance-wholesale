import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  type MemberAccountMeta,
} from "../../../domain/permissionMembers";
import { api } from "../../../services/api";
import type { Merchant, ToastMessage } from "../../../types";
import { AccountQuickPickBar, ModalDialog } from "../../../components/Overlays";
import { Icon, shortId } from "../../../components/ui";
import { ROLE_CODE_LABEL } from "../../../constants/domainLabels";
import type { RemoteRoleItem } from "./RoleEditorDrawer";

export interface RoleBindRequest {
  defaultScopeType: "PLATFORM" | "MERCHANT";
  defaultScopeId: string;
  defaultRoleId: string;
  prefillUserId: string;
}

export function RoleBindingModal({
  request,
  isPlatform,
  merchantId,
  merchants,
  remoteRoles,
  roleById,
  knownAccounts,
  memberAccountIndex,
  onClose,
  onSaved,
  onNotify,
}: {
  request: RoleBindRequest | null;
  isPlatform: boolean;
  merchantId: string;
  merchants: Merchant[];
  remoteRoles: RemoteRoleItem[];
  roleById: Map<string, RemoteRoleItem>;
  knownAccounts: Array<[string, string]>;
  memberAccountIndex: Map<string, MemberAccountMeta>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [bindUserId, setBindUserId] = useState("");
  const [bindScopeType, setBindScopeType] = useState<"PLATFORM" | "MERCHANT">(
    isPlatform ? "PLATFORM" : "MERCHANT",
  );
  const [bindScopeId, setBindScopeId] = useState("");
  const [bindRoleId, setBindRoleId] = useState("");
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState("");

  useEffect(() => {
    if (!request) return;
    setBindError("");
    setBindScopeType(request.defaultScopeType);
    setBindScopeId(request.defaultScopeId);
    setBindRoleId(request.defaultRoleId);
    setBindUserId(request.prefillUserId);
  }, [request]);

  const bindSelectedHint = useMemo(
    () => formatSelectedAccountHint(bindUserId, memberAccountIndex),
    [bindUserId, memberAccountIndex],
  );

  const submitRoleBinding = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = bindUserId.trim();
    const targetRole = bindRoleId.trim();
    const effectiveScopeId = bindScopeType === "PLATFORM" ? "" : bindScopeId.trim();
    if (!targetUser) return setBindError("请选择或输入目标成员账号编号");
    if (!targetRole) return setBindError("请选择要分配的角色");
    if (bindScopeType === "MERCHANT" && !effectiveScopeId) {
      return setBindError("商家范围授权请选择对应的所属店铺");
    }
    setBindBusy(true);
    setBindError("");
    try {
      if (api.isLive()) {
        await api.runCommand("role.binding", {
          userId: targetUser, roleId: targetRole, scopeType: bindScopeType,
          scopeId: effectiveScopeId, enabled: true,
        });
        await onSaved();
      }
      const rObj = roleById.get(targetRole);
      const rName = rObj ? (ROLE_CODE_LABEL[rObj.code] ?? rObj.name) : shortId(targetRole, 6);
      const targetLabel = formatMemberTargetLabel(targetUser, memberAccountIndex);
      onNotify(`已将角色「${rName}」分配给成员 ${targetLabel}`, "success");
      onClose();
      setBindUserId("");
    } catch (cause) {
      setBindError(cause instanceof Error ? cause.message : "角色绑定变更失败");
    } finally {
      setBindBusy(false);
    }
  };

  return (
    <ModalDialog
      open={Boolean(request)}
      title="分配角色成员"
      dirty={Boolean(bindUserId.trim())}
      busy={bindBusy}
      onClose={() => !bindBusy && onClose()}
    >
      <form onSubmit={submitRoleBinding}>
        <AccountQuickPickBar accounts={knownAccounts} value={bindUserId} onSelect={setBindUserId} label="已知成员快捷填入：" />
        <div className="form-grid mt-10">
          <label className="form-field full">
            <span>目标成员账号编号 <em>*</em></span>
            <input
              value={bindUserId}
              onChange={(e) => setBindUserId(e.target.value)}
              placeholder="点击上方快捷选择，或粘贴成员账号编号"
            />
            {bindSelectedHint && <div className="selected-account-hint">{bindSelectedHint}</div>}
          </label>
          <label className="form-field">
            <span>适用范围 <em>*</em></span>
            <select
              value={bindScopeType}
              onChange={(e) => {
                const next = e.target.value as "PLATFORM" | "MERCHANT";
                setBindScopeType(next);
                if (next === "PLATFORM") setBindScopeId("");
                else if (!bindScopeId) setBindScopeId(merchantId || merchants[0]?.id || "");
              }}
            >
              {isPlatform && <option value="PLATFORM">平台全局</option>}
              <option value="MERCHANT">指定商家</option>
            </select>
          </label>
          <label className="form-field">
            <span>所属商家{bindScopeType === "MERCHANT" && <em> *</em>}</span>
            {bindScopeType === "PLATFORM" ? (
              <input value="平台全局" disabled readOnly />
            ) : merchants.length > 0 ? (
              <select value={bindScopeId} onChange={(e) => setBindScopeId(e.target.value)}>
                <option value="">-- 请选择商家 --</option>
                {merchants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            ) : (
              <input value={bindScopeId} onChange={(e) => setBindScopeId(e.target.value)} placeholder="输入所属商家编号" />
            )}
          </label>
          <label className="form-field full">
            <span>选择分配角色 <em>*</em></span>
            {remoteRoles.length > 0 ? (
              <select value={bindRoleId} onChange={(e) => setBindRoleId(e.target.value)}>
                <option value="">-- 请选择角色 --</option>
                {remoteRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {ROLE_CODE_LABEL[r.code] ?? r.name}（{r.permissions.length} 项权限）
                  </option>
                ))}
              </select>
            ) : (
              <input value={bindRoleId} onChange={(e) => setBindRoleId(e.target.value)} placeholder="请先新建角色" />
            )}
          </label>
        </div>
        {bindError && (
          <div className="form-error"><Icon name="alert" size={15} /><span>{bindError}</span></div>
        )}
        <div className="modal-form-actions">
          <button type="button" className="btn btn-secondary" disabled={bindBusy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={bindBusy}>
            {bindBusy ? "保存中…" : "确认提交授权"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
