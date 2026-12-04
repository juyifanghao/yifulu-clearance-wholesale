import type { CommandResponsesRoleDefinition, EnrichedROLE_BINDINGSStaff } from "../../generated/contracts";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, isPlatformAdmin } from "../../domain/accessControl";
import {
  buildMemberAccountIndex,
  buildQuickPickAccounts,
  formatMemberTargetLabel,
  normalizeRoleBindingItem,
  type RoleBindingMemberItem,
} from "../../domain/permissionMembers";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../services/api";
import type { LiveUser, Merchant, ToastMessage } from "../../types";
import { Icon, PageTitle, QueryErrorBanner } from "../../components/ui";
import { ROLE_CODE_LABEL } from "../../constants/domainLabels";
import { classifyQueryError, type QueryErrorInfo } from "../../utils/useRequestEpoch";
import { RoleBindingsSection } from "../../components/RoleBindingsSection";
import { PlatformRoleGrantModal } from "./permissions/PlatformRoleGrantModal";
import { RoleBindingModal, type RoleBindRequest } from "./permissions/RoleBindingModal";
import { RoleEditorDrawer, type RemoteRoleItem, type RoleEditorTarget } from "./permissions/RoleEditorDrawer";
import { UserStatusModal, type UserStatusRequest } from "./permissions/UserStatusModal";

const DEMO_PLATFORM_ROLES = [
  { id: "demo-admin", name: "平台管理员", scope: "平台全局", members: 2, permissions: 10, color: "blue", bindableRoleId: "role_demo_admin", editableRole: undefined },
  { id: "demo-reviewer", name: "准入与商品审核员", scope: "平台全局", members: 4, permissions: 4, color: "purple", bindableRoleId: "role_demo_reviewer", editableRole: undefined },
  { id: "demo-finance", name: "财务核验员", scope: "平台全局", members: 2, permissions: 2, color: "orange", bindableRoleId: "role_demo_finance", editableRole: undefined },
  { id: "demo-support", name: "售后与客服专员", scope: "平台全局", members: 3, permissions: 2, color: "green", bindableRoleId: "role_demo_support", editableRole: undefined },
];

export function PermissionsPage({
  access = ANONYMOUS_ACCESS,
  isPlatform,
  liveUser,
  merchantId: activeMerchantId,
  merchants = [],
  onNotify,
}: {
  access?: AccessContext;
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  merchantId?: string;
  merchants?: Merchant[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [roleEditor, setRoleEditor] = useState<RoleEditorTarget | null>(null);
  const [grantModal, setGrantModal] = useState(false);
  const [bindModal, setBindModal] = useState<RoleBindRequest | null>(null);
  const [statusModal, setStatusModal] = useState<UserStatusRequest | null>(null);
  const [remoteRoles, setRemoteRoles] = useState<RemoteRoleItem[]>([]);
  const [remoteBindings, setRemoteBindings] = useState<RoleBindingMemberItem[]>([]);
  const [bindingKeyword, setBindingKeyword] = useState("");
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);

  const currentMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return liveUser.merchants.find((m) => m.id === activeMerchantId) ?? liveUser.merchants[0];
  }, [liveUser, activeMerchantId]);

  const merchantId = currentMerchant?.id ?? "";
  const liveRoles = isPlatform ? (liveUser?.platformRoles ?? []) : (currentMerchant?.roles ?? []);
  const livePermissions = isPlatform ? (liveUser?.permissions ?? []) : (currentMerchant?.permissions ?? []);
  const isAdmin = isPlatformAdmin(access);
  const canManageRoles = hasPermission(access, isPlatform ? "platform.role.manage" : "merchant.staff.manage");

  const merchantNameById = useMemo(() => new Map(merchants.map((m) => [m.id, m.name])), [merchants]);

  const loadGovernanceRoles = useCallback(async () => {
    if (!api.isLive() || !canManageRoles) {
      setRemoteRoles([]);
      setRemoteBindings([]);
      setLoadError(null);
      return;
    }
    setLoadError(null);
    const scope = isPlatform ? "platform" : "merchant";
    const targetMerchant = isPlatform ? undefined : merchantId;
    const [rolesRes, bindingsRes] = await Promise.allSettled([
      api.query<CommandResponsesRoleDefinition>("roles", scope, targetMerchant),
      api.query<EnrichedROLE_BINDINGSStaff>("roleBindings", scope, targetMerchant, undefined, undefined, { enrich: true }),
    ]);
    const failure = [rolesRes, bindingsRes].find(
      (res): res is PromiseRejectedResult =>
        res.status === "rejected" &&
        (res.reason as { code?: string } | undefined)?.code !== "FORBIDDEN",
    );
    if (failure) {
      setLoadError(classifyQueryError(failure.reason, "读取角色与成员授权记录失败，请稍后重试"));
    }
    if (rolesRes.status === "fulfilled") {
      setRemoteRoles(
        rolesRes.value.items.map((item) => ({
          id: String(item.id ?? ""),
          code: String(item.code ?? item.id ?? ""),
          name: String(item.name ?? item.code ?? "自定义角色"),
          scopeType: String(item.scopeType ?? (isPlatform ? "PLATFORM" : "MERCHANT")),
          scopeId: String(item.scopeId ?? ""),
          permissions: Array.isArray(item.permissions) ? item.permissions : [],
          enabled: item.enabled !== false,
        })),
      );
    }
    if (bindingsRes.status === "fulfilled") {
      setRemoteBindings(bindingsRes.value.items.map(normalizeRoleBindingItem));
    }
  }, [isPlatform, merchantId, canManageRoles]);

  useEffect(() => {
    void loadGovernanceRoles();
  }, [loadGovernanceRoles]);

  const memberAccountIndex = useMemo(
    () => buildMemberAccountIndex(liveUser, remoteBindings, merchants),
    [liveUser, remoteBindings, merchants],
  );

  const knownAccounts = useMemo(
    () => buildQuickPickAccounts({ liveUser, bindings: remoteBindings, merchants }),
    [liveUser, remoteBindings, merchants],
  );

  const manageableStatusAccounts = useMemo(
    () =>
      buildQuickPickAccounts({
        liveUser,
        bindings: remoteBindings,
        merchants,
        excludeSelf: true,
        excludeDeleted: true,
      }),
    [liveUser, remoteBindings, merchants],
  );

  const roleById = useMemo(() => new Map(remoteRoles.map((r) => [r.id, r])), [remoteRoles]);
  const activeCountByRole = new Map<string, number>();
  for (const b of remoteBindings) {
    if (b.enabled) activeCountByRole.set(b.roleId, (activeCountByRole.get(b.roleId) ?? 0) + 1);
  }

  const scopeLabel = isPlatform ? "平台全局" : (currentMerchant?.name ?? "当前店铺");
  const roles = api.isLive()
    ? [
        {
          id: "session-self",
          name: liveRoles.length
            ? liveRoles.map((code) => ROLE_CODE_LABEL[code] ?? code).join(" / ")
            : "当前登录岗位",
          scope: `${scopeLabel} · 当前会话`,
          members: 1,
          permissions: livePermissions.length,
          color: "blue",
          bindableRoleId: "",
          editableRole: undefined as RemoteRoleItem | undefined,
        },
        ...remoteRoles.map((item, idx) => ({
          id: item.id || item.code,
          name: ROLE_CODE_LABEL[item.code] ?? item.name,
          scope: `${scopeLabel}${item.enabled ? "" : " · 已停用"}`,
          members: activeCountByRole.get(item.id) ?? 0,
          permissions: item.permissions.length,
          color: ["purple", "orange", "green"][idx % 3],
          bindableRoleId: item.id,
          editableRole: item.code === "ADMIN" ? undefined : item,
        })),
      ]
    : isPlatform
      ? DEMO_PLATFORM_ROLES
      : [{ id: "m-owner", name: "店铺负责人", scope: "演示商家", members: 1, permissions: 16, color: "blue", bindableRoleId: "", editableRole: undefined }];

  const openBindModal = (prefillRoleId?: string, prefillUserId?: string) => {
    const defaultScopeType = isPlatform ? "PLATFORM" : "MERCHANT";
    setBindModal({
      defaultScopeType,
      defaultScopeId: defaultScopeType === "MERCHANT" ? merchantId || merchants[0]?.id || "" : "",
      defaultRoleId: prefillRoleId || remoteRoles[0]?.id || "",
      prefillUserId: prefillUserId || "",
    });
  };

  const openUserStatusModal = (prefillUserId = "", enableAccount = false) => {
    setStatusModal({ prefillUserId, enableAccount });
  };

  const toggleExistingBinding = async (binding: RoleBindingMemberItem) => {
    if (!api.isLive()) return;
    try {
      await api.runCommand("role.binding", {
        userId: binding.ownerId, roleId: binding.roleId, scopeType: binding.scopeType,
        scopeId: binding.scopeType === "PLATFORM" ? "" : binding.scopeId, enabled: !binding.enabled,
      });
      await loadGovernanceRoles();
      const targetLabel = formatMemberTargetLabel(binding.ownerId, memberAccountIndex);
      onNotify(
        !binding.enabled ? `已恢复启用成员 ${targetLabel} 的角色绑定` : `已解除成员 ${targetLabel} 的角色绑定`,
        "info",
      );
    } catch (cause) {
      onNotify(cause instanceof Error ? cause.message : "更新绑定状态失败", "warning");
    }
  };

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "角色与权限" : "员工与权限"}
        action={
          <div className="page-title-actions">
            {isPlatform && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!isAdmin}
                  title={isAdmin ? "停用违规账号或恢复受限账号" : "仅系统管理员可操作"}
                  onClick={() => openUserStatusModal()}
                >
                  <Icon name="user" size={16} />
                  账号启用/停用
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!isAdmin}
                  title={isAdmin ? undefined : "仅系统管理员可分配平台岗位角色"}
                  onClick={() => setGrantModal(true)}
                >
                  <Icon name="shield" size={16} />
                  授予平台岗位
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canManageRoles}
              title={canManageRoles ? undefined : "当前账号无角色绑定权限"}
              onClick={() => openBindModal()}
            >
              <Icon name="users" size={16} />
              分配角色成员
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canManageRoles}
              title={canManageRoles ? undefined : "当前账号无角色管理权限"}
              onClick={() => setRoleEditor({ mode: "create" })}
            >
              <Icon name="plus" size={16} />
              新建角色
            </button>
          </div>
        }
      />

      <QueryErrorBanner
        error={loadError}
        title="权限与角色数据加载失败"
        onRetry={() => void loadGovernanceRoles()}
      />

      <div className="role-grid">
        {roles.map((role) => {
          const editableRole = role.editableRole;
          return (
            <div className="role-card" key={role.id}>
              <div className={`role-avatar role-${role.color}`}>
                <Icon name="users" size={21} />
              </div>
              <div className="role-body">
                <div className="role-title"><b>{role.name}</b></div>
                <span className="role-scope">{role.scope}</span>
                <div className="role-meta">
                  <span><b>{role.members}</b> 在岗成员</span>
                  <span><b>{role.permissions}</b> 项权限</span>
                </div>
                {role.bindableRoleId ? (
                  <div className="role-card-actions">
                    {editableRole && (
                      <button
                        type="button"
                        className="role-edit"
                        disabled={!canManageRoles}
                        onClick={() => setRoleEditor({ mode: "edit", role: editableRole })}
                      >
                        编辑权限
                      </button>
                    )}
                    <button
                      type="button"
                      className="role-edit"
                      disabled={!canManageRoles}
                      title={canManageRoles ? undefined : "当前账号无角色绑定管理权限"}
                      onClick={() => openBindModal(role.bindableRoleId)}
                    >
                      分配成员 <Icon name="arrow" size={13} />
                    </button>
                  </div>
                ) : (
                  <span className="role-scope role-scope-note">当前账号权限</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <RoleBindingsSection
        isLive={api.isLive()}
        isPlatform={isPlatform}
        isAdmin={isAdmin}
        canManageRoles={canManageRoles}
        liveUser={liveUser}
        bindings={remoteBindings}
        roleById={roleById}
        merchantNameById={merchantNameById}
        loadError={loadError}
        keyword={bindingKeyword}
        onKeywordChange={setBindingKeyword}
        onRefresh={() => void loadGovernanceRoles()}
        onManageUserStatus={(userId, enableAccount) => openUserStatusModal(userId, enableAccount)}
        onToggleBinding={toggleExistingBinding}
      />

      <UserStatusModal
        request={statusModal}
        isPlatform={isPlatform}
        liveUserId={liveUser?.id}
        manageableStatusAccounts={manageableStatusAccounts}
        memberAccountIndex={memberAccountIndex}
        onClose={() => setStatusModal(null)}
        onSaved={loadGovernanceRoles}
        onNotify={onNotify}
      />

      <PlatformRoleGrantModal
        open={Boolean(grantModal && isPlatform)}
        knownAccounts={knownAccounts}
        memberAccountIndex={memberAccountIndex}
        onClose={() => setGrantModal(false)}
        onSaved={loadGovernanceRoles}
        onNotify={onNotify}
      />

      <RoleBindingModal
        request={bindModal}
        isPlatform={isPlatform}
        merchantId={merchantId}
        merchants={merchants}
        remoteRoles={remoteRoles}
        roleById={roleById}
        knownAccounts={knownAccounts}
        memberAccountIndex={memberAccountIndex}
        onClose={() => setBindModal(null)}
        onSaved={loadGovernanceRoles}
        onNotify={onNotify}
      />

      <RoleEditorDrawer
        editor={roleEditor}
        isPlatform={isPlatform}
        merchantId={merchantId}
        scopeLabel={scopeLabel}
        onClose={() => setRoleEditor(null)}
        onSaved={loadGovernanceRoles}
        onNotify={onNotify}
      />
    </div>
  );
}
