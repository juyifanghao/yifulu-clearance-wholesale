export type QueryFilters = Readonly<Record<string, unknown>>;

export function normalizeQueryUserId(userId?: string | null): string {
  const trimmed = userId?.trim();
  return trimmed ? trimmed : "guest";
}

export function normalizeTenantScopeId(scopeId?: string | null): string {
  const trimmed = scopeId?.trim();
  return trimmed ? trimmed : "unscoped";
}

export function normalizeQueryFilters<T extends QueryFilters>(
  filters?: T,
): Readonly<Record<string, unknown>> {
  if (!filters) {
    return {};
  }
  const normalizedEntries = Object.entries(filters)
    .filter(([, value]) => value !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return Object.fromEntries(normalizedEntries);
}

/**
 * 多租户隔离 Query Key 工厂：
 * - buyer:    ["buyer", userId, resource, filters]
 * - merchant: ["merchant", userId, merchantId, resource, filters]
 * - supplier: ["supplier", userId, supplierId, resource, filters]
 * - platform: ["platform", userId, resource, filters]
 *
 * 切账号、切店铺、切代发商时顶层租户维度自然改变，TanStack Query 自动隔离缓存并通过 AbortSignal 取消旧请求。
 */
export const queryKeys = {
  buyer: {
    all: () => ["buyer"] as const,
    scope: (userId?: string | null) =>
      ["buyer", normalizeQueryUserId(userId)] as const,
    resourcePrefix: (userId: string | null | undefined, resource: string) =>
      ["buyer", normalizeQueryUserId(userId), resource] as const,
    resource: <TFilters extends QueryFilters = QueryFilters>(
      userId: string | null | undefined,
      resource: string,
      filters?: TFilters,
    ) =>
      [
        "buyer",
        normalizeQueryUserId(userId),
        resource,
        normalizeQueryFilters(filters),
      ] as const,
  },
  merchant: {
    all: () => ["merchant"] as const,
    scope: (
      userId: string | null | undefined,
      merchantId: string | null | undefined,
    ) =>
      [
        "merchant",
        normalizeQueryUserId(userId),
        normalizeTenantScopeId(merchantId),
      ] as const,
    resourcePrefix: (
      userId: string | null | undefined,
      merchantId: string | null | undefined,
      resource: string,
    ) =>
      [
        "merchant",
        normalizeQueryUserId(userId),
        normalizeTenantScopeId(merchantId),
        resource,
      ] as const,
    resource: <TFilters extends QueryFilters = QueryFilters>(
      userId: string | null | undefined,
      merchantId: string | null | undefined,
      resource: string,
      filters?: TFilters,
    ) =>
      [
        "merchant",
        normalizeQueryUserId(userId),
        normalizeTenantScopeId(merchantId),
        resource,
        normalizeQueryFilters(filters),
      ] as const,
  },
  supplier: {
    all: () => ["supplier"] as const,
    scope: (
      userId: string | null | undefined,
      supplierId: string | null | undefined,
    ) =>
      [
        "supplier",
        normalizeQueryUserId(userId),
        normalizeTenantScopeId(supplierId),
      ] as const,
    resourcePrefix: (
      userId: string | null | undefined,
      supplierId: string | null | undefined,
      resource: string,
    ) =>
      [
        "supplier",
        normalizeQueryUserId(userId),
        normalizeTenantScopeId(supplierId),
        resource,
      ] as const,
    resource: <TFilters extends QueryFilters = QueryFilters>(
      userId: string | null | undefined,
      supplierId: string | null | undefined,
      resource: string,
      filters?: TFilters,
    ) =>
      [
        "supplier",
        normalizeQueryUserId(userId),
        normalizeTenantScopeId(supplierId),
        resource,
        normalizeQueryFilters(filters),
      ] as const,
  },
  platform: {
    all: () => ["platform"] as const,
    scope: (userId?: string | null) =>
      ["platform", normalizeQueryUserId(userId)] as const,
    resourcePrefix: (userId: string | null | undefined, resource: string) =>
      ["platform", normalizeQueryUserId(userId), resource] as const,
    resource: <TFilters extends QueryFilters = QueryFilters>(
      userId: string | null | undefined,
      resource: string,
      filters?: TFilters,
    ) =>
      [
        "platform",
        normalizeQueryUserId(userId),
        resource,
        normalizeQueryFilters(filters),
      ] as const,
  },
} as const;

export function matchesQueryKeyPrefix(
  candidateKey: readonly unknown[],
  prefixKey: readonly unknown[],
): boolean {
  if (prefixKey.length > candidateKey.length) {
    return false;
  }
  for (let index = 0; index < prefixKey.length; index += 1) {
    if (!Object.is(candidateKey[index], prefixKey[index])) {
      return false;
    }
  }
  return true;
}
