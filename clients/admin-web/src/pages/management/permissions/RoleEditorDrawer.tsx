import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, Checkbox, Drawer, Input, Switch } from "antd";
import { PERMISSION_LABELS } from "../../../components/primitives";
import {
  MERCHANT_PERM_GROUPS,
  PLATFORM_PERM_GROUPS,
} from "../../../constants/domainLabels";
import {
  useCreateRoleMutation,
  useUpdateRoleMutation,
} from "../../../queries/platform/platformGovernanceQueries";
import type { ToastMessage } from "../../../types";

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
  liveUserId,
  merchantId,
  scopeLabel,
  onClose,
  onSaved,
  onNotify,
}: {
  editor: RoleEditorTarget | null;
  isPlatform: boolean;
  liveUserId?: string;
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

  const createMutation = useCreateRoleMutation(
    liveUserId,
    { isPlatform, merchantId },
    {
      onSuccess: async (_res, vars) => {
        await onSaved();
        onNotify(`角色「${vars.name}」已创建`, "success");
        onClose();
      },
      onError: (cause) => {
        setRoleError(
          cause instanceof Error ? cause.message : "角色保存失败，请重试",
        );
      },
    },
  );

  const updateMutation = useUpdateRoleMutation(
    liveUserId,
    { isPlatform, merchantId },
    {
      onSuccess: async (_res, vars) => {
        await onSaved();
        onNotify(`角色「${vars.name}」权限已更新`, "success");
        onClose();
      },
      onError: (cause) => {
        setRoleError(
          cause instanceof Error ? cause.message : "角色保存失败，请重试",
        );
      },
    },
  );

  const roleBusy = createMutation.isPending || updateMutation.isPending;
  const permGroups = isPlatform ? PLATFORM_PERM_GROUPS : MERCHANT_PERM_GROUPS;

  const togglePermission = (code: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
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

  const submitRoleForm = (event: FormEvent) => {
    event.preventDefault();
    if (!editor) return;
    if (!roleName.trim()) {
      setRoleError("请填写角色中文名称");
      return;
    }
    if (editor.mode === "create" && !roleCode.trim()) {
      setRoleError("请填写角色编码标识（如 CATALOG_AUDITOR）");
      return;
    }
    if (selectedPermissions.length === 0) {
      setRoleError("请至少勾选一项业务权限");
      return;
    }
    setRoleError("");
    if (editor.mode === "create") {
      createMutation.submit({
        scopeType: isPlatform ? "PLATFORM" : "MERCHANT",
        scopeId: isPlatform ? "" : merchantId,
        code: roleCode.trim().toUpperCase(),
        name: roleName.trim(),
        permissions: selectedPermissions,
      });
    } else if (editor.role) {
      updateMutation.submit({
        roleId: editor.role.id,
        name: roleName.trim(),
        permissions: selectedPermissions,
        enabled: roleEnabled,
      });
    }
  };

  return (
    <Drawer
      open={Boolean(editor)}
      size="large"
      title={
        editor?.mode === "edit"
          ? `编辑角色权限 · ${editor.role?.name ?? ""}`
          : "新建自定义角色"
      }
      onClose={() => !roleBusy && onClose()}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={roleBusy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            form="role-matrix-form"
            loading={roleBusy}
          >
            {editor?.mode === "edit" ? "保存角色变更" : "创建角色"}
          </Button>
        </div>
      }
    >
      {editor && (
        <form
          id="role-matrix-form"
          className="space-y-4"
          onSubmit={submitRoleForm}
        >
          <div className="text-dense text-ink-muted">
            已勾选 {selectedPermissions.length} 项权限 · 适用范围：{scopeLabel}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                角色名称 <span className="text-status-danger">*</span>
              </div>
              <Input
                value={roleName}
                onChange={(event) => setRoleName(event.target.value)}
                placeholder="例如：商品巡检专员"
              />
            </div>
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                角色编码 <span className="text-status-danger">*</span>
              </div>
              <Input
                value={roleCode}
                disabled={editor.mode === "edit"}
                onChange={(event) =>
                  setRoleCode(event.target.value.toUpperCase())
                }
                placeholder="大写英文，如 CATALOG_AUDITOR"
              />
            </div>
          </div>

          {editor.mode === "edit" && (
            <div className="flex items-center justify-between rounded-lg border border-line bg-canvas-subtle px-3.5 py-2.5">
              <div>
                <div className="text-console font-medium text-ink-primary">
                  角色启用状态
                </div>
                <div className="text-caption text-ink-muted">
                  保持启用该角色（停用后无法新增绑定）
                </div>
              </div>
              <Switch checked={roleEnabled} onChange={setRoleEnabled} />
            </div>
          )}

          <div className="space-y-3">
            {permGroups.map((group) => {
              const checkedCount = group.codes.filter((c) =>
                selectedPermissions.includes(c),
              ).length;
              const allChecked = checkedCount === group.codes.length;
              return (
                <Card
                  key={group.title}
                  size="small"
                  title={
                    <span className="text-console">
                      {group.title}{" "}
                      <span className="font-normal text-ink-muted">
                        （{checkedCount}/{group.codes.length}）
                      </span>
                    </span>
                  }
                  extra={
                    <Button
                      type="link"
                      size="small"
                      onClick={() => togglePermGroup(group.codes)}
                    >
                      {allChecked ? "清空本组" : "全选本组"}
                    </Button>
                  }
                  className="border-line"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {group.codes.map((permission) => {
                      const checked = selectedPermissions.includes(permission);
                      return (
                        <Checkbox
                          key={permission}
                          checked={checked}
                          onChange={() => togglePermission(permission)}
                        >
                          <span className="text-console text-ink-primary">
                            {PERMISSION_LABELS[permission] ?? permission}
                          </span>
                        </Checkbox>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>

          {roleError && <Alert type="error" showIcon title={roleError} />}
        </form>
      )}
    </Drawer>
  );
}
