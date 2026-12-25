import { useMemo, useState, type FormEvent } from "react";
import {
  ArrowRightOutlined,
  KeyOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import { Alert, Button, Card, Checkbox, Input, Modal, Space, Tag } from "antd";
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
  formatSelectedAccountHint,
  type RoleBindingMemberItem,
} from "../../domain/permissionMembers";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { platformQueryKeys } from "../../queries/platform/platformDashboardQueries";
import {
  useGovernanceRolesQuery,
  useRoleBindingMutation,
} from "../../queries/platform/platformGovernanceQueries";
import { usePlatformMerchantsQuery } from "../../queries/platform/platformMerchantsQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import { formatClientError, httpClient } from "../../services/httpClient";
import type { LiveUser, Merchant, ToastMessage } from "../../types";
import { classifyQueryError } from "../../utils/queryError";
import { validateStrongPassword } from "../storefront/modals/StorefrontAuthModal";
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

const RESET_PASSWORD_REASON_PRESETS: ReadonlyArray<string> = [
  "成员遗忘密码核验身份后协助重置",
  "疑似凭证泄露紧急重置密码并强制下线",
];

export function PermissionsPage({
  access = ANONYMOUS_ACCESS,
  isPlatform,
  liveUser,
  merchantId: activeMerchantId,
  merchantState: propMerchantState,
  merchants: propMerchants,
  onNotify,
}: {
  access?: AccessContext;
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  merchantId?: string;
  merchantState?: string;
  merchants?: Merchant[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const queryClient = useAppQueryClient();
  const [roleEditor, setRoleEditor] = useState<RoleEditorTarget | null>(null);
  const [grantModal, setGrantModal] = useState(false);
  const [bindModal, setBindModal] = useState<RoleBindRequest | null>(null);
  const [statusModal, setStatusModal] = useState<UserStatusRequest | null>(
    null,
  );
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetUserId, setResetUserId] = useState("");
  const [resetConfirmed, setResetConfirmed] = useState(false);
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [resetReason, setResetReason] = useState(
    RESET_PASSWORD_REASON_PRESETS[0],
  );
  const [resetError, setResetError] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [bindingKeyword, setBindingKeyword] = useState("");

  const currentMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return (
      liveUser.merchants.find((m) => m.id === activeMerchantId) ??
      liveUser.merchants[0]
    );
  }, [liveUser, activeMerchantId]);

  const merchantId = currentMerchant?.id ?? activeMerchantId ?? "";
  const effectiveMerchantState =
    propMerchantState ?? currentMerchant?.state ?? "";
  const merchantAllowsGrant =
    isPlatform ||
    !effectiveMerchantState ||
    effectiveMerchantState === "ACTIVE";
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

  const merchants = useMemo<
    ReadonlyArray<
      Pick<Merchant, "id" | "name" | "ownerId" | "ownerLogin" | "ownerStatus">
    >
  >(() => {
    if (propMerchants !== undefined) return propMerchants;
    if (isPlatform) return flattenInfinitePages(merchantsQuery.data?.pages);
    return (liveUser?.merchants ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      ownerId: m.owner && liveUser?.id ? liveUser.id : undefined,
    }));
  }, [propMerchants, isPlatform, merchantsQuery.data?.pages, liveUser]);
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

  const roleById = useMemo(
    () => new Map(remoteRoles.map((r) => [r.id, r])),
    [remoteRoles],
  );

  const knownAccounts = useMemo(() => {
    const protectedAdminIds = new Set<string>();
    if (isPlatform) {
      for (const binding of remoteBindings) {
        if (binding.scopeType !== "PLATFORM" || !binding.enabled) continue;
        const code = roleById.get(binding.roleId)?.code ?? binding.roleId;
        if (code === "ADMIN") {
          protectedAdminIds.add(binding.ownerId);
        }
      }
    }
    const merchantOwnerIds = new Set<string>();
    if (!isPlatform) {
      for (const m of merchants) {
        if (m.ownerId) merchantOwnerIds.add(m.ownerId);
      }
    }
    return buildQuickPickAccounts({
      liveUser,
      bindings: remoteBindings,
      merchants,
      excludeSelf: true,
      excludeDeleted: true,
      limit: 50,
    })
      .filter(([uid, label]) => {
        const meta = memberAccountIndex.get(uid);
        if (meta?.status === "DISABLED" || label.includes("已停用")) {
          return false;
        }
        if (isPlatform && protectedAdminIds.has(uid)) {
          return false;
        }
        if (!isPlatform && merchantOwnerIds.has(uid)) {
          return false;
        }
        return true;
      })
      .slice(0, 12);
  }, [
    isPlatform,
    liveUser,
    remoteBindings,
    merchants,
    memberAccountIndex,
    roleById,
  ]);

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

  const resettablePasswordAccounts = useMemo(
    () =>
      buildQuickPickAccounts({
        liveUser,
        bindings: remoteBindings,
        merchants,
        excludeSelf: true,
        excludeDeleted: true,
        limit: 50,
      })
        .filter(([uid, label]) => {
          const meta = memberAccountIndex.get(uid);
          if (meta?.status === "DISABLED" || label.includes("已停用")) {
            return false;
          }
          const login = meta?.login?.trim().toLowerCase() ?? "";
          if (
            login.startsWith("wx_") ||
            label.trim().toLowerCase().startsWith("wx_")
          ) {
            return false;
          }
          return true;
        })
        .slice(0, 12),
    [liveUser, remoteBindings, merchants, memberAccountIndex],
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

  const roles = useMemo(() => {
    if (remoteRoles.length > 0) {
      return remoteRoles.map((item) => ({
        id: item.id || item.code,
        name: ROLE_CODE_LABEL[item.code] ?? item.name,
        scope: scopeLabel,
        members: activeCountByRole.get(item.id) ?? 0,
        permissions: item.permissions.length,
        enabled: item.enabled,
        bindableRoleId: item.id,
        viewableRole: item,
      }));
    }
    return [
      {
        id: "session-self",
        name: liveRoles.length
          ? liveRoles.map((code) => ROLE_CODE_LABEL[code] ?? code).join(" / ")
          : !isPlatform && currentMerchant?.owner
            ? "企业主账号（全量权限）"
            : "当前登录岗位",
        scope: `${scopeLabel} · 当前会话`,
        members: 1,
        permissions: livePermissions.length,
        enabled: true,
        bindableRoleId: "",
        viewableRole: undefined as RemoteRoleItem | undefined,
      },
    ];
  }, [
    liveRoles,
    scopeLabel,
    livePermissions.length,
    remoteRoles,
    activeCountByRole,
    isPlatform,
    currentMerchant?.owner,
  ]);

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
      defaultRoleId: prefillRoleId || "",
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

  const resetSelectedHint = useMemo(
    () => formatSelectedAccountHint(resetUserId, memberAccountIndex),
    [resetUserId, memberAccountIndex],
  );
  const resetTargetLabel = useMemo(
    () =>
      resetUserId.trim()
        ? formatMemberTargetLabel(resetUserId.trim(), memberAccountIndex)
        : "",
    [resetUserId, memberAccountIndex],
  );

  const openResetPasswordModal = (prefillUserId = "") => {
    setResetUserId(prefillUserId);
    setResetConfirmed(false);
    setResetNewPassword("");
    setResetConfirmPassword("");
    setResetReason(RESET_PASSWORD_REASON_PRESETS[0]);
    setResetError("");
    setResetModalOpen(true);
  };

  const closeResetPasswordModal = () => {
    if (resetBusy) return;
    setResetModalOpen(false);
    setResetNewPassword("");
    setResetConfirmPassword("");
    setResetConfirmed(false);
    setResetError("");
  };

  const submitAdminResetPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (resetBusy) return;
    const targetUser = resetUserId.trim();
    const reasonText = resetReason.trim();
    if (!targetUser) {
      setResetError("请选择或输入目标账号编号");
      return;
    }
    if (liveUser?.id && targetUser === liveUser.id) {
      setResetError("不能在此重置当前登录管理员的密码");
      return;
    }
    if (!resetConfirmed) {
      setResetError("请先勾选确认已核对目标账号");
      return;
    }
    const passwordErr = validateStrongPassword(resetNewPassword);
    if (passwordErr) {
      setResetError(passwordErr);
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setResetError("两次输入的新密码不一致，请核对后再试");
      return;
    }
    if (!reasonText) {
      setResetError("请填写重置密码的审计原因");
      return;
    }
    if (reasonText.length > 500) {
      setResetError("重置原因不能超过 500 字");
      return;
    }
    setResetError("");
    setResetBusy(true);
    try {
      await httpClient.adminResetPassword(
        {
          userId: targetUser,
          newPassword: resetNewPassword,
          reason: reasonText,
        },
        { surface: "platform" },
      );
      await queryClient.invalidateQueries({
        queryKey: platformQueryKeys.auditLogsPrefix(liveUser?.id),
      });
      await reloadRoles();
      const targetLabel = formatMemberTargetLabel(
        targetUser,
        memberAccountIndex,
      );
      setResetNewPassword("");
      setResetConfirmPassword("");
      setResetConfirmed(false);
      setResetModalOpen(false);
      onNotify(
        `已重置账号 ${targetLabel} 的登录密码并下线其全部会话`,
        "success",
      );
    } catch (cause) {
      setResetError(
        formatClientError(
          cause,
          "platform",
          "重置密码失败，请核对目标账号与输入信息",
        ),
      );
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            {isPlatform ? "角色与权限" : "员工与权限"}
          </h1>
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
                icon={<KeyOutlined />}
                disabled={!isAdmin}
                title={
                  isAdmin
                    ? "重置非管理员成员登录密码并强制下线其全部会话"
                    : "仅系统管理员可操作"
                }
                onClick={() => openResetPasswordModal()}
              >
                重置密码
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
            disabled={!canManageRoles || !merchantAllowsGrant}
            title={
              !canManageRoles
                ? "当前账号无角色绑定权限"
                : !merchantAllowsGrant
                  ? "当前店铺未处于营业状态，暂不可新增成员授权"
                  : undefined
            }
            onClick={() => openBindModal()}
          >
            分配角色成员
          </Button>
        </Space>
      </div>

      {loadError && remoteBindings.length > 0 && (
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
          const viewableRole = role.viewableRole;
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
                    {viewableRole && (
                      <Button
                        type="link"
                        size="small"
                        className="px-0"
                        disabled={!canManageRoles}
                        onClick={() =>
                          setRoleEditor({ mode: "view", role: viewableRole })
                        }
                      >
                        查看权限
                      </Button>
                    )}
                    <Button
                      type="link"
                      size="small"
                      className="px-0"
                      disabled={!canManageRoles || !merchantAllowsGrant}
                      title={
                        !canManageRoles
                          ? "当前账号无角色绑定管理权限"
                          : !merchantAllowsGrant
                            ? "当前店铺未处于营业状态，暂不可新增成员授权"
                            : undefined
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
        bindings={remoteBindings}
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
        scopeLabel={scopeLabel}
        onClose={() => setRoleEditor(null)}
      />

      <Modal
        open={Boolean(resetModalOpen && isPlatform)}
        title="重置成员登录密码"
        onCancel={closeResetPasswordModal}
        footer={null}
        destroyOnHidden
      >
        <form
          className="space-y-4"
          onSubmit={(event) => void submitAdminResetPassword(event)}
        >
          <Alert
            type="warning"
            showIcon
            title="重置密码后将立即撤销目标账号的全部登录会话（含网页端与小程序），未绑定账号名的 wx_ 微信快捷号请由用户自行绑定。"
          />

          {resettablePasswordAccounts.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-dense text-ink-muted">快捷选择成员：</div>
              <Space size={[6, 6]} wrap>
                {resettablePasswordAccounts.map(([uid, name]) => (
                  <Tag
                    key={uid}
                    color={resetUserId === uid ? "blue" : "default"}
                    className="m-0 cursor-pointer"
                    onClick={() => {
                      setResetUserId(uid);
                      setResetConfirmed(false);
                      setResetError("");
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
              目标账号 <span className="text-status-danger">*</span>
            </div>
            <Input
              aria-label="重置目标账号"
              value={resetUserId}
              onChange={(e) => {
                setResetUserId(e.target.value);
                setResetConfirmed(false);
                setResetError("");
              }}
              placeholder="选择上方账号或输入用户账号 ID"
            />
            {resetSelectedHint && (
              <div className="mt-1 text-caption text-ink-muted">
                {resetSelectedHint}
              </div>
            )}
          </div>

          <Checkbox
            checked={resetConfirmed}
            onChange={(e) => {
              setResetConfirmed(e.target.checked);
              setResetError("");
            }}
          >
            {resetTargetLabel
              ? `我已核对目标账号（${resetTargetLabel}），确认重置其密码并强制下线全部会话`
              : "我已核对目标账号，确认重置其密码并强制下线全部会话"}
          </Checkbox>

          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              新登录密码（12位以上，至少两种字符组合）{" "}
              <span className="text-status-danger">*</span>
            </div>
            <Input.Password
              aria-label="重置新密码"
              maxLength={200}
              value={resetNewPassword}
              onChange={(e) => {
                setResetNewPassword(e.target.value);
                setResetError("");
              }}
              placeholder="至少 12 位，包含字母、数字或符号中的至少两种"
            />
          </div>

          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              确认新密码 <span className="text-status-danger">*</span>
            </div>
            <Input.Password
              aria-label="确认重置新密码"
              maxLength={200}
              value={resetConfirmPassword}
              onChange={(e) => {
                setResetConfirmPassword(e.target.value);
                setResetError("");
              }}
              placeholder="请再次输入新密码"
            />
          </div>

          <div className="space-y-2">
            <div className="text-dense text-ink-muted">常用原因：</div>
            <Space size={[6, 6]} wrap>
              {RESET_PASSWORD_REASON_PRESETS.map((preset) => (
                <Tag
                  key={preset}
                  color={resetReason.trim() === preset ? "blue" : "default"}
                  className="m-0 cursor-pointer"
                  onClick={() => setResetReason(preset)}
                >
                  {preset}
                </Tag>
              ))}
            </Space>
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                重置原因 <span className="text-status-danger">*</span>
              </div>
              <Input.TextArea
                aria-label="重置密码原因"
                rows={3}
                maxLength={500}
                value={resetReason}
                onChange={(e) => {
                  setResetReason(e.target.value);
                  setResetError("");
                }}
                placeholder="填写审计原因，将记入操作日志（仅记录操作人与原因，不记录密码明文）"
              />
            </div>
          </div>

          {resetError && <Alert type="error" showIcon title={resetError} />}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button disabled={resetBusy} onClick={closeResetPasswordModal}>
              取消
            </Button>
            <Button
              type="primary"
              danger
              htmlType="submit"
              loading={resetBusy}
              disabled={!isAdmin}
            >
              确认重置密码
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
