import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../../services/api";
import type { ToastMessage } from "../../../types";
import { Drawer, PermissionMatrix } from "../../../components/Overlays";
import { Icon } from "../../../components/ui";
import {
  MERCHANT_PERM_GROUPS,
  PLATFORM_PERM_GROUPS,
} from "../../../constants/domainLabels";

export interface RemoteRoleItem {
  id: string;
  code: string;
  name: string;
  scopeType: string;
  scopeId: string;
  permissions: string[];
  enabled: boolean;
}

export type RoleEditorTarget = {
  mode: "create" | "edit";
  role?: RemoteRoleItem;
};

export function RoleEditorDrawer({
  editor,
  isPlatform,
  merchantId,
  scopeLabel,
  onClose,
  onSaved,
  onNotify,
}: {
  editor: RoleEditorTarget | null;
  isPlatform: boolean;
  merchantId: string;
  scopeLabel: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [roleName, setRoleName] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [roleEnabled, setRoleEnabled] = useState(true);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState("");

  useEffect(() => {
    if (!editor) return;
    setRoleError("");
    if (editor.mode === "create") {
      setRoleName("");
      setRoleCode("");
      setRoleEnabled(true);
      setSelectedPermissions(
        isPlatform ? ["platform.catalog.manage"] : ["merchant.inventory.adjust"],
      );
    } else if (editor.role) {
      setRoleName(editor.role.name);
      setRoleCode(editor.role.code);
      setRoleEnabled(editor.role.enabled);
      setSelectedPermissions([...editor.role.permissions]);
    }
  }, [editor, isPlatform]);

  const permGroups = isPlatform ? PLATFORM_PERM_GROUPS : MERCHANT_PERM_GROUPS;

  const togglePermission = (code: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const togglePermGroup = (groupCodes: readonly string[]) => {
    const allChecked = groupCodes.every((c) => selectedPermissions.includes(c));
    setSelectedPermissions((prev) =>
      allChecked
        ? prev.filter((c) => !groupCodes.includes(c))
        : Array.from(new Set([...prev, ...groupCodes])),
    );
  };

  const submitRoleForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor) return;
    if (!roleName.trim()) return setRoleError("请填写角色中文名称");
    if (editor.mode === "create" && !roleCode.trim()) {
      return setRoleError("请填写角色编码标识（如 CATALOG_AUDITOR）");
    }
    if (selectedPermissions.length === 0) return setRoleError("请至少勾选一项业务权限");
    setRoleBusy(true);
    setRoleError("");
    try {
      if (editor.mode === "create") {
        const normalizedCode = roleCode.trim().toUpperCase();
        if (api.isLive()) {
          await api.runCommand("role.create", {
            scopeType: isPlatform ? "PLATFORM" : "MERCHANT",
            scopeId: isPlatform ? "" : merchantId,
            code: normalizedCode,
            name: roleName.trim(),
            permissions: selectedPermissions,
          });
          await onSaved();
        }
        onNotify(`角色「${roleName.trim()}」已创建`, "success");
      } else if (editor.role) {
        if (api.isLive()) {
          await api.runCommand("role.update", {
            roleId: editor.role.id,
            name: roleName.trim(),
            permissions: selectedPermissions,
            enabled: roleEnabled,
          });
          await onSaved();
        }
        onNotify(`角色「${roleName.trim()}」权限已更新`, "success");
      }
      onClose();
    } catch (cause) {
      setRoleError(cause instanceof Error ? cause.message : "角色保存失败，请重试");
    } finally {
      setRoleBusy(false);
    }
  };

  const isRoleDrawerDirty = useMemo(() => {
    if (!editor) return false;
    if (editor.mode === "create") return Boolean(roleName.trim() || roleCode.trim());
    const orig = editor.role;
    if (!orig) return false;
    if (roleName.trim() !== orig.name || roleEnabled !== orig.enabled) return true;
    return (
      selectedPermissions.length !== orig.permissions.length ||
      selectedPermissions.some((p) => !orig.permissions.includes(p))
    );
  }, [editor, roleName, roleCode, roleEnabled, selectedPermissions]);

  return (
    <Drawer
      open={Boolean(editor)}
      width="lg"
      dirty={isRoleDrawerDirty}
      busy={roleBusy}
      title={editor?.mode === "edit" ? `编辑角色权限 · ${editor.role?.name ?? ""}` : "新建自定义角色"}
      subtitle={`已勾选 ${selectedPermissions.length} 项权限 · 适用范围：${scopeLabel}`}
      onClose={() => !roleBusy && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-secondary" disabled={roleBusy} onClick={onClose}>
            取消
          </button>
          <button type="submit" form="role-matrix-form" className="btn btn-primary" disabled={roleBusy}>
            {roleBusy ? "保存中…" : editor?.mode === "edit" ? "保存角色变更" : "创建角色"}
          </button>
        </>
      }
    >
      {editor && (
        <form id="role-matrix-form" onSubmit={submitRoleForm}>
          <div className="form-grid">
            <label className="form-field">
              <span>角色名称 <em>*</em></span>
              <input value={roleName} onChange={(event) => setRoleName(event.target.value)} placeholder="例如：商品巡检专员" />
            </label>
            <label className="form-field">
              <span>角色编码 <em>*</em></span>
              <input
                value={roleCode}
                disabled={editor.mode === "edit"}
                onChange={(event) => setRoleCode(event.target.value.toUpperCase())}
                placeholder="大写英文，如 CATALOG_AUDITOR"
              />
            </label>
            {editor.mode === "edit" && (
              <div className="form-field full">
                <span>角色状态</span>
                <div className="check-group">
                  <label>
                    <input type="checkbox" checked={roleEnabled} onChange={(e) => setRoleEnabled(e.target.checked)} />
                    保持启用该角色（停用后无法新增绑定）
                  </label>
                </div>
              </div>
            )}
          </div>
          <PermissionMatrix
            groups={permGroups}
            selected={selectedPermissions}
            onToggleCode={togglePermission}
            onToggleGroup={togglePermGroup}
          />
          {roleError && (
            <div className="form-error"><Icon name="alert" size={15} /><span>{roleError}</span></div>
          )}
        </form>
      )}
    </Drawer>
  );
}
