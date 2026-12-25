import type { LiveUser, Merchant } from "../types";
import { shortId } from "../utils/format";

export type RoleBindingOwnerStatus = "ACTIVE" | "DISABLED" | "DELETED";

export interface RoleBindingRowInput {
  id?: string | null;
  ownerId?: string | null;
  scopeType?: string | null;
  scopeId?: string | null;
  roleId?: string | null;
  enabled?: boolean | null;
  _ownerLogin?: string | null;
  _ownerStatus?: string | null;
}

export interface RoleBindingMemberItem {
  id: string;
  ownerId: string;
  scopeType: string;
  scopeId: string;
  roleId: string;
  enabled: boolean;
  ownerLogin: string | null;
  ownerStatus: RoleBindingOwnerStatus | null;
}

export interface MemberAccountMeta {
  login: string | null;
  status: RoleBindingOwnerStatus | null;
  isSelf: boolean;
  merchantName?: string;
}

export interface BindingMemberDisplay {
  primaryLabel: string;
  hasLogin: boolean;
  isSelf: boolean;
  statusTag: { label: string; tone: "red" | "gray" } | null;
  confirmTargetLabel: string;
}

function normalizeOwnerStatus(raw?: string | null): RoleBindingOwnerStatus | null {
  if (raw === "ACTIVE" || raw === "DISABLED" || raw === "DELETED") return raw;
  return null;
}

function normalizeOwnerLogin(raw?: string | null, status?: RoleBindingOwnerStatus | null): string | null {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || status === "DELETED" || trimmed.startsWith("deleted_")) return null;
  return trimmed;
}

export function normalizeRoleBindingItem(item: RoleBindingRowInput): RoleBindingMemberItem {
  const ownerStatus = normalizeOwnerStatus(item._ownerStatus);
  const ownerLogin = normalizeOwnerLogin(item._ownerLogin, ownerStatus);
  return {
    id: String(item.id ?? ""),
    ownerId: String(item.ownerId ?? ""),
    scopeType: String(item.scopeType ?? ""),
    scopeId: String(item.scopeId ?? ""),
    roleId: String(item.roleId ?? ""),
    enabled: Boolean(item.enabled),
    ownerLogin,
    ownerStatus,
  };
}

export function resolveBindingMemberDisplay(
  binding: Pick<RoleBindingMemberItem, "ownerId" | "ownerLogin" | "ownerStatus">,
  liveUser?: Pick<LiveUser, "id" | "login"> | null,
): BindingMemberDisplay {
  const isSelf = Boolean(liveUser?.id && binding.ownerId === liveUser.id);
  const fallbackSelfLogin = isSelf ? normalizeOwnerLogin(liveUser?.login, "ACTIVE") : null;
  const login = normalizeOwnerLogin(binding.ownerLogin, binding.ownerStatus) ?? fallbackSelfLogin;
  const idSuffix = binding.ownerId ? shortId(binding.ownerId, 6) : "";

  if (login) {
    const statusTag =
      binding.ownerStatus === "DISABLED"
        ? { label: "账号已停用", tone: "red" as const }
        : binding.ownerStatus === "DELETED"
          ? { label: "账号已注销", tone: "gray" as const }
          : null;
    return {
      primaryLabel: login,
      hasLogin: true,
      isSelf,
      statusTag,
      confirmTargetLabel: idSuffix ? `${login}（${idSuffix}）` : login,
    };
  }

  if (binding.ownerStatus === "DELETED") {
    return {
      primaryLabel: "已注销账号",
      hasLogin: false,
      isSelf,
      statusTag: null,
      confirmTargetLabel: idSuffix ? `已注销账号（${idSuffix}）` : "已注销账号",
    };
  }

  return {
    primaryLabel: "缺失账号档案",
    hasLogin: false,
    isSelf,
    statusTag: binding.ownerStatus === "DISABLED" ? { label: "账号已停用", tone: "red" } : null,
    confirmTargetLabel: idSuffix ? `缺失账号档案（${idSuffix}）` : "缺失账号档案",
  };
}

export function buildMemberAccountIndex(
  liveUser: Pick<LiveUser, "id" | "login"> | null | undefined,
  bindings: readonly RoleBindingMemberItem[],
  merchants: readonly Pick<
    Merchant,
    "ownerId" | "name" | "ownerLogin" | "ownerStatus"
  >[] = [],
): Map<string, MemberAccountMeta> {
  const index = new Map<string, MemberAccountMeta>();

  if (liveUser?.id) {
    index.set(liveUser.id, {
      login: normalizeOwnerLogin(liveUser.login, "ACTIVE"),
      status: "ACTIVE",
      isSelf: true,
    });
  }

  for (const b of bindings) {
    if (!b.ownerId) continue;
    const prev = index.get(b.ownerId);
    const login = prev?.login ?? b.ownerLogin;
    const status = prev?.status ?? b.ownerStatus;
    index.set(b.ownerId, {
      login,
      status,
      isSelf: prev?.isSelf ?? Boolean(liveUser?.id && b.ownerId === liveUser.id),
      merchantName: prev?.merchantName,
    });
  }

  for (const m of merchants) {
    if (!m.ownerId) continue;
    const ownerStatus = normalizeOwnerStatus(m.ownerStatus);
    const ownerLogin = normalizeOwnerLogin(m.ownerLogin, ownerStatus);
    const prev = index.get(m.ownerId);
    if (prev) {
      index.set(m.ownerId, {
        ...prev,
        login: prev.login ?? ownerLogin,
        status: prev.status ?? ownerStatus,
        merchantName: prev.merchantName ?? (m.name || undefined),
      });
    } else {
      index.set(m.ownerId, {
        login: ownerLogin,
        status: ownerStatus,
        isSelf: Boolean(liveUser?.id && m.ownerId === liveUser.id),
        merchantName: m.name || undefined,
      });
    }
  }

  return index;
}

export function formatMemberTargetLabel(
  userId: string,
  accountIndex: ReadonlyMap<string, MemberAccountMeta>,
): string {
  const uid = userId.trim();
  if (!uid) return "";
  const meta = accountIndex.get(uid);
  const idSuffix = shortId(uid, 6);
  if (meta?.login) {
    return `${meta.login}（${idSuffix}）`;
  }
  if (meta?.status === "DELETED") {
    return `已注销账号（${idSuffix}）`;
  }
  if (meta?.merchantName) {
    return `${meta.merchantName}主账号（${idSuffix}）`;
  }
  return idSuffix;
}

export function formatSelectedAccountHint(
  userId: string,
  accountIndex: ReadonlyMap<string, MemberAccountMeta>,
): string | null {
  const uid = userId.trim();
  if (!uid) return null;
  const meta = accountIndex.get(uid);
  if (!meta) return null;
  const statusLabel =
    meta.status === "DISABLED"
      ? "账号已停用"
      : meta.status === "DELETED"
        ? "账号已注销"
        : meta.status === "ACTIVE"
          ? "账号正常"
          : null;
  const parts: string[] = [];
  if (meta.login) {
    parts.push(meta.isSelf ? `${meta.login}（当前登录账号）` : meta.login);
  } else if (meta.status === "DELETED") {
    parts.push("已注销账号");
  } else if (meta.merchantName) {
    parts.push(`${meta.merchantName}主账号`);
  } else {
    parts.push("缺失账号档案");
  }
  if (statusLabel) {
    parts.push(statusLabel);
  }
  return `已识别目标成员：${parts.join(" · ")}`;
}

export function buildQuickPickAccounts({
  liveUser,
  bindings,
  merchants = [],
  excludeSelf = false,
  excludeDeleted = false,
  limit = 12,
}: {
  liveUser?: Pick<LiveUser, "id" | "login"> | null;
  bindings: readonly RoleBindingMemberItem[];
  merchants?: readonly Pick<
    Merchant,
    "ownerId" | "name" | "ownerLogin" | "ownerStatus"
  >[];
  excludeSelf?: boolean;
  excludeDeleted?: boolean;
  limit?: number;
}): Array<[string, string]> {
  const map = new Map<string, string>();
  const selfId = liveUser?.id ?? "";

  if (selfId && !excludeSelf) {
    const selfLogin = normalizeOwnerLogin(liveUser?.login, "ACTIVE");
    map.set(selfId, selfLogin ? `当前账号（${selfLogin}）` : `当前账号（${shortId(selfId, 6)}）`);
  }

  // Prioritize actual bound members in the current governance scope before unrelated merchant owners
  for (const b of bindings) {
    if (!b.ownerId || map.has(b.ownerId)) continue;
    if (excludeSelf && b.ownerId === selfId) continue;
    if (excludeDeleted && b.ownerStatus === "DELETED") continue;
    const suffix = shortId(b.ownerId, 6);
    if (b.ownerLogin) {
      map.set(
        b.ownerId,
        b.ownerStatus === "DISABLED"
          ? `${b.ownerLogin}（已停用 · ${suffix}）`
          : `${b.ownerLogin}（${suffix}）`,
      );
    } else if (b.ownerStatus === "DELETED") {
      map.set(b.ownerId, `已注销账号（${suffix}）`);
    } else {
      map.set(
        b.ownerId,
        b.ownerStatus === "DISABLED"
          ? `缺失账号档案（已停用 · ${suffix}）`
          : `缺失账号档案（${suffix}）`,
      );
    }
  }

  for (const m of merchants) {
    if (!m.ownerId || map.has(m.ownerId)) continue;
    if (excludeSelf && m.ownerId === selfId) continue;
    const ownerStatus = normalizeOwnerStatus(m.ownerStatus);
    if (excludeDeleted && ownerStatus === "DELETED") continue;
    const ownerLogin = normalizeOwnerLogin(m.ownerLogin, ownerStatus);
    const suffix = shortId(m.ownerId, 6);
    if (ownerStatus === "DISABLED") {
      map.set(
        m.ownerId,
        ownerLogin
          ? `${ownerLogin}（已停用 · ${suffix}）`
          : `${m.name}主账号（已停用 · ${suffix}）`,
      );
    } else if (ownerStatus === "DELETED") {
      map.set(m.ownerId, `已注销账号（${suffix}）`);
    } else if (ownerLogin) {
      map.set(m.ownerId, `${ownerLogin}（${m.name} · ${suffix}）`);
    } else {
      map.set(m.ownerId, `${m.name}主账号（${suffix}）`);
    }
  }

  return Array.from(map.entries()).slice(0, limit);
}

export function matchesRoleBindingKeyword(
  binding: RoleBindingMemberItem,
  keyword: string,
  roleLabel: string,
  scopeLabel: string,
  liveUser?: Pick<LiveUser, "id" | "login"> | null,
): boolean {
  const q = keyword.trim().toLowerCase();
  if (!q) return true;
  const display = resolveBindingMemberDisplay(binding, liveUser);
  const haystack = [
    display.primaryLabel,
    binding.ownerLogin ?? "",
    binding.ownerId,
    shortId(binding.ownerId, 8),
    roleLabel,
    scopeLabel,
    binding.scopeId,
    binding.enabled ? "启用中" : "已停用",
    display.statusTag?.label ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}
