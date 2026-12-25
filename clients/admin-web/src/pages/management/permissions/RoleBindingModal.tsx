import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Input, Modal, Select, Space, Tag } from "antd";
import { ROLE_CODE_LABEL } from "../../../constants/domainLabels";
import {
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  type MemberAccountMeta,
} from "../../../domain/permissionMembers";
import { useRoleBindingMutation } from "../../../queries/platform/platformGovernanceQueries";
import type { Merchant, ToastMessage } from "../../../types";
import { shortId } from "../../../utils/format";
import type { RemoteRoleItem } from "./RoleEditorDrawer";

export interface RoleBindRequest {
  defaultScopeType: "PLATFORM" | "MERCHANT";
  defaultScopeId: string;
  defaultRoleId: string;
  prefillUserId: string;
}

function formatRoleBindingError(cause: unknown): string {
  const err = cause as { status?: number; code?: string } | undefined;
  if (err?.status === 404 || err?.code === "NOT_FOUND") {
    return "未找到对应的成员账号或角色，请核对账号编号";
  }
  return cause instanceof Error ? cause.message : "角色绑定变更失败";
}

export function RoleBindingModal({
  request,
  isPlatform,
  liveUserId,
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
  liveUserId?: string;
  merchantId: string;
  merchants: ReadonlyArray<Pick<Merchant, "id" | "name">>;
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
  const [adminGrantConfirmed, setAdminGrantConfirmed] = useState(false);
  const [bindError, setBindError] = useState("");

  useEffect(() => {
    if (!request) return;
    setBindError("");
    setAdminGrantConfirmed(false);
    setBindScopeType(isPlatform ? "PLATFORM" : "MERCHANT");
    setBindScopeId(isPlatform ? "" : request.defaultScopeId || merchantId || merchants[0]?.id || "");
    setBindRoleId(request.defaultRoleId);
    setBindUserId(request.prefillUserId);
  }, [request, isPlatform, merchantId, merchants]);

  const selectedRole = useMemo(
    () => roleById.get(bindRoleId.trim()),
    [roleById, bindRoleId],
  );
  const isGrantingAdmin =
    bindScopeType === "PLATFORM" &&
    (selectedRole?.code === "ADMIN" || bindRoleId.trim() === "ADMIN");

  const bindSelectedHint = useMemo(
    () => formatSelectedAccountHint(bindUserId, memberAccountIndex),
    [bindUserId, memberAccountIndex],
  );

  const bindingMutation = useRoleBindingMutation(
    liveUserId,
    { isPlatform, merchantId },
    {
      onSuccess: async (_res, vars) => {
        await onSaved();
        const rObj = roleById.get(vars.roleId);
        const rName = rObj
          ? (ROLE_CODE_LABEL[rObj.code] ?? rObj.name)
          : shortId(vars.roleId, 6);
        const targetLabel = formatMemberTargetLabel(
          vars.userId,
          memberAccountIndex,
        );
        onNotify(`已将角色「${rName}」分配给成员 ${targetLabel}`, "success");
        onClose();
        setBindUserId("");
      },
      onError: (cause) => {
        setBindError(formatRoleBindingError(cause));
      },
    },
  );

  const submitRoleBinding = (event: FormEvent) => {
    event.preventDefault();
    const targetUser = bindUserId.trim();
    const targetRole = bindRoleId.trim();
    const effectiveScopeId =
      bindScopeType === "PLATFORM" ? "" : bindScopeId.trim();
    if (!targetUser) {
      setBindError("请选择或输入目标成员账号编号");
      return;
    }
    if (!targetRole) {
      setBindError("请选择要分配的角色");
      return;
    }
    if (bindScopeType === "MERCHANT" && !effectiveScopeId) {
      setBindError("商家范围授权请选择对应的所属店铺");
      return;
    }
    if (isGrantingAdmin && !adminGrantConfirmed) {
      setBindError("授予「系统管理员」属于高危提权操作，请先勾选下方二次确认");
      return;
    }
    setBindError("");
    bindingMutation.submit({
      userId: targetUser,
      roleId: targetRole,
      scopeType: bindScopeType,
      scopeId: effectiveScopeId,
      enabled: true,
    });
  };

  return (
    <Modal
      open={Boolean(request)}
      title="分配角色成员"
      onCancel={() => !bindingMutation.isPending && onClose()}
      footer={null}
      destroyOnHidden
    >
      <form className="space-y-4" onSubmit={submitRoleBinding}>
        {knownAccounts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-dense text-ink-muted">已知成员快捷填入：</div>
            <Space size={[6, 6]} wrap>
              {knownAccounts.map(([uid, name]) => (
                <Tag
                  key={uid}
                  color={bindUserId === uid ? "blue" : "default"}
                  className="m-0 cursor-pointer"
                  onClick={() => {
                    setBindUserId(uid);
                    setAdminGrantConfirmed(false);
                    setBindError("");
                  }}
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
            value={bindUserId}
            onChange={(e) => {
              setBindUserId(e.target.value);
              setAdminGrantConfirmed(false);
              setBindError("");
            }}
            placeholder="点击上方快捷选择，或粘贴成员账号编号"
          />
          {bindSelectedHint && (
            <div className="mt-1 text-caption text-ink-muted">
              {bindSelectedHint}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              适用范围 <span className="text-status-danger">*</span>
            </div>
            <Select
              value={bindScopeType}
              className="w-full"
              disabled
              options={
                isPlatform
                  ? [{ label: "平台全局", value: "PLATFORM" as const }]
                  : [{ label: "指定商家", value: "MERCHANT" as const }]
              }
            />
          </div>

          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              所属商家
              {bindScopeType === "MERCHANT" && (
                <span className="text-status-danger"> *</span>
              )}
            </div>
            {bindScopeType === "PLATFORM" ? (
              <Input value="平台全局" disabled readOnly />
            ) : merchants.length > 1 ? (
              <Select
                value={bindScopeId || undefined}
                placeholder="-- 请选择商家 --"
                onChange={(val) => {
                  setBindScopeId(val);
                  setBindError("");
                }}
                className="w-full"
                options={merchants.map((m) => ({ label: m.name, value: m.id }))}
              />
            ) : (
              <Input
                value={
                  merchants.find((m) => m.id === bindScopeId)?.name ??
                  merchants[0]?.name ??
                  "当前经营店铺"
                }
                disabled
                readOnly
              />
            )}
          </div>
        </div>

        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            选择分配角色 <span className="text-status-danger">*</span>
          </div>
          {remoteRoles.length > 0 ? (
            <Select
              value={bindRoleId || undefined}
              placeholder="-- 请选择角色 --"
              onChange={(val) => {
                setBindRoleId(val);
                setAdminGrantConfirmed(false);
                setBindError("");
              }}
              className="w-full"
              options={remoteRoles.map((r) => ({
                label: `${ROLE_CODE_LABEL[r.code] ?? r.name}（${r.permissions.length} 项权限）`,
                value: r.id,
              }))}
            />
          ) : (
            <Input
              value={bindRoleId}
              onChange={(e) => {
                setBindRoleId(e.target.value);
                setAdminGrantConfirmed(false);
                setBindError("");
              }}
              placeholder="请先新建角色"
            />
          )}
        </div>

        {isGrantingAdmin && (
          <div className="space-y-2">
            <Alert
              type="warning"
              showIcon
              title="高危提权警示：授予「系统管理员」将赋予目标账号全平台最高管理权限（含财务审批、角色授权与账号启停），请务必二次核对目标成员身份。"
            />
            <Checkbox
              checked={adminGrantConfirmed}
              onChange={(e) => {
                setAdminGrantConfirmed(e.target.checked);
                setBindError("");
              }}
            >
              我已核对目标账号，确认授予系统管理员最高权限
            </Checkbox>
          </div>
        )}

        {bindError && <Alert type="error" showIcon title={bindError} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={bindingMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            loading={bindingMutation.isPending}
          >
            确认提交授权
          </Button>
        </div>
      </form>
    </Modal>
  );
}
