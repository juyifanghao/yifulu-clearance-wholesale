import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  CommandName,
  BankClaimRequestDTO,
  BankVerifyRequestDTO,
  FinanceOrderResponseDTO,
} from "../generated/contracts";
import { RUNTIME_HEALTH_QUERY_KEY, useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { classifyCommandOutcome } from "../services/apiBoundary";
import {
  httpClient,
  type PagedResponse,
  type UnifiedQueryPageParams,
} from "../services/httpClient";
import type {
  DashboardSummary,
  HealthStatus,
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  WechatShippingSyncItem,
} from "../types";
import { mergeById } from "../utils/mergeById";
import { queryKeys } from "./queryKeys";
import { useCommandMutation } from "./useCommandMutation";

export const FINANCE_QUERY_RESOURCE = "finance" as const;

export const financeQueryKeys = {
  prefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, FINANCE_QUERY_RESOURCE),
  dataset: (
    userId: string | null | undefined,
    view: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => queryKeys.platform.resource(userId, FINANCE_QUERY_RESOURCE, { view, ...extra }),
} as const;

export function isForbiddenQueryError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const c = cause as { code?: unknown; status?: unknown };
  return c.code === "FORBIDDEN" || c.status === 403;
}

function isOptionalStateQueryError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const c = cause as { code?: unknown; status?: unknown };
  return (
    c.code === "FORBIDDEN" ||
    c.code === "NOT_FOUND" ||
    c.status === 403 ||
    c.status === 404
  );
}

const MAX_FINANCE_PAGES = 50;

async function queryAllFinancePagesWithMeta<T>(
  params: Omit<UnifiedQueryPageParams, "cursor" | "scope" | "surface">,
  maxPages = MAX_FINANCE_PAGES,
): Promise<{ items: T[]; truncated: boolean }> {
  const allItems: T[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  let truncated = false;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const page: PagedResponse<T> = await httpClient.queryPage<T>({
      ...params,
      scope: "platform",
      surface: "platform",
      cursor,
    });
    if (page.items.length > 0) {
      allItems.push(...page.items);
    }
    const nextCursor: string | null = page.nextCursor;
    if (!nextCursor || seenCursors.has(nextCursor)) {
      break;
    }
    if (pageIndex === maxPages - 1) {
      truncated = true;
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return { items: allItems, truncated };
}

export async function queryAllFinancePages<T>(
  params: Omit<UnifiedQueryPageParams, "cursor" | "scope" | "surface">,
  maxPages = MAX_FINANCE_PAGES,
): Promise<T[]> {
  const result = await queryAllFinancePagesWithMeta<T>(params, maxPages);
  return result.items;
}

export async function fetchFinanceResource<T>(
  kind: "orders" | "payments" | "refunds" | "invoices",
  id: string,
  signal?: AbortSignal,
): Promise<T> {
  return httpClient.request<T>(
    `/api/resources/${kind}/${encodeURIComponent(id)}`,
    { signal },
    { surface: "platform" },
  );
}

export async function uploadInvoicePdfEvidence(file: File): Promise<{ id: string }> {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("PDF 文件大小超过 5MB 限制，请压缩后重新上传");
  }
  return httpClient.uploadEvidence(file, "INVOICE", { surface: "platform" });
}

function useFinanceInfiniteView<T>(
  userId: string | null | undefined,
  view: string,
  enabled: boolean,
  enrich = true,
) {
  return useInfiniteQuery<PagedResponse<T>>(
    {
      queryKey: financeQueryKeys.dataset(userId, view),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        httpClient.queryPage<T>({
          view,
          scope: "platform",
          surface: "platform",
          enrich,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function useFinanceHealthQuery() {
  return useQuery<HealthStatus>(
    {
      queryKey: RUNTIME_HEALTH_QUERY_KEY,
      queryFn: ({ signal }) => api.health(signal),
      staleTime: 60_000,
    },
    useAppQueryClient(),
  );
}

export function useFinanceOverviewQuery(userId: string | null | undefined, enabled: boolean) {
  return useQuery<DashboardSummary>(
    {
      queryKey: financeQueryKeys.dataset(userId, "overview"),
      enabled,
      queryFn: ({ signal }) =>
        httpClient.request<DashboardSummary>(
          "/api/dashboard?scope=platform&window=all",
          { signal },
          { surface: "platform" },
        ),
    },
    useAppQueryClient(),
  );
}

export const useFinancePaymentsQuery = (userId: string | null | undefined, enabled: boolean) =>
  useFinanceInfiniteView<PlatformPaymentItem>(userId, "payments", enabled);

export const useFinanceRefundsQuery = (userId: string | null | undefined, enabled: boolean) =>
  useFinanceInfiniteView<PlatformRefundItem>(userId, "refunds", enabled);

export const useFinanceReconciliationsQuery = (
  userId: string | null | undefined,
  enabled: boolean,
) => useFinanceInfiniteView<PlatformReconciliationItem>(userId, "reconciliation", enabled);

export const useFinanceInvoicesQuery = (userId: string | null | undefined, enabled: boolean) =>
  useFinanceInfiniteView<PlatformInvoiceItem>(userId, "invoices", enabled);

export const useFinanceWechatShippingQuery = (
  userId: string | null | undefined,
  enabled: boolean,
) => useFinanceInfiniteView<WechatShippingSyncItem>(userId, "wechatShipping", enabled, false);

export function useFinanceVouchersQuery(userId: string | null | undefined, enabled: boolean) {
  return useQuery<PlatformVoucherItem[]>(
    {
      queryKey: financeQueryKeys.dataset(userId, "vouchers"),
      enabled,
      queryFn: async ({ signal }) => {
        const allResult = await queryAllFinancePagesWithMeta<PlatformVoucherItem>({
          view: "vouchers",
          enrich: true,
          signal,
        });
        if (!allResult.truncated) {
          return allResult.items;
        }
        const [submittedItems, preVerifiedItems] = await Promise.all([
          queryAllFinancePages<PlatformVoucherItem>({
            view: "vouchers",
            state: "SUBMITTED",
            enrich: true,
            signal,
          }),
          queryAllFinancePages<PlatformVoucherItem>({
            view: "vouchers",
            state: "PRE_VERIFIED",
            enrich: true,
            signal,
          }).catch((cause) => {
            if (isOptionalStateQueryError(cause)) {
              return [] as PlatformVoucherItem[];
            }
            throw cause;
          }),
        ]);
        return mergeById(allResult.items, [...submittedItems, ...preVerifiedItems]);
      },
    },
    useAppQueryClient(),
  );
}

export function useMissingRefundPaymentsQuery(
  userId: string | null | undefined,
  missingPaymentIds: readonly string[],
  enabled: boolean,
) {
  const sortedIds = [...missingPaymentIds].sort();
  return useQuery<PlatformPaymentItem[]>(
    {
      queryKey: financeQueryKeys.dataset(userId, "missingRefundPayments", {
        ids: sortedIds.join(","),
      }),
      enabled: enabled && sortedIds.length > 0,
      queryFn: async ({ signal }) => {
        const rows = await Promise.all(
          sortedIds.map((id) =>
            fetchFinanceResource<PlatformPaymentItem>("payments", id, signal).catch(() => null),
          ),
        );
        return rows.filter((row): row is PlatformPaymentItem => row !== null);
      },
    },
    useAppQueryClient(),
  );
}

type OrderStateRow = Pick<FinanceOrderResponseDTO, "id" | "state">;

export function useFinanceRemoteOrderStatesQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  return useQuery<Record<string, string>>(
    {
      queryKey: financeQueryKeys.dataset(userId, "orderStates"),
      enabled,
      queryFn: async ({ signal }) => {
        const loadByState = (state: string) =>
          queryAllFinancePages<OrderStateRow>({
            view: "orders",
            state,
            signal,
          });
        const [closingItems, exceptionItems] = await Promise.all([
          loadByState("CLOSING"),
          loadByState("PAYMENT_EXCEPTION"),
        ]);
        const stateMap: Record<string, string> = {};
        for (const row of [...closingItems, ...exceptionItems]) {
          if (row?.id && row?.state) stateMap[String(row.id)] = String(row.state);
        }
        return stateMap;
      },
    },
    useAppQueryClient(),
  );
}

interface MutationCallbacks<TData = void> {
  onSuccess?: (result: TData) => void | Promise<void>;
  onError?: (error: unknown) => void;
}

function useFinanceTypedCommand<N extends CommandName, TData = unknown>(
  userId: string | null | undefined,
  command: N,
  options?: MutationCallbacks<TData>,
) {
  return useCommandMutation<N, TData>({
    command,
    surface: "platform",
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (res) => options?.onSuccess?.(res),
    onError: (err) => options?.onError?.(err),
  });
}

export const useTestPaymentConfirmMutation = (
  userId: string | null | undefined,
  options?: MutationCallbacks<unknown>,
) => useFinanceTypedCommand(userId, "payment.testConfirm", options);

export const useCloseUnpaidPaymentMutation = (
  userId: string | null | undefined,
  options?: MutationCallbacks<unknown>,
) => useFinanceTypedCommand(userId, "payment.closeUnpaid", options);

export function useCloseWechatOrderMutation(
  userId: string | null | undefined,
  options?: MutationCallbacks<{ id?: string; state?: string }>,
) {
  return useCommandMutation<{ paymentId: string }, { id?: string; state?: string }>({
    mutationFn: ({ paymentId }) =>
      httpClient.request<{ id?: string; state?: string }>(
        "/api/wechat/close",
        { method: "POST", body: JSON.stringify({ paymentId }) },
        { surface: "platform" },
      ),
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (res) => options?.onSuccess?.(res),
    onError: (err) => options?.onError?.(err),
  });
}

export const useReverseLatePaymentMutation = (
  userId: string | null | undefined,
  options?: MutationCallbacks<PlatformRefundItem>,
) => useFinanceTypedCommand<"payment.reverseLate", PlatformRefundItem>(userId, "payment.reverseLate", options);

export const useCancelRefundMutation = (
  userId: string | null | undefined,
  options?: MutationCallbacks<unknown>,
) => useFinanceTypedCommand(userId, "refund.cancel", options);

export const useReconcileStatementMutation = (
  userId: string | null | undefined,
  options?: MutationCallbacks<PlatformReconciliationItem>,
) =>
  useFinanceTypedCommand<"finance.reconcile", PlatformReconciliationItem>(
    userId,
    "finance.reconcile",
    options,
  );

export const useRetryWechatShippingMutation = (
  userId: string | null | undefined,
  options?: MutationCallbacks<unknown>,
) => useFinanceTypedCommand(userId, "wechatShipping.retry", options);

async function checkOrderBecameException(orderId: string): Promise<boolean> {
  const latest = await fetchFinanceResource<{ state?: string }>("orders", orderId).catch(
    () => null,
  );
  return latest?.state === "PAYMENT_EXCEPTION";
}

export interface VerifyBankVoucherVariables {
  orderId: string;
  payload: BankVerifyRequestDTO;
}

export interface VerifyBankVoucherResult {
  approve: boolean;
  preVerifiedOnly: boolean;
  orderBecamePaymentException: boolean;
}

export function useVerifyBankVoucherMutation(
  userId: string | null | undefined,
  options?: MutationCallbacks<VerifyBankVoucherResult>,
) {
  return useCommandMutation<VerifyBankVoucherVariables, VerifyBankVoucherResult>({
    mutationFn: async ({ orderId, payload }) => {
      const res = await httpClient.command("payment.verifyBank", payload, {
        surface: "platform",
      });
      const preVerifiedOnly = payload.approve && res?.state === "PRE_VERIFIED";
      return {
        approve: payload.approve,
        preVerifiedOnly,
        orderBecamePaymentException:
          payload.approve && !preVerifiedOnly
            ? await checkOrderBecameException(orderId)
            : false,
      };
    },
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (res) => options?.onSuccess?.(res),
    onError: (err) => options?.onError?.(err),
  });
}

export function useClaimBankPaymentMutation(
  userId: string | null | undefined,
  options?: MutationCallbacks<{
    preVerifiedOnly: boolean;
    orderBecamePaymentException: boolean;
  }>,
) {
  return useCommandMutation<
    BankClaimRequestDTO,
    { preVerifiedOnly: boolean; orderBecamePaymentException: boolean }
  >({
    mutationFn: async (payload) => {
      const res = await httpClient.command("payment.claimBank", payload, {
        surface: "platform",
      });
      const preVerifiedOnly =
        res?.state === "PENDING" && Boolean(res?.claimMakerBy);
      return {
        preVerifiedOnly,
        orderBecamePaymentException: preVerifiedOnly
          ? false
          : await checkOrderBecameException(payload.orderId),
      };
    },
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (res) => options?.onSuccess?.(res),
    onError: (err) => options?.onError?.(err),
  });
}

export type ExecuteRefundVariables =
  | { kind: "wechat"; refundId: string }
  | {
      kind: "offline";
      refundId: string;
      amountCents: number;
      externalReference: string;
      refundedAt: string | null;
    };

export interface ExecuteRefundResult {
  isWechat: boolean;
  wechatExecuting: boolean;
}

export function useExecuteRefundMutation(
  userId: string | null | undefined,
  options?: MutationCallbacks<ExecuteRefundResult>,
) {
  return useCommandMutation<ExecuteRefundVariables, ExecuteRefundResult>({
    mutationFn: async (vars) => {
      if (vars.kind === "wechat") {
        const res = await httpClient.request<{ state?: string }>(
          "/api/wechat/refund",
          { method: "POST", body: JSON.stringify({ refundId: vars.refundId }) },
          { surface: "platform" },
        );
        return { isWechat: true, wechatExecuting: res?.state === "EXECUTING" };
      }
      await httpClient.command(
        "refund.confirm",
        {
          refundId: vars.refundId,
          amountCents: vars.amountCents,
          externalReference: vars.externalReference,
          refundedAt: vars.refundedAt,
        },
        { surface: "platform" },
      );
      return { isWechat: false, wechatExecuting: false };
    },
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (res) => options?.onSuccess?.(res),
    onError: (err) => options?.onError?.(err),
  });
}

export interface ResolveAbnormalRefundVariables {
  refundId: string;
  offlineReference: string;
  amountCents: number;
  refundedAt: string;
}

export function useResolveAbnormalRefundMutation(
  userId: string | null | undefined,
  options?: MutationCallbacks<PlatformRefundItem>,
) {
  return useCommandMutation<ResolveAbnormalRefundVariables, PlatformRefundItem>({
    mutationFn: async (payload) => {
      const serialized = JSON.stringify(payload);
      const fingerprint = `platform:wechat.refundAbnormalResolve:${serialized}`;
      const { key, managed } = httpClient.idempotencyPool.resolve(fingerprint);
      try {
        const res = await httpClient.request<PlatformRefundItem>(
          "/api/wechat/refund-abnormal-resolve",
          { method: "POST", headers: { "Idempotency-Key": key }, body: serialized },
          { surface: "platform", strictCommandEnvelope: true },
        );
        if (managed) httpClient.idempotencyPool.drop(fingerprint, key);
        return res;
      } catch (cause) {
        if (managed && classifyCommandOutcome(cause) === "REJECTED") {
          httpClient.idempotencyPool.drop(fingerprint, key);
        }
        throw cause;
      }
    },
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (res) => options?.onSuccess?.(res),
    onError: (err) => options?.onError?.(err),
  });
}

export type SubmitInvoiceActionVariables =
  | { mode: "issue"; invoiceId: string; invoiceNo: string; pdfFile: File }
  | { mode: "reject"; invoiceId: string; reason: string }
  | {
      mode: "redFlush";
      invoiceId: string;
      redFlushInvoiceNo: string;
      actualRedAmountCents: number;
      pdfFile: File | null;
    };

export function useSubmitInvoiceActionMutation(
  userId: string | null | undefined,
  options?: MutationCallbacks<SubmitInvoiceActionVariables["mode"]>,
) {
  return useCommandMutation<SubmitInvoiceActionVariables, SubmitInvoiceActionVariables["mode"]>({
    mutationFn: async (vars) => {
      if (vars.mode === "issue") {
        const uploaded = await uploadInvoicePdfEvidence(vars.pdfFile);
        await httpClient.command(
          "invoice.issue",
          { invoiceId: vars.invoiceId, invoiceNo: vars.invoiceNo, evidenceId: uploaded.id },
          { surface: "platform" },
        );
        return "issue";
      }
      if (vars.mode === "reject") {
        await httpClient.command(
          "invoice.reject",
          { invoiceId: vars.invoiceId, reason: vars.reason },
          { surface: "platform" },
        );
        return "reject";
      }
      const redEvidenceId = vars.pdfFile ? (await uploadInvoicePdfEvidence(vars.pdfFile)).id : null;
      await httpClient.command(
        "invoice.markRedFlushed",
        {
          invoiceId: vars.invoiceId,
          redFlushInvoiceNo: vars.redFlushInvoiceNo,
          redFlushEvidenceId: redEvidenceId,
          actualRedAmountCents: vars.actualRedAmountCents,
        },
        { surface: "platform" },
      );
      return "redFlush";
    },
    invalidateKeys: [financeQueryKeys.prefix(userId)],
    onSuccess: (mode) => options?.onSuccess?.(mode),
    onError: (err) => options?.onError?.(err),
  });
}
