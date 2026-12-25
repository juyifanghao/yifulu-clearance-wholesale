import { useMemo } from "react";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Empty,
  Input,
  Popconfirm,
  Space,
  Tag,
  type TableProps,
} from "antd";
import { ROLE_CODE_LABEL } from "../constants/domainLabels";
import {
  matchesRoleBindingKeyword,
  resolveBindingMemberDisplay,
  type RoleBindingMemberItem,
} from "../domain/permissionMembers";
import type { LiveUser } from "../types";
import { shortId } from "../utils/format";
import type { QueryErrorInfo } from "../utils/queryError";
import { ConsoleTableCard } from "./console/ConsoleTableCard";
import { CopyId } from "./primitives";

export interface RoleBindingRoleSummary {
  id: string;
  code: string;
  name: string;
}

export function RoleBindingsSection({
  isPlatform,
  isAdmin,
  canManageRoles,
  liveUser,
  bindings,
  roleById,
  merchantNameById,
  loading = false,
  bindingBusy = false,
  loadError,
  keyword,
  onKeywordChange,
  onRefresh,
  onManageUserStatus,
  onToggleBinding,
}: {
  isPlatform: boolean;
  isAdmin: boolean;
  canManageRoles: boolean;
  liveUser?: LiveUser | null;
  bindings: readonly RoleBindingMemberItem[];
  roleById: ReadonlyMap<string, RoleBindingRoleSummary>;
  merchantNameById: ReadonlyMap<string, string>;
  loading?: boolean;
  bindingBusy?: boolean;
  loadError: QueryErrorInfo | null;
  keyword: string;
  onKeywordChange: (next: string) => void;
  onRefresh: () => void;
  onManageUserStatus: (userId: string, enableAccount: boolean) => void;
  onToggleBinding: (binding: RoleBindingMemberItem) => void | Promise<void>;
}) {
  const activeAdminCount = useMemo(() => {
    const activeAdminOwners = new Set<string>();
    for (const binding of bindings) {
      if (binding.scopeType !== "PLATFORM" || !binding.enabled) continue;
      if (binding.ownerStatus === "DISABLED" || binding.ownerStatus === "DELETED") {
        continue;
      }
      const role = roleById.get(binding.roleId);
      if ((role?.code ?? binding.roleId) === "ADMIN") {
        activeAdminOwners.add(binding.ownerId);
      }
    }
    return activeAdminOwners.size;
  }, [bindings, roleById]);

  const filteredBindings = useMemo(() => {
    if (!keyword.trim()) return bindings;
    return bindings.filter((binding) => {
      const role = roleById.get(binding.roleId);
      const roleLabel = role
        ? (ROLE_CODE_LABEL[role.code] ?? role.name)
        : shortId(binding.roleId, 8);
      const scopeLabel =
        binding.scopeType === "PLATFORM"
          ? "平台全局"
          : (binding.scopeId
              ? merchantNameById.get(binding.scopeId)
              : undefined) || "指定店铺";
      return matchesRoleBindingKeyword(
        binding,
        keyword,
        roleLabel,
        scopeLabel,
        liveUser,
      );
    });
  }, [bindings, keyword, roleById, merchantNameById, liveUser]);

  if (!canManageRoles) {
    return (
      <Card
        title="已授权成员与角色绑定"
        className="border-line shadow-card"
      >
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="当前账号暂无角色管理查看权限，请联系管理员开通。"
        />
      </Card>
    );
  }

  const columns: TableProps<RoleBindingMemberItem>["columns"] = [
    {
      title: "成员账号",
      key: "member",
      render: (_, binding) => {
        const member = resolveBindingMemberDisplay(binding, liveUser);
        return (
          <div title={member.confirmTargetLabel}>
            <div className="flex flex-wrap items-center gap-1.5">
              <strong
                className={
                  member.hasLogin
                    ? "text-console font-semibold text-ink-primary"
                    : "text-console text-ink-muted"
                }
              >
                {member.primaryLabel}
              </strong>
              {member.isSelf && (
                <Tag color="blue" className="m-0 text-2xs">
                  当前
                </Tag>
              )}
              {member.statusTag && (
                <Tag
                  color={
                    member.statusTag.tone === "red" ? "error" : "default"
                  }
                  className="m-0 text-2xs"
                >
                  {member.statusTag.label}
                </Tag>
              )}
            </div>
            <div className="mt-0.5 text-caption text-ink-muted">
              <CopyId id={binding.ownerId} />
            </div>
          </div>
        );
      },
    },
    {
      title: "绑定角色",
      key: "role",
      render: (_, binding) => {
        const role = roleById.get(binding.roleId);
        const roleLabel = role
          ? (ROLE_CODE_LABEL[role.code] ?? role.name)
          : shortId(binding.roleId, 8);
        return <strong className="text-ink-primary">{roleLabel}</strong>;
      },
    },
    {
      title: "生效范围",
      key: "scope",
      render: (_, binding) => {
        const scopeMerchantName = binding.scopeId
          ? merchantNameById.get(binding.scopeId)
          : undefined;
        return (
          <div>
            <div className="text-console font-medium text-ink-primary">
              {binding.scopeType === "PLATFORM"
                ? "平台全局"
                : scopeMerchantName || "指定店铺"}
            </div>
            {binding.scopeId && (
              <div className="text-caption text-ink-muted">
                <CopyId id={binding.scopeId} />
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "状态",
      key: "status",
      render: (_, binding) => (
        <Tag color={binding.enabled ? "success" : "default"} className="m-0">
          {binding.enabled ? "启用中" : "已停用"}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, binding) => {
        const role = roleById.get(binding.roleId);
        const roleLabel = role
          ? (ROLE_CODE_LABEL[role.code] ?? role.name)
          : shortId(binding.roleId, 8);
        const isAdminRole = (role?.code ?? binding.roleId) === "ADMIN";
        const isSelfAccount = Boolean(
          liveUser?.id && binding.ownerId === liveUser.id,
        );
        const isDeletedAccount = binding.ownerStatus === "DELETED";
        const isDisabledAccount = binding.ownerStatus === "DISABLED";
        const member = resolveBindingMemberDisplay(binding, liveUser);
        const adminUnbindBlocked =
          isAdminRole &&
          (isSelfAccount || activeAdminCount <= 1 || !binding.enabled);
        const unbindDisabledTitle = !isAdminRole
          ? undefined
          : isSelfAccount
            ? "不可在此处解除当前登录本人的系统管理员绑定"
            : activeAdminCount <= 1
              ? "系统至少需保留一名启用中的系统管理员，不可解除最后一位管理员绑定"
              : !binding.enabled
                ? "该系统管理员绑定已停用"
                : undefined;

        return (
          <Space size={4} wrap>
            {isPlatform && isAdmin && (
              <Button
                type="link"
                size="small"
                disabled={isAdminRole || isSelfAccount || isDeletedAccount}
                title={
                  isSelfAccount
                    ? "不能停用当前正在登录的本人账号"
                    : isAdminRole
                      ? "系统管理员账号受保护，请先解除其管理员角色绑定后再管控账号"
                      : isDeletedAccount
                        ? "该账号已自主注销，不可再启停"
                        : isDisabledAccount
                          ? `恢复账号 ${member.confirmTargetLabel} 登录权限`
                          : `停用或恢复账号 ${member.confirmTargetLabel} 登录权限`
                }
                onClick={() =>
                  onManageUserStatus(binding.ownerId, isDisabledAccount)
                }
              >
                账号管控
              </Button>
            )}
            <Popconfirm
              title={`确认解除「${member.confirmTargetLabel}」的角色绑定？`}
              description={
                isAdminRole
                  ? `解除后将立即收回「${member.confirmTargetLabel}」的系统管理员全平台权限，请确认系统内仍有其他可用管理员。`
                  : `解除后将立即收回「${member.confirmTargetLabel}」的「${roleLabel}」权限。`
              }
              okText="确认解除"
              cancelText="取消"
              okButtonProps={{ danger: true, loading: bindingBusy }}
              disabled={adminUnbindBlocked || bindingBusy}
              onConfirm={() => onToggleBinding(binding)}
            >
              <Button
                type="link"
                size="small"
                danger
                disabled={adminUnbindBlocked || bindingBusy}
                title={unbindDisabledTitle}
              >
                解除绑定
              </Button>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <ConsoleTableCard<RoleBindingMemberItem>
      toolbar={
        <>
          <strong className="text-console font-semibold text-ink-primary">
            已授权成员与角色绑定
          </strong>
          {bindings.length > 0 && (
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={keyword}
              onChange={(e) => onKeywordChange(e.target.value)}
              placeholder="筛选成员账号 / ID / 角色"
              aria-label="筛选已授权成员与角色绑定"
              className="w-64"
            />
          )}
        </>
      }
      toolbarExtra={
        <Button size="small" icon={<ReloadOutlined />} onClick={onRefresh}>
          刷新列表
        </Button>
      }
      error={
        loadError && bindings.length === 0
          ? {
              title: "成员绑定读取失败",
              message: loadError.message,
              retryText: "重试",
              onRetry: onRefresh,
            }
          : null
      }
      columns={columns}
      dataSource={filteredBindings}
      rowKey="id"
      loading={loading}
      emptyTitle={
        bindings.length === 0
          ? "暂无角色绑定记录"
          : `未找到匹配「${keyword.trim()}」的成员或角色绑定`
      }
    />
  );
}
