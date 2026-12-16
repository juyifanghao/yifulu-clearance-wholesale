import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Input, Modal, Space, Tag } from "antd";
import {
  PLATFORM_PRESET_ROLE_OPTIONS,
  ROLE_CODE_LABEL,
} from "../../../constants/domainLabels";
import {
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  type MemberAccountMeta,
  type RoleBindingMemberItem,
} from "../../../domain/permissionMembers";
import { useGrantPlatformRolesMutation } from "../../../queries/platform/platformGovernanceQueries";
import type { ToastMessage } from "../../../types";

const PLATFORM_PRESET_CODES = new Set<string>(
  PLATFORM_PRESET_ROLE_OPTIONS.map((opt) => opt.code),
);

function formatGrantMemberError(cause: unknown): string {
  const err = cause as { status?: number; code?: string } | undefined;
  if (err?.status === 404 || err?.code === "NOT_FOUND") {
    return "未找到对应的成员账号，请核对账号编号";
  }
  return cause instanceof Error ? cause.message : "授予平台岗位失败";
}

export function PlatformRoleGrantModal({
  open,
  liveUserId,
  bindings = [],
  knownAccounts,
  memberAccountIndex,
  onClose,
  onSaved,
  onNotify,
}: {
  open: boolean;
  liveUserId?: string;
  bindings?: readonly RoleBindingMemberItem[];
  knownAccounts: Array<[string, string]>;
  memberAccountIndex: Map<string, MemberAccountMeta>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [grantUserId, setGrantUserId] = useState("");
  const [grantRoles, setGrantRoles] = useState<string[]>([]);
  const [grantError, setGrantError] = useState("");

  const existingPlatformRolesByUser = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const binding of bindings) {
      if (binding.scopeType !== "PLATFORM" || !binding.enabled) continue;
      if (!PLATFORM_PRESET_CODES.has(binding.roleId)) continue;
      const prev = map.get(binding.ownerId) ?? [];
      if (!prev.includes(binding.roleId)) {
        map.set(binding.ownerId, [...prev, binding.roleId]);
      }
    }
    return map;
  }, [bindings]);

  useEffect(() => {
    if (!open) {
      setGrantUserId("");
      setGrantRoles([]);
      setGrantError("");
    } else {
      setGrantError("");
    }
  }, [open]);

  const handleTargetUserChange = (nextUserId: string) => {
    setGrantUserId(nextUserId);
    setGrantError("");
    const trimmed = nextUserId.trim();
    if (!trimmed) {
      setGrantRoles([]);
      return;
    }
    const existing = existingPlatformRolesByUser.get(trimmed);
    if (existing) {
      setGrantRoles([...existing]);
    } else if (memberAccountIndex.has(trimmed)) {
      setGrantRoles([]);
    }
  };

  const matchedExistingRoles = useMemo(() => {
    const trimmed = grantUserId.trim();
    return trimmed ? (existingPlatformRolesByUser.get(trimmed) ?? []) : [];
  }, [grantUserId, existingPlatformRolesByUser]);

  const grantSelectedHint = useMemo(
    () => formatSelectedAccountHint(grantUserId, memberAccountIndex),
    [grantUserId, memberAccountIndex],
  );

  const grantMutation = useGrantPlatformRolesMutation(liveUserId, {
    onSuccess: async (_res, vars) => {
      await onSaved();
      const roleNames = vars.roles
        .map((c) => ROLE_CODE_LABEL[c] ?? c)
        .join(" / ");
      const targetLabel = formatMemberTargetLabel(
        vars.userId,
        memberAccountIndex,
      );
      onNotify(
        vars.roles.length > 0
          ? `已为账号 ${targetLabel} 授予岗位：${roleNames}`
          : `已清空账号 ${targetLabel} 的平台预置岗位`,
        "success",
      );
      onClose();
      setGrantUserId("");
    },
    onError: (cause) => {
      setGrantError(formatGrantMemberError(cause));
    },
  });

  const toggleGrantPreset = (code: string) => {
    setGrantError("");
    setGrantRoles((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const submitGrantPlatformRoles = (event: FormEvent) => {
    event.preventDefault();
    const targetUser = grantUserId.trim();
    if (!targetUser) {
      setGrantError("请选择或输入目标成员账号编号");
      return;
    }
    setGrantError("");
    grantMutation.submit({ userId: targetUser, roles: grantRoles });
  };

  return (
    <Modal
      open={open}
      title="授予平台预置岗位"
      onCancel={() => !grantMutation.isPending && onClose()}
      footer={null}
      destroyOnHidden
    >
      <form className="space-y-4" onSubmit={submitGrantPlatformRoles}>
        <Alert
          type="info"
          showIcon
          title="提交将按当前勾选结果全量更新该账号的平台岗位（取消勾选将移除对应岗位）。"
        />

        {knownAccounts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-dense text-ink-muted">已知账号快捷填入：</div>
            <Space size={[6, 6]} wrap>
              {knownAccounts.map(([uid, name]) => (
                <Tag
                  key={uid}
                  color={grantUserId === uid ? "blue" : "default"}
                  className="m-0 cursor-pointer"
                  onClick={() => handleTargetUserChange(uid)}
                >
                  {name}
                </Tag>
              ))}
            </Space>
          </div>
        )}

        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            目标成员账号编号 <span className="text-status-danger">*</span>
          </div>
          <Input
            value={grantUserId}
            onChange={(e) => handleTargetUserChange(e.target.value)}
            placeholder="点击上方快捷选择，或粘贴成员账号编号"
          />
          {grantSelectedHint && (
            <div className="mt-1 text-caption text-ink-muted">
              {grantSelectedHint}
              {matchedExistingRoles.length > 0
                ? ` · 当前已持岗位：${matchedExistingRoles
                    .map((c) => ROLE_CODE_LABEL[c] ?? c)
                    .join(" / ")}`
                : ""}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-console font-medium text-ink-primary">
            勾选该账号保留的平台岗位（全量覆盖，可多选）
          </div>
          <div className="space-y-2">
            {PLATFORM_PRESET_ROLE_OPTIONS.map((opt) => {
              const checked = grantRoles.includes(opt.code);
              return (
                <label
                  key={opt.code}
                  className={[
                    "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition",
                    checked
                      ? "border-brand-platform bg-brand-platform-soft"
                      : "border-line bg-surface hover:border-line-strong",
                  ].join(" ")}
                >
                  <Checkbox
                    checked={checked}
                    onChange={() => toggleGrantPreset(opt.code)}
                  />
                  <div className="min-w-0">
                    <div className="text-console font-semibold text-ink-primary">
                      {ROLE_CODE_LABEL[opt.code] ?? opt.label}
                    </div>
                    <div className="text-caption text-ink-muted">
                      {opt.desc}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {matchedExistingRoles.length > 0 && grantRoles.length === 0 && (
          <Alert
            type="warning"
            showIcon
            title="当前未勾选任何岗位，确认提交后将清空该账号的全部平台预置岗位。"
          />
        )}

        {grantError && <Alert type="error" showIcon title={grantError} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={grantMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            loading={grantMutation.isPending}
          >
            确认授予岗位
          </Button>
        </div>
      </form>
    </Modal>
  );
}
