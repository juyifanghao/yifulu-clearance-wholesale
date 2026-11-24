import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type { LiveUser, Merchant, ToastMessage } from "../../types";
import {
  AccountQuickPickBar, Drawer, ModalDialog, PermissionMatrix, Popconfirm, PresetReasonPills,
} from "../../components/Overlays";
import {
  Avatar, CopyId, Icon, PageTitle, Panel, QueryErrorBanner, StatusBadge, shortId,
} from "../../components/ui";
import {
  MERCHANT_PERM_GROUPS, PLATFORM_PERM_GROUPS, PLATFORM_PRESET_ROLE_OPTIONS,
  ROLE_CODE_LABEL, USER_STATUS_PRESETS,
} from "../../constants/domainLabels";
import { classifyQueryError, type QueryErrorInfo } from "../../utils/useRequestEpoch";

interface RemoteRoleItem {
  id: string; code: string; name: string; scopeType: string;
  scopeId: string; permissions: string[]; enabled: boolean;
}

interface RemoteBindingItem {
  id: string; ownerId: string; scopeType: string; scopeId: string;
  roleId: string; enabled: boolean;
}

const DEMO_PLATFORM_ROLES = [
  { id: "demo-admin", name: "平台管理员", scope: "平台全局", members: 2, permissions: 10, color: "blue", bindableRoleId: "role_demo_admin", editableRole: undefined },
  { id: "demo-reviewer", name: "准入与商品审核员", scope: "平台全局", members: 4, permissions: 4, color: "purple", bindableRoleId: "role_demo_reviewer", editableRole: undefined },
  { id: "demo-finance", name: "财务核验员", scope: "平台全局", members: 2, permissions: 2, color: "orange", bindableRoleId: "role_demo_finance", editableRole: undefined },
  { id: "demo-support", name: "售后与客服专员", scope: "平台全局", members: 3, permissions: 2, color: "green", bindableRoleId: "role_demo_support", editableRole: undefined },
];

export function PermissionsPage({
  isPlatform,
  liveUser,
  merchantId: activeMerchantId,
  merchants = [],
  onNotify,
}: {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  merchantId?: string;
  merchants?: Merchant[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [roleEditor, setRoleEditor] = useState<{ mode: "create" | "edit"; role?: RemoteRoleItem } | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [roleEnabled, setRoleEnabled] = useState(true);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState("");

  const [grantModal, setGrantModal] = useState(false);
  const [grantUserId, setGrantUserId] = useState("");
  const [grantRoles, setGrantRoles] = useState<string[]>(["REVIEWER"]);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantError, setGrantError] = useState("");

  const [bindModal, setBindModal] = useState(false);
  const [bindUserId, setBindUserId] = useState("");
  const [bindScopeType, setBindScopeType] = useState<"PLATFORM" | "MERCHANT">(isPlatform ? "PLATFORM" : "MERCHANT");
  const [bindScopeId, setBindScopeId] = useState("");
  const [bindRoleId, setBindRoleId] = useState("");
  const [bindEnabled, setBindEnabled] = useState(true);
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState("");

  const [statusModal, setStatusModal] = useState(false);
  const [statusUserId, setStatusUserId] = useState("");
  const [statusEnabled, setStatusEnabled] = useState(false);
  const [statusReason, setStatusReason] = useState("");
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState("");

  const [remoteRoles, setRemoteRoles] = useState<RemoteRoleItem[]>([]);
  const [remoteBindings, setRemoteBindings] = useState<RemoteBindingItem[]>([]);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);

  const currentMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return liveUser.merchants.find((m) => m.id === activeMerchantId) ?? liveUser.merchants[0];
  }, [liveUser, activeMerchantId]);

  const merchantId = currentMerchant?.id ?? "";
  const liveRoles = isPlatform ? (liveUser?.platformRoles ?? []) : (currentMerchant?.roles ?? []);
  const livePermissions = isPlatform ? (liveUser?.permissions ?? []) : (currentMerchant?.permissions ?? []);
  const isAdmin = !api.isLive() ? true : Boolean(liveUser?.platformRoles?.includes("ADMIN"));
  const canManageRoles = !api.isLive()
    ? true
    : isPlatform
      ? Boolean(livePermissions.includes("platform.role.manage"))
      : Boolean(currentMerchant?.owner || livePermissions.includes("merchant.staff.manage"));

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
      api.query<any>("roles", scope, targetMerchant),
      api.query<any>("roleBindings", scope, targetMerchant),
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
        rolesRes.value.items.map((item: any) => ({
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
      setRemoteBindings(
        bindingsRes.value.items.map((item: any) => ({
          id: String(item.id ?? ""),
          ownerId: String(item.ownerId ?? ""),
          scopeType: String(item.scopeType ?? ""),
          scopeId: String(item.scopeId ?? ""),
          roleId: String(item.roleId ?? ""),
          enabled: Boolean(item.enabled),
        })),
      );
    }
  }, [isPlatform, merchantId, canManageRoles]);

  useEffect(() => {
    void loadGovernanceRoles();
  }, [loadGovernanceRoles]);

  const knownAccounts = useMemo(() => {
    const map = new Map<string, string>();
    if (liveUser?.id) map.set(liveUser.id, `当前账号（${liveUser.login}）`);
    for (const m of merchants) if (m.ownerId && !map.has(m.ownerId)) map.set(m.ownerId, `${m.name}主账号`);
    for (const b of remoteBindings) {
      if (b.ownerId && !map.has(b.ownerId)) map.set(b.ownerId, `已授权成员 ${shortId(b.ownerId, 6)}`);
    }
    return Array.from(map.entries()).slice(0, 6);
  }, [liveUser, merchants, remoteBindings]);

  const manageableStatusAccounts = useMemo(
    () => knownAccounts.filter(([uid]) => uid !== liveUser?.id),
    [knownAccounts, liveUser?.id],
  );

  const roleById = new Map(remoteRoles.map((r) => [r.id, r]));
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

  const permGroups = isPlatform ? PLATFORM_PERM_GROUPS : MERCHANT_PERM_GROUPS;

  const openCreateRoleDrawer = () => {
    setRoleError("");
    setRoleName("");
    setRoleCode("");
    setRoleEnabled(true);
    setSelectedPermissions(isPlatform ? ["platform.catalog.manage"] : ["merchant.inventory.adjust"]);
    setRoleEditor({ mode: "create" });
  };

  const openEditRoleDrawer = (role: RemoteRoleItem) => {
    setRoleError("");
    setRoleName(role.name);
    setRoleCode(role.code);
    setRoleEnabled(role.enabled);
    setSelectedPermissions([...role.permissions]);
    setRoleEditor({ mode: "edit", role });
  };

  const togglePermission = (code: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const togglePermGroup = (groupCodes: string[]) => {
    const allChecked = groupCodes.every((c) => selectedPermissions.includes(c));
    setSelectedPermissions((prev) =>
      allChecked
        ? prev.filter((c) => !groupCodes.includes(c))
        : Array.from(new Set([...prev, ...groupCodes])),
    );
  };

  const submitRoleForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!roleEditor) return;
    if (!roleName.trim()) return setRoleError("请填写角色中文名称");
    if (roleEditor.mode === "create" && !roleCode.trim()) {
      return setRoleError("请填写角色编码标识（如 CATALOG_AUDITOR）");
    }
    if (selectedPermissions.length === 0) return setRoleError("请至少勾选一项业务权限");
    setRoleBusy(true);
    setRoleError("");
    try {
      if (roleEditor.mode === "create") {
        const normalizedCode = roleCode.trim().toUpperCase();
        if (api.isLive()) {
          await api.runCommand("role.create", {
            scopeType: isPlatform ? "PLATFORM" : "MERCHANT",
            scopeId: isPlatform ? "" : merchantId,
            code: normalizedCode,
            name: roleName.trim(),
            permissions: selectedPermissions,
          });
          await loadGovernanceRoles();
        }
        onNotify(`角色「${roleName.trim()}」已创建`, "success");
      } else if (roleEditor.role) {
        if (api.isLive()) {
          await api.runCommand("role.update", {
            roleId: roleEditor.role.id,
            name: roleName.trim(),
            permissions: selectedPermissions,
            enabled: roleEnabled,
          });
          await loadGovernanceRoles();
        }
        onNotify(`角色「${roleName.trim()}」权限已更新`, "success");
      }
      setRoleEditor(null);
    } catch (cause) {
      setRoleError(cause instanceof Error ? cause.message : "角色保存失败，请重试");
    } finally {
      setRoleBusy(false);
    }
  };

  const toggleGrantPreset = (code: string) => {
    setGrantRoles((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const submitGrantPlatformRoles = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = grantUserId.trim();
    if (!targetUser) return setGrantError("请选择或输入目标成员账号编号");
    setGrantBusy(true);
    setGrantError("");
    try {
      if (api.isLive()) {
        await api.runCommand("platform.roles", { userId: targetUser, roles: grantRoles });
        await loadGovernanceRoles();
      }
      const roleNames = grantRoles.map((c) => ROLE_CODE_LABEL[c] ?? c).join(" / ");
      onNotify(
        grantRoles.length > 0
          ? `已为账号 ${shortId(targetUser, 6)} 授予岗位：${roleNames}`
          : `已清空账号 ${shortId(targetUser, 6)} 的平台预置岗位`,
        "success",
      );
      setGrantModal(false);
      setGrantUserId("");
    } catch (cause) {
      setGrantError(cause instanceof Error ? cause.message : "授予平台岗位失败");
    } finally {
      setGrantBusy(false);
    }
  };

  const openBindModal = (prefillRoleId?: string, prefillUserId?: string) => {
    setBindError("");
    const defaultScope = isPlatform ? "PLATFORM" : "MERCHANT";
    setBindScopeType(defaultScope);
    setBindScopeId(defaultScope === "MERCHANT" ? merchantId || merchants[0]?.id || "" : "");
    setBindRoleId(prefillRoleId || remoteRoles[0]?.id || "");
    setBindUserId(prefillUserId || "");
    setBindEnabled(true);
    setBindModal(true);
  };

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
          scopeId: effectiveScopeId, enabled: bindEnabled,
        });
        await loadGovernanceRoles();
      }
      const rObj = roleById.get(targetRole);
      const rName = rObj ? (ROLE_CODE_LABEL[rObj.code] ?? rObj.name) : shortId(targetRole, 6);
      onNotify(
        bindEnabled
          ? `已将角色「${rName}」分配给成员 ${shortId(targetUser, 6)}`
          : `已解除成员 ${shortId(targetUser, 6)} 的「${rName}」绑定`,
        "success",
      );
      setBindModal(false);
      setBindUserId("");
    } catch (cause) {
      setBindError(cause instanceof Error ? cause.message : "角色绑定变更失败");
    } finally {
      setBindBusy(false);
    }
  };

  const openUserStatusModal = (prefillUserId = "", enableAccount = false) => {
    setStatusError("");
    setStatusUserId(prefillUserId);
    setStatusEnabled(enableAccount);
    setStatusReason(enableAccount ? USER_STATUS_PRESETS.enable[0] : USER_STATUS_PRESETS.disable[0]);
    setStatusModal(true);
  };

  const submitUserStatusChange = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = statusUserId.trim();
    const reasonText = statusReason.trim();
    if (!targetUser) return setStatusError("请选择或输入目标账号编号");
    if (liveUser?.id && targetUser === liveUser.id) {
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
        await loadGovernanceRoles();
      }
      onNotify(
        statusEnabled
          ? `账号 ${shortId(targetUser, 6)} 已恢复启用状态`
          : `账号 ${shortId(targetUser, 6)} 已执行停用冻结`,
        statusEnabled ? "success" : "info",
      );
      setStatusModal(false);
      setStatusUserId("");
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : "账号状态变更失败");
    } finally {
      setStatusBusy(false);
    }
  };

  const toggleExistingBinding = async (binding: RemoteBindingItem) => {
    if (!api.isLive()) return;
    try {
      await api.runCommand("role.binding", {
        userId: binding.ownerId, roleId: binding.roleId, scopeType: binding.scopeType,
        scopeId: binding.scopeType === "PLATFORM" ? "" : binding.scopeId, enabled: !binding.enabled,
      });
      await loadGovernanceRoles();
      onNotify(!binding.enabled ? "已恢复启用该角色绑定" : "已解除该成员角色绑定", "info");
    } catch (cause) {
      onNotify(cause instanceof Error ? cause.message : "更新绑定状态失败", "warning");
    }
  };

  const isRoleDrawerDirty = useMemo(() => {
    if (!roleEditor) return false;
    if (roleEditor.mode === "create") return Boolean(roleName.trim() || roleCode.trim());
    const orig = roleEditor.role;
    if (!orig) return false;
    if (roleName.trim() !== orig.name || roleEnabled !== orig.enabled) return true;
    return (
      selectedPermissions.length !== orig.permissions.length ||
      selectedPermissions.some((p) => !orig.permissions.includes(p))
    );
  }, [roleEditor, roleName, roleCode, roleEnabled, selectedPermissions]);

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "角色与权限治理" : "员工与权限"}
        action={
          <div className="page-title-actions">
            {isPlatform && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!isAdmin}
                  title={isAdmin ? "冻结违规账号或恢复受限账号访问" : "仅系统管理员可管控账号启用状态"}
                  onClick={() => openUserStatusModal()}
                >
                  <Icon name="user" size={16} />
                  账号状态治理
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!isAdmin}
                  title={isAdmin ? undefined : "仅系统管理员可分配平台岗位角色"}
                  onClick={() => { setGrantError(""); setGrantModal(true); }}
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
              onClick={openCreateRoleDrawer}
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
        {roles.map((role) => (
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
                  {role.editableRole && (
                    <button
                      type="button"
                      className="role-edit"
                      disabled={!canManageRoles}
                      onClick={() => openEditRoleDrawer(role.editableRole!)}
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
                <span className="role-scope role-scope-note">当前登录会话实时权限摘要</span>
              )}
            </div>
          </div>
        ))}
      </div>

      <Panel
        title="已授权成员与角色绑定"
        action={
          api.isLive() && canManageRoles ? (
            <button type="button" className="link-button" onClick={() => void loadGovernanceRoles()}>
              <Icon name="refresh" size={14} /> 刷新列表
            </button>
          ) : undefined
        }
      >
        {!api.isLive() ? (
          <div className="audit-list">
            <div>
              <Avatar text="管" />
              <span>
                <b>系统管理员</b> 授予演示账号 <strong>准入与商品审核员 / 财务核验员</strong> 岗位权限
                <small>演示环境示例授权记录</small>
              </span>
            </div>
          </div>
        ) : !canManageRoles ? (
          <div className="empty-inline">当前账号暂无角色管理查看权限，请联系管理员开通。</div>
        ) : loadError && remoteBindings.length === 0 ? (
          <QueryErrorBanner
            compact
            error={loadError}
            title="成员绑定读取失败"
            onRetry={() => void loadGovernanceRoles()}
          />
        ) : remoteBindings.length === 0 ? (
          <div className="empty-inline">
            暂无角色绑定记录，点击右上角「授予平台岗位」或「分配角色成员」即可完成授权。
          </div>
        ) : (
          <div className="data-table role-bindings-table">
            <div className="data-thead">
              <span>成员账号</span>
              <span>绑定角色</span>
              <span>生效范围</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {remoteBindings.map((binding) => {
              const role = roleById.get(binding.roleId);
              const isAdminRole = role?.code === "ADMIN";
              const isSelfAccount = Boolean(liveUser?.id && binding.ownerId === liveUser.id);
              const scopeMerchantName = binding.scopeId ? merchantNameById.get(binding.scopeId) : undefined;
              return (
                <div className="data-tr" key={binding.id}>
                  <span>
                    <CopyId id={binding.ownerId} />
                    <small>授权单 <CopyId id={binding.id} /></small>
                  </span>
                  <span>
                    <b>{role ? (ROLE_CODE_LABEL[role.code] ?? role.name) : shortId(binding.roleId, 8)}</b>
                    {role && <small className="muted-text">{role.code}</small>}
                  </span>
                  <span>
                    <b>{binding.scopeType === "PLATFORM" ? "平台全局" : scopeMerchantName || "指定店铺"}</b>
                    {binding.scopeId ? <small><CopyId id={binding.scopeId} /></small> : null}
                  </span>
                  <span><StatusBadge status={binding.enabled ? "启用中" : "已停用"} /></span>
                  <span className="row-actions">
                    {isPlatform && isAdmin && (
                      <button
                        type="button"
                        className="link-button"
                        disabled={isAdminRole || isSelfAccount}
                        title={
                          isSelfAccount
                            ? "不能停用当前正在登录的本人账号"
                            : isAdminRole
                              ? "系统管理员账号受保护，不可在此处停用"
                              : "冻结或恢复该账号登录权限"
                        }
                        onClick={() => openUserStatusModal(binding.ownerId, false)}
                      >
                        账号管控
                      </button>
                    )}
                    {binding.enabled ? (
                      <Popconfirm
                        title="确认解除该成员的角色绑定？"
                        desc="解除后该成员在对应范围内的权限将立即收回。"
                        confirmText="确认解除"
                        danger
                        disabled={isAdminRole}
                        buttonTitle={isAdminRole ? "系统管理员账号受保护，不可在此处解绑" : undefined}
                        className="link-button link-red"
                        onConfirm={() => toggleExistingBinding(binding)}
                      >
                        解除绑定
                      </Popconfirm>
                    ) : (
                      <button
                        type="button"
                        className="link-button link-green"
                        disabled={isAdminRole}
                        onClick={() => void toggleExistingBinding(binding)}
                      >
                        恢复启用
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <ModalDialog
        open={Boolean(statusModal && isPlatform)}
        title="平台账号状态治理"
        subtitle="对异常或违规账号执行停用冻结，或为整改通过的受限账号恢复正常登录权限"
        dirty={Boolean(statusUserId.trim())}
        busy={statusBusy}
        onClose={() => !statusBusy && setStatusModal(false)}
      >
        <form onSubmit={submitUserStatusChange}>
          <AccountQuickPickBar
            accounts={manageableStatusAccounts}
            value={statusUserId}
            onSelect={setStatusUserId}
            label="可管控成员快捷选择："
          />
          <label className="form-field mt-10">
            <span>目标账号编号 <em>*</em></span>
            <input
              value={statusUserId}
              onChange={(e) => setStatusUserId(e.target.value)}
              placeholder="选择上方账号或粘贴目标用户编号（usr_...）"
            />
          </label>
          <div className="segmented modal-segmented mt-12">
            <button
              type="button"
              className={!statusEnabled ? "selected" : ""}
              onClick={() => {
                setStatusEnabled(false);
                if (USER_STATUS_PRESETS.enable.includes(statusReason)) setStatusReason(USER_STATUS_PRESETS.disable[0]);
              }}
            >
              停用冻结账号
            </button>
            <button
              type="button"
              className={statusEnabled ? "selected" : ""}
              onClick={() => {
                setStatusEnabled(true);
                if (USER_STATUS_PRESETS.disable.includes(statusReason)) setStatusReason(USER_STATUS_PRESETS.enable[0]);
              }}
            >
              恢复启用账号
            </button>
          </div>
          <div className="mt-12">
            <PresetReasonPills
              options={statusEnabled ? USER_STATUS_PRESETS.enable : USER_STATUS_PRESETS.disable}
              value={statusReason}
              onSelect={setStatusReason}
              label="常用治理依据："
            />
            <label className="form-field mt-10">
              <span>审计原因说明 <em>*</em></span>
              <textarea
                rows={3}
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="该原因将记入不可篡改的平台操作审计日志"
              />
            </label>
          </div>
          {statusError && (
            <div className="form-error"><Icon name="alert" size={15} /><span>{statusError}</span></div>
          )}
          <div className="modal-form-actions">
            <button type="button" className="btn btn-secondary" disabled={statusBusy} onClick={() => setStatusModal(false)}>
              取消
            </button>
            <button type="submit" className={`btn ${statusEnabled ? "btn-primary" : "btn-danger"}`} disabled={statusBusy}>
              {statusBusy ? "执行中…" : statusEnabled ? "确认恢复启用账号" : "确认停用冻结账号"}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(grantModal && isPlatform)}
        title="授予平台预置岗位"
        subtitle="将目标成员的平台标准岗位更新为所选集合（自定义角色不受影响）"
        dirty={Boolean(grantUserId.trim())}
        busy={grantBusy}
        onClose={() => !grantBusy && setGrantModal(false)}
      >
        <form onSubmit={submitGrantPlatformRoles}>
          <AccountQuickPickBar accounts={knownAccounts} value={grantUserId} onSelect={setGrantUserId} />
          <label className="form-field mt-10">
            <span>目标成员账号编号 <em>*</em></span>
            <input
              value={grantUserId}
              onChange={(e) => setGrantUserId(e.target.value)}
              placeholder="点击上方快捷选择，或粘贴成员账号编号"
            />
          </label>
          <div className="form-field mt-14">
            <span>勾选要授予的平台岗位（可多选）</span>
            <div className="preset-role-checklist">
              {PLATFORM_PRESET_ROLE_OPTIONS.map((opt) => (
                <label className="preset-role-option" key={opt.code}>
                  <input
                    type="checkbox"
                    checked={grantRoles.includes(opt.code)}
                    onChange={() => toggleGrantPreset(opt.code)}
                  />
                  <div><b>{opt.label}</b><small>{opt.desc}</small></div>
                </label>
              ))}
            </div>
          </div>
          {grantError && (
            <div className="form-error"><Icon name="alert" size={15} /><span>{grantError}</span></div>
          )}
          <div className="modal-form-actions">
            <button type="button" className="btn btn-secondary" disabled={grantBusy} onClick={() => setGrantModal(false)}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={grantBusy}>
              {grantBusy ? "授权提交中…" : "确认授予岗位"}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={bindModal}
        title="分配角色成员"
        subtitle="将已配置的岗位角色绑定至指定成员账号与业务范围"
        dirty={Boolean(bindUserId.trim())}
        busy={bindBusy}
        onClose={() => !bindBusy && setBindModal(false)}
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
            </label>
            <label className="form-field">
              <span>授权作用范围 <em>*</em></span>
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
                <option value="MERCHANT">指定入驻商家</option>
              </select>
            </label>
            <label className="form-field">
              <span>所属商家主体{bindScopeType === "MERCHANT" && <em> *</em>}</span>
              {bindScopeType === "PLATFORM" ? (
                <input value="平台全局范围" disabled readOnly />
              ) : merchants.length > 0 ? (
                <select value={bindScopeId} onChange={(e) => setBindScopeId(e.target.value)}>
                  <option value="">-- 请选择商家主体 --</option>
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
                <input value={bindRoleId} onChange={(e) => setBindRoleId(e.target.value)} placeholder="请先点击右上角「新建角色」" />
              )}
            </label>
            <div className="form-field full">
              <span>授权状态</span>
              <div className="check-group">
                <label>
                  <input type="checkbox" checked={bindEnabled} onChange={(e) => setBindEnabled(e.target.checked)} />
                  立即启用该角色绑定（取消勾选则解除绑定）
                </label>
              </div>
            </div>
          </div>
          {bindError && (
            <div className="form-error"><Icon name="alert" size={15} /><span>{bindError}</span></div>
          )}
          <div className="modal-form-actions">
            <button type="button" className="btn btn-secondary" disabled={bindBusy} onClick={() => setBindModal(false)}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={bindBusy}>
              {bindBusy ? "保存中…" : "确认提交授权"}
            </button>
          </div>
        </form>
      </ModalDialog>

      <Drawer
        open={Boolean(roleEditor)}
        width="lg"
        dirty={isRoleDrawerDirty}
        busy={roleBusy}
        title={roleEditor?.mode === "edit" ? `编辑角色权限 · ${roleEditor.role?.name ?? ""}` : "新建自定义角色"}
        subtitle={`已勾选 ${selectedPermissions.length} 项权限 · 适用范围：${scopeLabel}`}
        onClose={() => !roleBusy && setRoleEditor(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" disabled={roleBusy} onClick={() => setRoleEditor(null)}>
              取消
            </button>
            <button type="submit" form="role-matrix-form" className="btn btn-primary" disabled={roleBusy}>
              {roleBusy ? "保存中…" : roleEditor?.mode === "edit" ? "保存角色变更" : "创建角色"}
            </button>
          </>
        }
      >
        {roleEditor && (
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
                  disabled={roleEditor.mode === "edit"}
                  onChange={(event) => setRoleCode(event.target.value.toUpperCase())}
                  placeholder="大写英文，如 CATALOG_AUDITOR"
                />
              </label>
              {roleEditor.mode === "edit" && (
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
    </div>
  );
}
