import { Button, Card, Drawer, Tag } from "antd";
import { PERMISSION_LABELS } from "../../../components/primitives";
import {
  MERCHANT_PERM_GROUPS,
  PLATFORM_PERM_GROUPS,
  ROLE_CODE_LABEL,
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
  mode: "view";
  role: RemoteRoleItem;
};

export function RoleEditorDrawer({
  editor,
  isPlatform,
  scopeLabel,
  onClose,
}: {
  editor: RoleEditorTarget | null;
  isPlatform: boolean;
  scopeLabel: string;
  onClose: () => void;
}) {
  const role = editor?.role;
  const selectedPermissions = role?.permissions ?? [];
  const permGroups = isPlatform ? PLATFORM_PERM_GROUPS : MERCHANT_PERM_GROUPS;

  return (
    <Drawer
      open={Boolean(role)}
      size="large"
      destroyOnHidden
      title={
        role
          ? `岗位权限矩阵 · ${ROLE_CODE_LABEL[role.code] ?? role.name}`
          : "岗位权限矩阵"
      }
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end">
          <Button onClick={onClose}>关闭</Button>
        </div>
      }
    >
      {role && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-dense text-ink-muted">
            <span>
              固定内置岗位编码：
              <strong className="text-ink-primary">{role.code}</strong>
            </span>
            <span>·</span>
            <span>包含 {selectedPermissions.length} 项权限</span>
            <span>·</span>
            <span>适用范围：{scopeLabel}</span>
          </div>

          <div className="space-y-3">
            {permGroups.map((group) => {
              const matched = group.codes.filter((c) =>
                selectedPermissions.includes(c),
              );
              return (
                <Card
                  key={group.title}
                  size="small"
                  title={
                    <span className="text-console">
                      {group.title}{" "}
                      <span className="font-normal text-ink-muted">
                        （{matched.length}/{group.codes.length}）
                      </span>
                    </span>
                  }
                  className="border-line"
                >
                  <div className="flex flex-wrap gap-2">
                    {group.codes.map((permission) => {
                      const granted = selectedPermissions.includes(permission);
                      return (
                        <Tag
                          key={permission}
                          color={granted ? "blue" : "default"}
                          className="m-0"
                        >
                          {PERMISSION_LABELS[permission] ?? permission}
                        </Tag>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </Drawer>
  );
}
