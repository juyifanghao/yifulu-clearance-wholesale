import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { formatShanghaiDateTime } from "../../domain/dateTime";
import {
  normalizeRoleBindingItem,
  type RoleBindingMemberItem,
} from "../../domain/permissionMembers";
import type {
  AuditEntryResponseDTO,
  CommandName,
  CommandPayloads,
  CommandResultMap,
  EnrichedROLE_BINDINGSStaff,
  RoleDefinitionResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import {
  httpClient,
  type ClientSurface,
  type PagedResponse,
} from "../../services/httpClient";
import type {
  AuditLogItem,
  PiiEncryptionStatusInfo,
  PiiReencryptResult,
  SystemJobsResult,
} from "../../types";
import { financeQueryKeys, isForbiddenQueryError } from "../financeQueries";
import { useCommandMutation } from "../useCommandMutation";
import {
  platformQueryKeys,
  type PlatformMutationCallbacks,
} from "./platformDashboardQueries";

export interface RemoteRoleRecord {
  id: string;
  code: string;
  name: string;
  scopeType: string;
  scopeId: string;
  permissions: string[];
  enabled: boolean;
}

export interface GovernanceRolesSnapshot {
  roles: RemoteRoleRecord[];
  bindings: RoleBindingMemberItem[];
}

export async function fetchGovernanceRolesSnapshot(options: {
  isPlatform: boolean;
  merchantId?: string;
  signal?: AbortSignal;
}): Promise<GovernanceRolesSnapshot> {
  const scope: ClientSurface = options.isPlatform ? "platform" : "merchant";
  const targetMerchant = options.isPlatform ? undefined : options.merchantId;

  const [rolesRes, bindingsRes] = await Promise.allSettled([
    httpClient.queryPage<RoleDefinitionResponseDTO>({
      view: "roles",
      scope,
      surface: scope,
      merchantId: targetMerchant,
      signal: options.signal,
    }),
    httpClient.queryPage<EnrichedROLE_BINDINGSStaff>({
      view: "roleBindings",
      scope,
      surface: scope,
      merchantId: targetMerchant,
      enrich: true,
      signal: options.signal,
    }),
  ]);

  const failure = [rolesRes, bindingsRes].find(
    (res): res is PromiseRejectedResult =>
      res.status === "rejected" && !isForbiddenQueryError(res.reason),
  );
  if (failure) {
    throw failure.reason;
  }

  const roles: RemoteRoleRecord[] =
    rolesRes.status === "fulfilled"
      ? rolesRes.value.items.map((item) => ({
          id: String(item.id ?? ""),
          code: String(item.code ?? item.id ?? ""),
          name: String(item.name ?? item.code ?? "自定义角色"),
          scopeType: String(
            item.scopeType ?? (options.isPlatform ? "PLATFORM" : "MERCHANT"),
          ),
          scopeId: String(item.scopeId ?? ""),
          permissions: Array.isArray(item.permissions) ? item.permissions : [],
          enabled: item.enabled !== false,
        }))
      : [];

  const bindings: RoleBindingMemberItem[] =
    bindingsRes.status === "fulfilled"
      ? bindingsRes.value.items.map(normalizeRoleBindingItem)
      : [];

  return { roles, bindings };
}

function formatAuditLogEntry(item: AuditEntryResponseDTO): AuditLogItem {
  return {
    id: item.id ?? "",
    version: item.version ?? 0,
    ownerId: item.ownerId ?? "",
    merchantId: item.merchantId ?? "",
    command: item.command ?? "",
    targetType: item.targetType ?? "",
    targetId: item.targetId ?? "",
    requestKey: item.requestKey ?? "",
    occurredAt: item.occurredAt
      ? formatShanghaiDateTime(item.occurredAt, true)
      : "—",
  };
}

export async function fetchPlatformAuditLogsPage(options: {
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<AuditLogItem>> {
  const page = await httpClient.queryPage<AuditEntryResponseDTO>({
    view: "audit",
    scope: "platform",
    surface: "platform",
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  return {
    items: page.items.map(formatAuditLogEntry),
    nextCursor: page.nextCursor ?? null,
  };
}

export function useGovernanceRolesQuery(
  userId: string | null | undefined,
  options: {
    isPlatform: boolean;
    merchantId?: string;
    enabled?: boolean;
  },
) {
  const { isPlatform, merchantId, enabled = true } = options;
  return useQuery<GovernanceRolesSnapshot>(
    {
      queryKey: platformQueryKeys.roles(userId, isPlatform, merchantId),
      enabled: enabled && (isPlatform || Boolean(merchantId)),
      queryFn: ({ signal }) =>
        fetchGovernanceRolesSnapshot({ isPlatform, merchantId, signal }),
    },
    useAppQueryClient(),
  );
}

export function usePlatformAuditLogsQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery<PagedResponse<AuditLogItem>>(
    {
      queryKey: platformQueryKeys.auditLogs(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformAuditLogsPage({
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformPiiStatusQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useQuery<PiiEncryptionStatusInfo>(
    {
      queryKey: platformQueryKeys.piiStatus(userId),
      enabled,
      queryFn: ({ signal }) =>
        httpClient.request(
          "/api/admin/pii-encryption-status",
          { signal },
          { surface: "platform" },
        ),
    },
    useAppQueryClient(),
  );
}

function useRbacTypedCommand<
  N extends CommandName,
  TData = CommandResultMap[N],
>(
  userId: string | null | undefined,
  command: N,
  scopeOptions: { isPlatform: boolean; merchantId?: string },
  options?: PlatformMutationCallbacks<TData, CommandPayloads[N]>,
) {
  return useCommandMutation<N, TData>({
    command,
    surface: scopeOptions.isPlatform ? "platform" : "merchant",
    invalidateKeys: [
      platformQueryKeys.rolesPrefix(
        userId,
        scopeOptions.isPlatform,
        scopeOptions.merchantId,
      ),
      ...(scopeOptions.isPlatform
        ? [platformQueryKeys.auditLogsPrefix(userId)]
        : []),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export const useRoleBindingMutation = (
  userId: string | null | undefined,
  scopeOptions: { isPlatform: boolean; merchantId?: string },
  options?: PlatformMutationCallbacks<
    CommandResultMap["role.binding"],
    CommandPayloads["role.binding"]
  >,
) => useRbacTypedCommand(userId, "role.binding", scopeOptions, options);

export const useGrantPlatformRolesMutation = (
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    CommandResultMap["platform.roles"],
    CommandPayloads["platform.roles"]
  >,
) =>
  useRbacTypedCommand(
    userId,
    "platform.roles",
    { isPlatform: true },
    options,
  );

export const usePlatformUserStatusMutation = (
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    CommandResultMap["platform.userStatus"],
    CommandPayloads["platform.userStatus"]
  >,
) =>
  useCommandMutation<"platform.userStatus", CommandResultMap["platform.userStatus"]>({
    command: "platform.userStatus",
    surface: "platform",
    invalidateKeys: [
      platformQueryKeys.rolesPrefix(userId, true),
      platformQueryKeys.merchantsPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });

export function useRunSystemJobsMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<SystemJobsResult, void>,
) {
  return useCommandMutation<void, SystemJobsResult>({
    mutationFn: () =>
      httpClient.request(
        "/api/admin/run-jobs",
        { method: "POST", body: "{}" },
        { surface: "platform" },
      ),
    invalidateKeys: [
      platformQueryKeys.auditLogsPrefix(userId),
      platformQueryKeys.ordersPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      financeQueryKeys.prefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useReencryptPiiMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<PiiReencryptResult, number | undefined>,
) {
  return useCommandMutation<number | undefined, PiiReencryptResult>({
    mutationFn: (batchLimit = 200) =>
      httpClient.request(
        "/api/admin/reencrypt-pii",
        { method: "POST", body: JSON.stringify({ batchLimit }) },
        { surface: "platform" },
      ),
    invalidateKeys: [
      platformQueryKeys.piiStatusPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}
