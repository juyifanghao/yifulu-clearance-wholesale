import { useMemo, useState } from "react";
import {
  ArrowRightOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import { Alert, Button, Card, Space, Tag } from "antd";
import { RoleBindingsSection } from "../../components/RoleBindingsSection";
import { ROLE_CODE_LABEL } from "../../constants/domainLabels";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  isPlatformAdmin,
  type AccessContext,
} from "../../domain/accessControl";
import {
  buildMemberAccountIndex,
  buildQuickPickAccounts,
  formatMemberTargetLabel,
  type RoleBindingMemberItem,
} from "../../domain/permissionMembers";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import {
  useGovernanceRolesQuery,
  useRoleBindingMutation,
} from "../../queries/platform/platformGovernanceQueries";
import { usePlatformMerchantsQuery } from "../../queries/platform/platformMerchantsQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type { LiveUser, Merchant, ToastMessage } from "../../types";
import { classifyQueryError } from "../../utils/useRequestEpoch";
import { PlatformRoleGrantModal } from "./permissions/PlatformRoleGrantModal";
import {
  RoleBindingModal,
  type RoleBindRequest,
} from "./permissions/RoleBindingModal";
import {
  RoleEditorDrawer,
  type RemoteRoleItem,
  type RoleEditorTarget,
} from "./permissions/RoleEditorDrawer";
import {
  UserStatusModal,
  type UserStatusRequest,
} from "./permissions/UserStatusModal";

export function PermissionsPage({
  access = ANONYMOUS_ACCESS,
  isPlatform,
  liveUser,
  merchantId: activeMerchantId,
  merchants: propMerchants,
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
  const [statusModal, setStatusModal] = useState<UserStatusRequest | null>(
    null,
  );
  const [bindingKeyword, setBindingKeyword] = useState("");

  const currentMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return (
      liveUser.merchants.find((m) => m.id === activeMerchantId) ??
      liveUser.merchants[0]
    );
  }, [liveUser, activeMerchantId]);

  const merchantId = currentMerchant?.id ?? "";
  const liveRoles = useMemo(
    () =>
      isPlatform
        ? (liveUser?.platformRoles ?? [])
        : (currentMerchant?.roles ?? []),
    [isPlatform, liveUser?.platformRoles, currentMerchant?.roles],
  );
  const livePermissions = useMemo(
    () =>
      isPlatform
        ? (liveUser?.permissions ?? [])
        : (currentMerchant?.permissions ?? []),
    [isPlatform, liveUser?.permissions, currentMerchant?.permissions],
  );
  const isAdmin = isPlatformAdmin(access);
  const canManageRoles = hasPermission(
    access,
    isPlatform ? "platform.role.manage" : "merchant.staff.manage",
  );
  const canReadMerchants = canReadWorkspaceResource(access, "merchants");

  const rolesQuery = useGovernanceRolesQuery(liveUser?.id, {
    isPlatform,
    merchantId,
    enabled: canManageRoles,
  });
  const merchantsQuery = usePlatformMerchantsQuery(
    liveUser?.id,
    isPlatform && propMerchants === undefined && canReadMerchants,
  );

  const merchants = useMemo(
    () => propMerchants ?? flattenInfinitePages(merchantsQuery.data?.pages),
    [propMerchants, merchantsQuery.data?.pages],
  );
  const remoteRoles = useMemo<RemoteRoleItem[]>(
    () => (canManageRoles ? (rolesQuery.data?.roles ?? []) : []),
    [canManageRoles, rolesQuery.data?.roles],
  );
  const remoteBindings = useMemo<RoleBindingMemberItem[]>(
    () => (canManageRoles ? (rolesQuery.data?.bindings ?? []) : []),
    [canManageRoles, rolesQuery.data?.bindings],
  );

  const loadError = useMemo(() => {
    if (!canManageRoles || !rolesQuery.error) return null;
    if (isForbiddenQueryError(rolesQuery.error)) return null;
    return classifyQueryError(
      rolesQuery.error,
      "读取角色与成员授权记录失败，请稍后重试",
    );
  }, [canManageRoles, rolesQuery.error]);

  const merchantNameById = useMemo(
    () => new Map(merchants.map((m) => [m.id, m.name])),
    [merchants],
  );

  const memberAccountIndex = useMemo(
    () => buildMemberAccountIndex(liveUser, remoteBindings, merchants),
    [liveUser, remoteBindings, merchants],
  );

  const knownAccounts = useMemo(
    () =>
      buildQuickPickAccounts({
        liveUser,
        bindings: remoteBindings,
        merchants,
      }),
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

  const roleById = useMemo(
    () => new Map(remoteRoles.map((r) => [r.id, r])),
    [remoteRoles],
  );

  const activeCountByRole = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of remoteBindings) {
      if (b.enabled) {
        counts.set(b.roleId, (counts.get(b.roleId) ?? 0) + 1);
      }
    }
    return counts;
  }, [remoteBindings]);

  const scopeLabel = isPlatform
    ? "平台全局"
    : (currentMerchant?.name ?? "当前店铺");

  const roles = useMemo(
    () => [
      {
        id: "session-self",
        name: liveRoles.length
          ? liveRoles.map((code) => ROLE_CODE_LABEL[code] ?? code).join(" / ")
          : "当前登录岗位",
        scope: `${scopeLabel} · 当前会话`,
        members: 1,
        permissions: livePermissions.length,
        enabled: true,
        bindableRoleId: "",
        editableRole: undefined as RemoteRoleItem | undefined,
      },
      ...remoteRoles.map((item) => ({
        id: item.id || item.code,
        name: ROLE_CODE_LABEL[item.code] ?? item.name,
        scope: scopeLabel,
        members: activeCountByRole.get(item.id) ?? 0,
        permissions: item.permissions.length,
        enabled: item.enabled,
        bindableRoleId: item.id,
        editableRole: item.code === "ADMIN" ? undefined : item,
      })),
    ],
    [liveRoles, scopeLabel, livePermissions.length, remoteRoles, activeCountByRole],
  );

  const toggleBindingMutation = useRoleBindingMutation(
    liveUser?.id,
    { isPlatform, merchantId },
    {
      onSuccess: (_res, vars) => {
        const targetLabel = formatMemberTargetLabel(
          vars.userId,
          memberAccountIndex,
        );
        onNotify(
          vars.enabled
            ? `已恢复启用成员 ${targetLabel} 的角色绑定`
            : `已解除成员 ${targetLabel} 的角色绑定`,
          "info",
        );
      },
      onError: (cause) => {
        onNotify(
          cause instanceof Error ? cause.message : "更新绑定状态失败",
          "warning",
        );
      },
    },
  );

  const openBindModal = (prefillRoleId?: string, prefillUserId?: string) => {
    const defaultScopeType = isPlatform ? "PLATFORM" : "MERCHANT";
    setBindModal({
      defaultScopeType,
      defaultScopeId:
        defaultScopeType === "MERCHANT"
          ? merchantId || merchants[0]?.id || ""
          : "",
      defaultRoleId: prefillRoleId || remoteRoles[0]?.id || "",
      prefillUserId: prefillUserId || "",
    });
  };

  const openUserStatusModal = (prefillUserId = "", enableAccount = false) => {
    setStatusModal({ prefillUserId, enableAccount });
  };

  const toggleExistingBinding = (binding: RoleBindingMemberItem) => {
    toggleBindingMutation.submit({
      userId: binding.ownerId,
      roleId: binding.roleId,
      scopeType: binding.scopeType,
      scopeId: binding.scopeType === "PLATFORM" ? "" : binding.scopeId,
      enabled: !binding.enabled,
    });
  };

  const reloadRoles = async () => {
    if (canManageRoles) {
      await rolesQuery.refetch();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            {isPlatform ? "角色与权限" : "员工与权限"}
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            管理岗位角色定义、细粒度操作权限矩阵与成员账号授权绑定
          </p>
        </div>

        <Space size={8} wrap>
          {isPlatform && (
            <>
              <Button
                icon={<UserSwitchOutlined />}
                disabled={!isAdmin}
                title={
                  isAdmin ? "停用违规账号或恢复受限账号" : "仅系统管理员可操作"
                }
                onClick={() => openUserStatusModal()}
              >
                账号启用/停用
              </Button>
              <Button
                type="primary"
                icon={<SafetyCertificateOutlined />}
                disabled={!isAdmin}
                title={
                  isAdmin ? undefined : "仅系统管理员可分配平台岗位角色"
                }
                onClick={() => setGrantModal(true)}
              >
                授予平台岗位
              </Button>
            </>
          )}
          <Button
            icon={<TeamOutlined />}
            disabled={!canManageRoles}
            title={canManageRoles ? undefined : "当前账号无角色绑定权限"}
            onClick={() => openBindModal()}
          >
            分配角色成员
          </Button>
          <Button
            icon={<PlusOutlined />}
            disabled={!canManageRoles}
            title={canManageRoles ? undefined : "当前账号无角色管理权限"}
            onClick={() => setRoleEditor({ mode: "create" })}
          >
            新建角色
          </Button>
        </Space>
      </div>

      {loadError && (
        <Alert
          type="error"
          showIcon
          title="权限与角色数据加载失败"
          description={loadError.message}
          action={
            <Button size="small" onClick={() => void reloadRoles()}>
              重新加载
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {roles.map((role) => {
          const editableRole = role.editableRole;
          return (
            <Card
              key={role.id}
              size="small"
              className="border-line shadow-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-console font-semibold text-ink-primary">
                    {role.name}
                  </div>
                  <div className="mt-0.5 text-caption text-ink-muted">
                    {role.scope}
                  </div>
                </div>
                {role.bindableRoleId ? (
                  <Tag
                    color={role.enabled ? "success" : "default"}
                    className="m-0"
                  >
                    {role.enabled ? "启用中" : "已停用"}
                  </Tag>
                ) : (
                  <Tag color="blue" className="m-0">
                    当前会话
                  </Tag>
                )}
              </div>

              <div className="mt-3 flex items-center gap-4 text-dense text-ink-secondary">
                <span>
                  <strong className="text-ink-primary">{role.members}</strong>{" "}
                  在岗成员
                </span>
                <span>
                  <strong className="text-ink-primary">
                    {role.permissions}
                  </strong>{" "}
                  项权限
                </span>
              </div>

              <div className="mt-3 border-t border-line pt-2.5">
                {role.bindableRoleId ? (
                  <Space size={8}>
                    {editableRole && (
                      <Button
                        type="link"
                        size="small"
                        className="px-0"
                        disabled={!canManageRoles}
                        onClick={() =>
                          setRoleEditor({ mode: "edit", role: editableRole })
                        }
                      >
                        编辑权限
                      </Button>
                    )}
                    <Button
                      type="link"
                      size="small"
                      className="px-0"
                      disabled={!canManageRoles}
                      title={
                        canManageRoles
                          ? undefined
                          : "当前账号无角色绑定管理权限"
                      }
                      onClick={() => openBindModal(role.bindableRoleId)}
                    >
                      分配成员 <ArrowRightOutlined />
                    </Button>
                  </Space>
                ) : (
                  <span className="text-caption text-ink-muted">
                    当前账号权限
                  </span>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <RoleBindingsSection
        isPlatform={isPlatform}
        isAdmin={isAdmin}
        canManageRoles={canManageRoles}
        liveUser={liveUser}
        bindings={remoteBindings}
        roleById={roleById}
        merchantNameById={merchantNameById}
        loading={canManageRoles && rolesQuery.isPending}
        bindingBusy={toggleBindingMutation.isPending}
        loadError={loadError}
        keyword={bindingKeyword}
        onKeywordChange={setBindingKeyword}
        onRefresh={() => void reloadRoles()}
        onManageUserStatus={(userId, enableAccount) =>
          openUserStatusModal(userId, enableAccount)
        }
        onToggleBinding={toggleExistingBinding}
      />

      <UserStatusModal
        request={statusModal}
        isPlatform={isPlatform}
        liveUserId={liveUser?.id}
        manageableStatusAccounts={manageableStatusAccounts}
        memberAccountIndex={memberAccountIndex}
        onClose={() => setStatusModal(null)}
        onSaved={reloadRoles}
        onNotify={onNotify}
      />

      <PlatformRoleGrantModal
        open={Boolean(grantModal && isPlatform)}
        liveUserId={liveUser?.id}
        knownAccounts={knownAccounts}
        memberAccountIndex={memberAccountIndex}
        onClose={() => setGrantModal(false)}
        onSaved={reloadRoles}
        onNotify={onNotify}
      />

      <RoleBindingModal
        request={bindModal}
        isPlatform={isPlatform}
        liveUserId={liveUser?.id}
        merchantId={merchantId}
        merchants={merchants}
        remoteRoles={remoteRoles}
        roleById={roleById}
        knownAccounts={knownAccounts}
        memberAccountIndex={memberAccountIndex}
        onClose={() => setBindModal(null)}
        onSaved={reloadRoles}
        onNotify={onNotify}
      />

      <RoleEditorDrawer
        editor={roleEditor}
        isPlatform={isPlatform}
        liveUserId={liveUser?.id}
        merchantId={merchantId}
        scopeLabel={scopeLabel}
        onClose={() => setRoleEditor(null)}
        onSaved={reloadRoles}
        onNotify={onNotify}
      />
    </div>
  );
}
