import { useMemo } from "react";
import type { LiveUser } from "../types";
import { Popconfirm } from "./Overlays";
import { Avatar, CopyId, Icon, Panel, QueryErrorBanner, StatusBadge, shortId } from "./ui";
import { ROLE_CODE_LABEL } from "../constants/domainLabels";
import {
  matchesRoleBindingKeyword,
  resolveBindingMemberDisplay,
  type RoleBindingMemberItem,
} from "../domain/permissionMembers";
import type { QueryErrorInfo } from "../utils/useRequestEpoch";

export interface RoleBindingRoleSummary {
  id: string;
  code: string;
  name: string;
}

export function RoleBindingsSection({
  isLive,
  isPlatform,
  isAdmin,
  canManageRoles,
  liveUser,
  bindings,
  roleById,
  merchantNameById,
  loadError,
  keyword,
  onKeywordChange,
  onRefresh,
  onManageUserStatus,
  onToggleBinding,
}: {
  isLive: boolean;
  isPlatform: boolean;
  isAdmin: boolean;
  canManageRoles: boolean;
  liveUser?: LiveUser | null;
  bindings: readonly RoleBindingMemberItem[];
  roleById: ReadonlyMap<string, RoleBindingRoleSummary>;
  merchantNameById: ReadonlyMap<string, string>;
  loadError: QueryErrorInfo | null;
  keyword: string;
  onKeywordChange: (next: string) => void;
  onRefresh: () => void;
  onManageUserStatus: (userId: string, enableAccount: boolean) => void;
  onToggleBinding: (binding: RoleBindingMemberItem) => void | Promise<void>;
}) {
  const filteredBindings = useMemo(() => {
    if (!keyword.trim()) return bindings;
    return bindings.filter((binding) => {
      const role = roleById.get(binding.roleId);
      const roleLabel = role ? (ROLE_CODE_LABEL[role.code] ?? role.name) : shortId(binding.roleId, 8);
      const scopeLabel =
        binding.scopeType === "PLATFORM"
          ? "平台全局"
          : (binding.scopeId ? merchantNameById.get(binding.scopeId) : undefined) || "指定店铺";
      return matchesRoleBindingKeyword(binding, keyword, roleLabel, scopeLabel, liveUser);
    });
  }, [bindings, keyword, roleById, merchantNameById, liveUser]);

  return (
    <Panel
      title="已授权成员与角色绑定"
      action={
        isLive && canManageRoles ? (
          <div className="role-bindings-toolbar">
            {bindings.length > 0 && (
              <input
                type="search"
                className="role-bindings-search"
                value={keyword}
                onChange={(e) => onKeywordChange(e.target.value)}
                placeholder="筛选成员账号 / ID / 角色"
                aria-label="筛选已授权成员与角色绑定"
              />
            )}
            <button type="button" className="link-button" onClick={onRefresh}>
              <Icon name="refresh" size={14} /> 刷新列表
            </button>
          </div>
        ) : undefined
      }
    >
      {!isLive ? (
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
      ) : loadError && bindings.length === 0 ? (
        <QueryErrorBanner
          compact
          error={loadError}
          title="成员绑定读取失败"
          onRetry={onRefresh}
        />
      ) : bindings.length === 0 ? (
        <div className="empty-inline">暂无角色绑定记录</div>
      ) : filteredBindings.length === 0 ? (
        <div className="empty-inline">未找到匹配「{keyword.trim()}」的成员或角色绑定</div>
      ) : (
        <div className="data-table role-bindings-table">
          <div className="data-thead">
            <span>成员账号</span>
            <span>绑定角色</span>
            <span>生效范围</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {filteredBindings.map((binding) => {
            const role = roleById.get(binding.roleId);
            const roleLabel = role ? (ROLE_CODE_LABEL[role.code] ?? role.name) : shortId(binding.roleId, 8);
            const isAdminRole = role?.code === "ADMIN";
            const isSelfAccount = Boolean(liveUser?.id && binding.ownerId === liveUser.id);
            const isDeletedAccount = binding.ownerStatus === "DELETED";
            const isDisabledAccount = binding.ownerStatus === "DISABLED";
            const scopeMerchantName = binding.scopeId ? merchantNameById.get(binding.scopeId) : undefined;
            const member = resolveBindingMemberDisplay(binding, liveUser);
            return (
              <div className="data-tr" key={binding.id}>
                <span className="member-account-cell" title={member.confirmTargetLabel}>
                  <span className="member-account-main">
                    <b className={member.hasLogin ? undefined : "muted-inline"}>{member.primaryLabel}</b>
                    {member.isSelf && <span className="member-account-tag">当前</span>}
                    {member.statusTag && (
                      <span className={`member-account-tag is-${member.statusTag.tone}`}>
                        {member.statusTag.label}
                      </span>
                    )}
                  </span>
                  <small><CopyId id={binding.ownerId} /></small>
                </span>
                <span>
                  <b>{roleLabel}</b>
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
                      disabled={isAdminRole || isSelfAccount || isDeletedAccount}
                      title={
                        isSelfAccount
                          ? "不能停用当前正在登录的本人账号"
                          : isAdminRole
                            ? "系统管理员账号受保护，不可在此处停用"
                            : isDeletedAccount
                              ? "该账号已自主注销，不可再启停"
                              : isDisabledAccount
                                ? `恢复账号 ${member.confirmTargetLabel} 登录权限`
                                : `停用或恢复账号 ${member.confirmTargetLabel} 登录权限`
                      }
                      onClick={() => onManageUserStatus(binding.ownerId, isDisabledAccount)}
                    >
                      账号管控
                    </button>
                  )}
                  {binding.enabled ? (
                    <Popconfirm
                      title={`确认解除「${member.confirmTargetLabel}」的角色绑定？`}
                      desc={`解除后将立即收回「${member.confirmTargetLabel}」的「${roleLabel}」权限。`}
                      confirmText="确认解除"
                      danger
                      disabled={isAdminRole}
                      buttonTitle={isAdminRole ? "系统管理员账号受保护，不可在此处解绑" : undefined}
                      className="link-button link-red"
                      onConfirm={() => onToggleBinding(binding)}
                    >
                      解除绑定
                    </Popconfirm>
                  ) : (
                    <button
                      type="button"
                      className="link-button link-green"
                      disabled={isAdminRole || isDeletedAccount}
                      title={
                        isAdminRole
                          ? "系统管理员账号受保护，不可在此处变更"
                          : isDeletedAccount
                            ? "已注销账号不可恢复角色绑定"
                            : undefined
                      }
                      onClick={() => void onToggleBinding(binding)}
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
  );
}
