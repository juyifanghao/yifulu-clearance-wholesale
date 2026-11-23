import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  LiveUser,
  ToastMessage,
} from "../../types";
import {
  Avatar,
  CopyId,
  Icon,
  PERMISSION_LABELS,
  PageTitle,
  Panel,
  StatusBadge,
} from "../../components/ui";
import {
  ROLE_CODE_LABEL,
} from "../../constants/domainLabels";

const PLATFORM_PERMISSION_CODES = [
  "platform.merchant.review",
  "platform.clearance.review",
  "platform.wholesale.review",
  "platform.catalog.manage",
  "platform.order.read",
  "platform.aftersales.decide",
  "platform.payment.verify",
  "platform.reconciliation.read",
  "platform.role.manage",
  "platform.audit.read",
];

const MERCHANT_PERMISSION_CODES = [
  "merchant.clearance.create",
  "merchant.clearance.edit",
  "merchant.wholesale.create",
  "merchant.wholesale.edit",
  "merchant.inventory.read",
  "merchant.inventory.adjust",
  "merchant.quote.read",
  "merchant.quote.reply",
  "merchant.order.read",
  "merchant.order.ship",
  "merchant.pickup.verify",
  "merchant.aftersales.read",
  "merchant.aftersales.review",
  "merchant.refund.request",
  "merchant.staff.manage",
  "merchant.shop.edit",
];

const PLATFORM_PRESET_OPTIONS = [
  {
    code: "REVIEWER",
    label: "准入与商品审核员",
    desc: "商家准入、清仓/批发商品审核与类目字典维护",
  },
  {
    code: "FINANCE",
    label: "财务核验员",
    desc: "TEST/银行收款核验、微信/模拟退款执行与渠道对账",
  },
  {
    code: "SUPPORT",
    label: "售后与客服专员",
    desc: "全平台订单监管查阅与争议售后裁决",
  },
];

interface RemoteRoleItem {
  id: string;
  code: string;
  name: string;
  scopeType: string;
  scopeId: string;
  permissions: string[];
  enabled: boolean;
}

interface RemoteBindingItem {
  id: string;
  ownerId: string;
  scopeType: string;
  scopeId: string;
  roleId: string;
  enabled: boolean;
}

export function PermissionsPage({
  isPlatform,
  liveUser,
  onNotify,
}: {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [roleModal, setRoleModal] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(() =>
    isPlatform ? ["platform.catalog.manage"] : ["merchant.inventory.adjust"],
  );
  const [roleBusy, setRoleBusy] = useState(false);

  // Grant preset platform roles modal (platform.roles)
  const [grantModal, setGrantModal] = useState(false);
  const [grantUserId, setGrantUserId] = useState("");
  const [grantRoles, setGrantRoles] = useState<string[]>(["REVIEWER"]);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantError, setGrantError] = useState("");

  // Bind custom role modal (role.binding)
  const [bindModal, setBindModal] = useState(false);
  const [bindUserId, setBindUserId] = useState("");
  const [bindScopeType, setBindScopeType] = useState<"PLATFORM" | "MERCHANT">(
    isPlatform ? "PLATFORM" : "MERCHANT",
  );
  const [bindScopeId, setBindScopeId] = useState("");
  const [bindRoleId, setBindRoleId] = useState("");
  const [bindEnabled, setBindEnabled] = useState(true);
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState("");

  const [remoteRoles, setRemoteRoles] = useState<RemoteRoleItem[]>([]);
  const [remoteBindings, setRemoteBindings] = useState<RemoteBindingItem[]>([]);

  const merchantId = liveUser?.merchants[0]?.id ?? "";
  const liveRoles = isPlatform
    ? (liveUser?.platformRoles ?? [])
    : (liveUser?.merchants[0]?.roles ?? []);
  const livePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (liveUser?.merchants[0]?.permissions ?? []);
  const isAdmin = !api.isLive()
    ? true
    : Boolean(liveUser?.platformRoles?.includes("ADMIN"));
  const canManageRoles = !api.isLive()
    ? true
    : isPlatform
      ? Boolean(livePermissions.includes("platform.role.manage"))
      : Boolean(livePermissions.includes("merchant.staff.manage"));

  const loadGovernanceRoles = useCallback(async () => {
    if (!api.isLive() || !canManageRoles) {
      setRemoteRoles([]);
      setRemoteBindings([]);
      return;
    }
    const scope = isPlatform ? "platform" : "merchant";
    const targetMerchant = isPlatform ? undefined : merchantId;
    const [rolesRes, bindingsRes] = await Promise.allSettled([
      api.query<any>("roles", scope, targetMerchant),
      api.query<any>("roleBindings", scope, targetMerchant),
    ]);
    if (rolesRes.status === "fulfilled") {
      setRemoteRoles(
        rolesRes.value.items.map((item: any) => ({
          id: String(item.id ?? ""),
          code: String(item.code ?? item.id ?? ""),
          name: String(item.name ?? item.code ?? "自定义角色"),
          scopeType: String(
            item.scopeType ?? (isPlatform ? "PLATFORM" : "MERCHANT"),
          ),
          scopeId: String(item.scopeId ?? ""),
          permissions: Array.isArray(item.permissions) ? item.permissions : [],
          enabled: item.enabled !== false,
        })),
      );
    } else {
      setRemoteRoles([]);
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
    } else {
      setRemoteBindings([]);
    }
  }, [isPlatform, merchantId, canManageRoles]);

  useEffect(() => {
    void loadGovernanceRoles();
  }, [loadGovernanceRoles]);

  const roleById = new Map(remoteRoles.map((r) => [r.id, r]));
  const activeCountByRole = new Map<string, number>();
  for (const b of remoteBindings) {
    if (b.enabled) {
      activeCountByRole.set(b.roleId, (activeCountByRole.get(b.roleId) ?? 0) + 1);
    }
  }

  const scopeLabel = isPlatform
    ? "平台全局"
    : (liveUser?.merchants[0]?.name ?? "当前店铺");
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
        },
        ...remoteRoles.map((item, idx) => ({
          id: item.id || item.code,
          name: ROLE_CODE_LABEL[item.code] ?? item.name,
          scope: `${scopeLabel} · ${item.code}`,
          members: activeCountByRole.get(item.id) ?? 0,
          permissions: item.permissions.length,
          color: ["purple", "orange", "green"][idx % 3],
          bindableRoleId: item.id,
        })),
      ]
    : isPlatform
      ? [
          {
            id: "demo-admin",
            name: "平台管理员",
            scope: "平台",
            members: 2,
            permissions: 10,
            color: "blue",
            bindableRoleId: "role_demo_admin",
          },
          {
            id: "demo-reviewer",
            name: "商品审核员",
            scope: "平台",
            members: 4,
            permissions: 4,
            color: "purple",
            bindableRoleId: "role_demo_reviewer",
          },
          {
            id: "demo-finance",
            name: "财务核验员",
            scope: "平台",
            members: 2,
            permissions: 2,
            color: "orange",
            bindableRoleId: "role_demo_finance",
          },
          {
            id: "demo-support",
            name: "售后专员",
            scope: "平台",
            members: 3,
            permissions: 2,
            color: "green",
            bindableRoleId: "role_demo_support",
          },
        ]
      : [
          {
            id: "m-owner",
            name: "店铺负责人",
            scope: "演示商家",
            members: 1,
            permissions: 16,
            color: "blue",
            bindableRoleId: "",
          },
        ];

  const toggleCreatePermission = (code: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const createRole = async (event: FormEvent) => {
    event.preventDefault();
    if (!roleName.trim() || !roleCode.trim()) {
      onNotify("请填写角色名称和编码", "warning");
      return;
    }
    if (selectedPermissions.length === 0) {
      onNotify("请至少勾选一项受控权限码", "warning");
      return;
    }
    setRoleBusy(true);
    try {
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
        onNotify("自定义角色已创建", "success");
      } else onNotify("演示角色已创建", "success");
      setRoleModal(false);
      setRoleName("");
      setRoleCode("");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "角色创建失败",
        "warning",
      );
    } finally {
      setRoleBusy(false);
    }
  };

  const toggleGrantPreset = (code: string) => {
    setGrantRoles((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const submitGrantPlatformRoles = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = grantUserId.trim();
    if (!targetUser) {
      setGrantError("请填写目标账号的 User ID（例如 usr_...）");
      return;
    }
    setGrantBusy(true);
    setGrantError("");
    try {
      if (api.isLive()) {
        await api.runCommand("platform.roles", {
          userId: targetUser,
          roles: grantRoles,
        });
        await loadGovernanceRoles();
      }
      onNotify(
        grantRoles.length > 0
          ? `已向账号 ${targetUser} 授予平台角色：${grantRoles.join(" / ")}`
          : `已清空账号 ${targetUser} 的平台预置角色`,
        "success",
      );
      setGrantModal(false);
      setGrantUserId("");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "授予平台角色失败";
      setGrantError(msg);
    } finally {
      setGrantBusy(false);
    }
  };

  const openBindModal = (prefillRoleId?: string, prefillUserId?: string) => {
    setBindError("");
    const defaultScope = isPlatform ? "PLATFORM" : "MERCHANT";
    setBindScopeType(defaultScope);
    setBindScopeId(defaultScope === "MERCHANT" ? merchantId : "");
    setBindRoleId(prefillRoleId || remoteRoles[0]?.id || "");
    setBindUserId(prefillUserId || "");
    setBindEnabled(true);
    setBindModal(true);
  };

  const submitRoleBinding = async (event: FormEvent) => {
    event.preventDefault();
    const targetUser = bindUserId.trim();
    const targetRole = bindRoleId.trim();
    const effectiveScopeId =
      bindScopeType === "PLATFORM" ? "" : bindScopeId.trim();
    if (!targetUser) {
      setBindError("请填写目标用户 ID（例如 usr_...）");
      return;
    }
    if (!targetRole) {
      setBindError("请选择或输入要绑定的角色");
      return;
    }
    if (bindScopeType === "MERCHANT" && !effectiveScopeId) {
      setBindError("商家岗位绑定请填写对应的商家编号");
      return;
    }
    setBindBusy(true);
    setBindError("");
    try {
      if (api.isLive()) {
        await api.runCommand("role.binding", {
          userId: targetUser,
          roleId: targetRole,
          scopeType: bindScopeType,
          scopeId: effectiveScopeId,
          enabled: bindEnabled,
        });
        await loadGovernanceRoles();
      }
      onNotify(
        bindEnabled
          ? `已将角色 ${targetRole} 绑定至用户 ${targetUser}`
          : `已解除用户 ${targetUser} 的角色绑定 ${targetRole}`,
        "success",
      );
      setBindModal(false);
      setBindUserId("");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "角色绑定变更失败";
      setBindError(msg);
    } finally {
      setBindBusy(false);
    }
  };

  const toggleExistingBinding = async (binding: RemoteBindingItem) => {
    if (!api.isLive()) return;
    try {
      await api.runCommand("role.binding", {
        userId: binding.ownerId,
        roleId: binding.roleId,
        scopeType: binding.scopeType,
        scopeId: binding.scopeType === "PLATFORM" ? "" : binding.scopeId,
        enabled: !binding.enabled,
      });
      await loadGovernanceRoles();
      onNotify(
        !binding.enabled ? "角色绑定已恢复启用" : "角色绑定已停用解绑",
        "info",
      );
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "切换绑定状态失败",
        "warning",
      );
    }
  };

  const permissionChoices = isPlatform
    ? PLATFORM_PERMISSION_CODES
    : MERCHANT_PERMISSION_CODES;

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "角色与权限治理" : "员工与权限"}
        action={
          <div className="page-title-actions">
            {isPlatform && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!isAdmin}
                title={
                  isAdmin ? undefined : "仅系统管理员可分配平台岗位角色"
                }
                onClick={() => {
                  setGrantError("");
                  setGrantModal(true);
                }}
              >
                <Icon name="shield" size={16} />
                授予平台角色
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canManageRoles}
              title={canManageRoles ? undefined : "当前账号无角色绑定权限"}
              onClick={() => openBindModal()}
            >
              <Icon name="users" size={16} />
              绑定自定义角色
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canManageRoles}
              title={canManageRoles ? undefined : "当前账号无角色管理权限"}
              onClick={() => {
                setSelectedPermissions(
                  isPlatform
                    ? ["platform.catalog.manage"]
                    : ["merchant.inventory.adjust"],
                );
                setRoleModal(true);
              }}
            >
              <Icon name="plus" size={16} />
              新建角色
            </button>
          </div>
        }
      />
      <div className="role-grid">
        {roles.map((role) => (
          <div className="role-card" key={role.id}>
            <div className={`role-avatar role-${role.color}`}>
              <Icon name="users" size={21} />
            </div>
            <div className="role-body">
              <div className="role-title">
                <b>{role.name}</b>
              </div>
              <span className="role-scope">{role.scope}</span>
              <div className="role-meta">
                <span>
                  <b>{role.members}</b> 绑定人员
                </span>
                <span>
                  <b>{role.permissions}</b> 项权限
                </span>
              </div>
              {role.bindableRoleId ? (
                <button
                  type="button"
                  className="role-edit"
                  disabled={!canManageRoles}
                  title={
                    canManageRoles ? undefined : "当前账号无角色绑定管理权限"
                  }
                  onClick={() => openBindModal(role.bindableRoleId)}
                >
                  分配给成员 <Icon name="arrow" size={14} />
                </button>
              ) : (
                <span className="role-scope role-scope-note">
                  当前登录会话实时权限摘要
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <Panel
        title="已分配成员列表"
        action={
          api.isLive() && canManageRoles ? (
            <button
              type="button"
              className="link-button"
              onClick={() => void loadGovernanceRoles()}
            >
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
                <b>系统管理员</b> 授予演示账号 <strong>审核员 / 财务核验员</strong>{" "}
                岗位权限<small>演示模式示例记录</small>
              </span>
            </div>
          </div>
        ) : !canManageRoles ? (
          <div className="empty-inline">
            当前账号暂无角色管理查看权限，请联系管理员开通。
          </div>
        ) : remoteBindings.length === 0 ? (
          <div className="empty-inline">
            暂无角色绑定记录，点击右上角「授予平台角色」或「绑定自定义角色」即可完成成员授权。
          </div>
        ) : (
          <div className="data-table role-bindings-table">
            <div className="data-thead">
              <span>成员账号</span>
              <span>绑定角色</span>
              <span>适用范围</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {remoteBindings.map((binding) => {
              const role = roleById.get(binding.roleId);
              const isAdminRole = role?.code === "ADMIN";
              return (
                <div className="data-tr" key={binding.id}>
                  <span>
                    <CopyId id={binding.ownerId} />
                    <small>
                      绑定单 <CopyId id={binding.id} />
                    </small>
                  </span>
                  <span>
                    <b>
                      {role
                        ? (ROLE_CODE_LABEL[role.code] ?? role.name)
                        : binding.roleId}
                    </b>
                    <small>
                      <CopyId id={binding.roleId} />
                    </small>
                  </span>
                  <span>
                    {binding.scopeType === "PLATFORM"
                      ? "平台全局"
                      : "指定商家"}
                    {binding.scopeId ? (
                      <small>
                        <CopyId id={binding.scopeId} />
                      </small>
                    ) : null}
                  </span>
                  <span>
                    <StatusBadge
                      status={binding.enabled ? "启用中" : "已停用"}
                    />
                  </span>
                  <span className="row-actions">
                    <button
                      type="button"
                      className="link-button"
                      disabled={isAdminRole}
                      title={
                        isAdminRole
                          ? "系统管理员账号受保护，不可在此处停用"
                          : undefined
                      }
                      onClick={() => void toggleExistingBinding(binding)}
                    >
                      {binding.enabled ? "解除绑定" : "恢复绑定"}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/* Grant Preset Platform Roles Modal (platform.roles) */}
      {grantModal && isPlatform && (
        <div className="modal-backdrop" onClick={() => setGrantModal(false)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>分配平台岗位角色</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setGrantModal(false)}
                aria-label="关闭授予平台角色弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitGrantPlatformRoles}
            >
              <div className="section-tip">
                <Icon name="shield" size={17} />
                <span>
                  该操作将目标用户的平台预置岗位更新为下方所选集合（自定义角色不受影响）。
                </span>
              </div>
              <label className="form-field">
                <span>
                  目标成员账号编号 <em>*</em>
                </span>
                <input
                  value={grantUserId}
                  onChange={(e) => setGrantUserId(e.target.value)}
                  placeholder="输入已注册成员的账号编号，例如 usr_..."
                />
              </label>
              <div className="form-field mt-14">
                <span>勾选要授予的平台岗位（可多选）</span>
                <div className="preset-role-checklist">
                  {PLATFORM_PRESET_OPTIONS.map((opt) => (
                    <label className="preset-role-option" key={opt.code}>
                      <input
                        type="checkbox"
                        checked={grantRoles.includes(opt.code)}
                        onChange={() => toggleGrantPreset(opt.code)}
                      />
                      <div>
                        <b>{opt.label}</b>
                        <small>{opt.desc}</small>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
              {grantError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{grantError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setGrantModal(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={grantBusy}
                >
                  {grantBusy ? "授权提交中…" : "确认授予平台角色"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bind Custom Role Modal (role.binding) */}
      {bindModal && (
        <div className="modal-backdrop" onClick={() => setBindModal(false)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>绑定自定义角色</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setBindModal(false)}
                aria-label="关闭绑定自定义角色弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitRoleBinding}
            >
              <div className="form-grid">
                <label className="form-field full">
                  <span>
                    目标成员账号编号 <em>*</em>
                  </span>
                  <input
                    value={bindUserId}
                    onChange={(e) => setBindUserId(e.target.value)}
                    placeholder="输入目标账号编号，例如 usr_..."
                  />
                </label>
                <label className="form-field">
                  <span>
                    适用范围 <em>*</em>
                  </span>
                  <select
                    value={bindScopeType}
                    onChange={(e) => {
                      const next = e.target.value as "PLATFORM" | "MERCHANT";
                      setBindScopeType(next);
                      if (next === "PLATFORM") setBindScopeId("");
                      else if (!bindScopeId) setBindScopeId(merchantId);
                    }}
                  >
                    <option value="PLATFORM">平台全局</option>
                    <option value="MERCHANT">指定商家</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>
                    所属商家编号
                    {bindScopeType === "MERCHANT" && <em> *</em>}
                  </span>
                  <input
                    value={bindScopeType === "PLATFORM" ? "" : bindScopeId}
                    disabled={bindScopeType === "PLATFORM"}
                    onChange={(e) => setBindScopeId(e.target.value)}
                    placeholder={
                      bindScopeType === "PLATFORM"
                        ? "平台全局无需填写"
                        : "输入商家编号，例如 mer_..."
                    }
                  />
                </label>
                <label className="form-field full">
                  <span>
                    选择角色 <em>*</em>
                  </span>
                  {remoteRoles.length > 0 ? (
                    <select
                      value={bindRoleId}
                      onChange={(e) => setBindRoleId(e.target.value)}
                    >
                      <option value="">-- 请选择已创建的角色 --</option>
                      {remoteRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {ROLE_CODE_LABEL[r.code] ?? r.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={bindRoleId}
                      onChange={(e) => setBindRoleId(e.target.value)}
                      placeholder="请先创建自定义角色"
                    />
                  )}
                </label>
                <div className="form-field full">
                  <span>启用状态</span>
                  <div className="check-group">
                    <label>
                      <input
                        type="checkbox"
                        checked={bindEnabled}
                        onChange={(e) => setBindEnabled(e.target.checked)}
                      />
                      启用该角色绑定（取消勾选则解除绑定）
                    </label>
                  </div>
                </div>
              </div>
              {bindError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{bindError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setBindModal(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={bindBusy}
                >
                  {bindBusy ? "保存中…" : "确认提交绑定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Role Modal (role.create) */}
      {roleModal && (
        <div className="modal-backdrop" onClick={() => setRoleModal(false)}>
          <div
            className="editor-modal role-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>新建自定义角色</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setRoleModal(false)}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form className="editor-body" onSubmit={createRole}>
              <div className="form-grid">
                <label className="form-field">
                  <span>
                    角色名称 <em>*</em>
                  </span>
                  <input
                    value={roleName}
                    onChange={(event) => setRoleName(event.target.value)}
                    placeholder="例如：商品巡检专员"
                  />
                </label>
                <label className="form-field">
                  <span>
                    角色编码 <em>*</em>
                  </span>
                  <input
                    value={roleCode}
                    onChange={(event) => setRoleCode(event.target.value)}
                    placeholder="例如：CATALOG_AUDITOR"
                  />
                </label>
              </div>
              <div className="form-field mt-14">
                <span>
                  勾选角色权限项 <em>*</em>
                </span>
                <div className="permission-code-grid">
                  {permissionChoices.map((permission) => (
                    <label key={permission} className="live-category-chip">
                      <input
                        type="checkbox"
                        checked={selectedPermissions.includes(permission)}
                        onChange={() => toggleCreatePermission(permission)}
                      />
                      <span>{PERMISSION_LABELS[permission] ?? permission}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRoleModal(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={roleBusy}
                >
                  {roleBusy ? "保存中…" : "创建角色"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
