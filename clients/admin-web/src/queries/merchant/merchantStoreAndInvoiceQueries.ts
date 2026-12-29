import { queryOptions, useQuery } from "@tanstack/react-query";
import type {
  CommandPayloads,
  MerchantResponseDTO,
  MerchantTaxPolicyDTO,
  PickupPointResponseDTO,
  StorefrontResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { api } from "../../services/api";
import {
  httpClient,
  type PagedResponse,
  type UnifiedQueryPageParams,
} from "../../services/httpClient";
import type {
  LiveUser,
  PlatformInvoiceItem,
  ShopInfo,
  SupplierItem,
} from "../../types";
import { isForbiddenQueryError } from "../financeQueries";
import { useCommandMutation } from "../useCommandMutation";
import { merchantQueryKeys } from "./merchantQueryKeys";
import {
  isAbortSignalError,
  normalizeMerchantPickupPoint,
  normalizeMerchantSellerType,
} from "./merchantQueryNormalizers";
import type {
  MerchantPickupPointItem,
  MerchantQualificationView,
  MerchantStorefrontView,
  SubmitMerchantOnboardingInput,
} from "./merchantQueryTypes";

const MAX_MERCHANT_CURSOR_PAGES = 50;

async function queryAllMerchantPages<T>(
  params: Omit<UnifiedQueryPageParams, "cursor">,
  maxPages = MAX_MERCHANT_CURSOR_PAGES,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  const seenCursors = new Set<string>();
  const pageCap = Number.isFinite(maxPages)
    ? Math.max(1, Math.floor(maxPages))
    : 1;
  for (let pageIdx = 0; pageIdx < pageCap; pageIdx += 1) {
    const page: PagedResponse<T> = await httpClient.queryPage<T>({
      ...params,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...page.items);
    const next: string =
      typeof page.nextCursor === "string" ? page.nextCursor.trim() : "";
    if (!next || seenCursors.has(next)) {
      break;
    }
    seenCursors.add(next);
    cursor = next;
  }
  return items;
}

/* ==========================================================================
   Storefront, Pickup, Qualification, Invoice & Supplier Fetchers
   ========================================================================== */

export async function fetchMerchantStorefront(options: {
  merchantId: string;
  fallbackSellerType?: unknown;
  fallbackName?: string;
  merchantState?: string;
  signal?: AbortSignal;
}): Promise<MerchantStorefrontView> {
  const fallbackName = options.fallbackName || "未命名店铺";
  let publicShop: ShopInfo | null = null;
  let publicShopNotFound = false;
  try {
    publicShop = await httpClient.request<ShopInfo | null>(
      `/api/shops/${encodeURIComponent(options.merchantId)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
  } catch (error) {
    if (isAbortSignalError(error)) throw error;
    const status = (error as { status?: number } | undefined)?.status;
    const code = (error as { code?: string } | undefined)?.code;
    if (status !== 404 && code !== "NOT_FOUND") {
      throw error;
    }
    publicShopNotFound = true;
  }

  if (publicShopNotFound) {
    if (
      options.merchantState === "APPLIED" ||
      options.merchantState === "REJECTED"
    ) {
      return {
        merchantId: options.merchantId,
        sellerType: normalizeMerchantSellerType(options.fallbackSellerType),
        shopName: fallbackName,
        logoRef: "",
        intro: "",
        servicePhone: "",
        pickupAddress: "",
        categories: [],
      };
    }
    const sf = await httpClient.request<StorefrontResponseDTO>(
      `/api/resources/storefronts/${encodeURIComponent(options.merchantId)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
    return {
      merchantId: options.merchantId,
      sellerType: normalizeMerchantSellerType(options.fallbackSellerType),
      shopName: String(sf?.shopName || fallbackName),
      logoRef: String(sf?.logoRef ?? ""),
      intro: String(sf?.intro ?? ""),
      servicePhone: String(sf?.servicePhone ?? ""),
      pickupAddress: String(sf?.pickupAddress ?? ""),
      categories: [],
      freightConfig: sf?.freightConfig ?? null,
    };
  }

  let sfResource: StorefrontResponseDTO | null = null;
  try {
    sfResource = await httpClient.request<StorefrontResponseDTO | null>(
      `/api/resources/storefronts/${encodeURIComponent(options.merchantId)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
  } catch (sfError) {
    if (isAbortSignalError(sfError)) throw sfError;
    const sfStatus = (sfError as { status?: number } | undefined)?.status;
    const sfCode = (sfError as { code?: string } | undefined)?.code;
    if (
      isForbiddenQueryError(sfError) ||
      sfStatus === 404 ||
      sfCode === "NOT_FOUND"
    ) {
      sfResource = null;
    } else {
      throw sfError;
    }
  }

  return {
    merchantId: String(publicShop?.merchantId || options.merchantId),
    sellerType: normalizeMerchantSellerType(
      publicShop?.sellerType ?? options.fallbackSellerType,
    ),
    shopName: String(publicShop?.shopName || fallbackName),
    logoRef: String(publicShop?.logoRef ?? ""),
    intro: String(publicShop?.intro ?? ""),
    servicePhone: String(publicShop?.servicePhone ?? ""),
    pickupAddress: String(publicShop?.pickupAddress ?? ""),
    categories: Array.isArray(publicShop?.categories)
      ? publicShop.categories.map(String)
      : [],
    freightConfig: sfResource?.freightConfig ?? null,
  };
}

export async function fetchMerchantPickupPoints(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantPickupPointItem[]> {
  if (!merchantId) return [];
  const items = await queryAllMerchantPages<PickupPointResponseDTO>({
    view: "pickupPoints",
    scope: "merchant",
    surface: "merchant",
    merchantId,
    signal,
  });
  return items.map((raw) => normalizeMerchantPickupPoint(raw, merchantId));
}

export async function fetchMerchantQualification(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantQualificationView | null> {
  if (!merchantId) return null;
  try {
    const raw = await httpClient.request<
      Partial<MerchantResponseDTO> & { reason?: string }
    >(
      `/api/resources/merchants/${encodeURIComponent(merchantId)}`,
      { signal },
      { surface: "merchant" },
    );
    if (!raw) return null;
    const sellerType = normalizeMerchantSellerType(raw.sellerType);
    const defaultPolicy: MerchantTaxPolicyDTO = {
      supportedInvoiceTypes:
        sellerType === "SELF_OPERATED" ? ["NORMAL", "SPECIAL"] : [],
      priceTaxInclusive: true,
      freightInvoicable: true,
      issueLeadDays: 7,
    };
    const rawPolicy = raw.taxPolicy;
    const taxPolicy: MerchantTaxPolicyDTO = rawPolicy
      ? {
          supportedInvoiceTypes: Array.isArray(rawPolicy.supportedInvoiceTypes)
            ? rawPolicy.supportedInvoiceTypes.map(String)
            : defaultPolicy.supportedInvoiceTypes,
          priceTaxInclusive:
            typeof rawPolicy.priceTaxInclusive === "boolean"
              ? rawPolicy.priceTaxInclusive
              : true,
          freightInvoicable:
            typeof rawPolicy.freightInvoicable === "boolean"
              ? rawPolicy.freightInvoicable
              : true,
          issueLeadDays:
            typeof rawPolicy.issueLeadDays === "number" &&
            rawPolicy.issueLeadDays > 0
              ? rawPolicy.issueLeadDays
              : 7,
        }
      : defaultPolicy;
    return {
      id: String(raw.id ?? merchantId),
      legalName: String(raw.legalName ?? ""),
      sellerType,
      state: String(raw.state ?? "ACTIVE"),
      categories: Array.isArray(raw.categories)
        ? raw.categories.map(String)
        : [],
      qualificationRef: String(raw.qualificationRef ?? ""),
      payeeRef: String(raw.payeeRef ?? ""),
      reason: typeof raw.reason === "string" ? raw.reason.trim() : "",
      taxPolicy,
      readinessState:
        typeof raw.readinessState === "string" && raw.readinessState.trim()
          ? raw.readinessState.trim()
          : String(raw.state ?? "ACTIVE") === "ACTIVE"
            ? raw.payeeRef
              ? "READY_FOR_TRADE"
              : "APPROVED_PENDING_PAYEE"
            : String(raw.state ?? "ACTIVE"),
      readinessMissingItems: Array.isArray(raw.readinessMissingItems)
        ? raw.readinessMissingItems.map(String)
        : [],
    };
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    if (
      isForbiddenQueryError(cause) ||
      (cause as { status?: number } | undefined)?.status === 404
    ) {
      return null;
    }
    throw cause;
  }
}

export async function fetchMerchantInvoices(
  merchantId: string,
  signal?: AbortSignal,
): Promise<PlatformInvoiceItem[]> {
  if (!merchantId) return [];
  try {
    return await queryAllMerchantPages<PlatformInvoiceItem>({
      view: "invoices",
      scope: "merchant",
      merchantId,
      enrich: true,
      signal,
      surface: "merchant",
    });
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    if (isForbiddenQueryError(cause)) return [];
    throw cause;
  }
}

export async function fetchMerchantSuppliers(
  merchantId: string,
  signal?: AbortSignal,
): Promise<SupplierItem[]> {
  if (!merchantId) return [];
  try {
    return await queryAllMerchantPages<SupplierItem>({
      view: "suppliers",
      scope: "merchant",
      surface: "merchant",
      merchantId,
      signal,
    });
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    if (isForbiddenQueryError(cause)) return [];
    throw cause;
  }
}

/* ==========================================================================
   Storefront, Pickup, Qualification, Invoice & Supplier Query Options / Hooks
   ========================================================================== */

export function merchantStorefrontQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    merchantState?: string;
    fallbackSellerType?: unknown;
    fallbackName?: string;
  } = {},
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantStorefrontView>({
    queryKey: merchantQueryKeys.storefront(userId, mid, options.merchantState),
    enabled: (options.enabled ?? true) && Boolean(mid),
    queryFn: ({ signal }) =>
      fetchMerchantStorefront({
        merchantId: mid,
        merchantState: options.merchantState,
        fallbackSellerType: options.fallbackSellerType,
        fallbackName: options.fallbackName,
        signal,
      }),
  });
}

export function merchantPickupPointsQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantPickupPointItem[]>({
    queryKey: merchantQueryKeys.pickupPoints(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantPickupPoints(mid, signal),
  });
}

export function merchantQualificationQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantQualificationView | null>({
    queryKey: merchantQueryKeys.qualification(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantQualification(mid, signal),
  });
}

export function merchantSuppliersQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<SupplierItem[]>({
    queryKey: merchantQueryKeys.suppliers(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantSuppliers(mid, signal),
  });
}

export function useMerchantStorefrontQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    merchantState?: string;
    fallbackSellerType?: unknown;
    fallbackName?: string;
  } = {},
) {
  return useQuery(
    merchantStorefrontQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantPickupPointsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantPickupPointsQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantQualificationQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantQualificationQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantSuppliersQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantSuppliersQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantInvoicesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: merchantQueryKeys.invoices(userId, merchantId),
    queryFn: ({ signal }) => fetchMerchantInvoices(merchantId ?? "", signal),
    enabled: Boolean(enabled && merchantId),
  });
}

/* ==========================================================================
   Storefront, Tax Policy, Invoice, Pickup & Onboarding Mutations
   ========================================================================== */

export function useSaveMerchantTaxPolicyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "merchant.taxPolicy",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.qualificationPrefix(userId, merchantId),
      merchantQueryKeys.storefrontPrefix(userId, merchantId),
    ],
  });
}

export function useMerchantIssueInvoiceMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "invoice.issue",
    surface: "merchant",
    invalidateKeys: [merchantQueryKeys.invoicesPrefix(userId, merchantId)],
  });
}

export function useMerchantRejectInvoiceMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "invoice.reject",
    surface: "merchant",
    invalidateKeys: [merchantQueryKeys.invoicesPrefix(userId, merchantId)],
  });
}

export function useMerchantMarkRedFlushedMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "invoice.markRedFlushed",
    surface: "merchant",
    invalidateKeys: [merchantQueryKeys.invoicesPrefix(userId, merchantId)],
  });
}

export function useSaveMerchantStorefrontMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "merchant.storefront",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.storefrontPrefix(userId, merchantId),
    ],
  });
}

export function useSaveStorefrontFreightPolicyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "merchant.freightPolicy",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.storefrontPrefix(userId, merchantId),
    ],
  });
}

export function useCreateMerchantPickupPointMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["merchant.pickupPointCreate"],
    MerchantPickupPointItem
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command(
        "merchant.pickupPointCreate",
        payload,
        { surface: "merchant" },
      );
      return normalizeMerchantPickupPoint(raw, payload.merchantId);
    },
    invalidateKeys: [
      merchantQueryKeys.pickupPointsPrefix(userId, merchantId),
    ],
  });
}

export function useUpdateMerchantPickupPointMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["merchant.pickupPointUpdate"],
    MerchantPickupPointItem
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command(
        "merchant.pickupPointUpdate",
        payload,
        { surface: "merchant" },
      );
      return normalizeMerchantPickupPoint(raw, merchantId ?? "");
    },
    invalidateKeys: [
      merchantQueryKeys.pickupPointsPrefix(userId, merchantId),
    ],
  });
}

export function useSubmitMerchantOnboardingMutation(
  userId?: string | null,
) {
  return useCommandMutation<SubmitMerchantOnboardingInput, LiveUser>({
    mutationFn: async ({
      isResubmit,
      rejectedMerchantId,
      legalName,
      categories,
      existingQualificationRef,
      qualificationFile,
    }) => {
      let qualificationRef = existingQualificationRef;
      if (qualificationFile) {
        const proof = await api.uploadEvidence(
          qualificationFile,
          "QUALIFICATION",
        );
        qualificationRef = String(proof.id);
      }
      if (isResubmit && rejectedMerchantId) {
        await httpClient.command(
          "merchant.resubmit",
          {
            merchantId: rejectedMerchantId,
            qualificationRef,
            categories,
          },
          { surface: "buyer" },
        );
      } else {
        await httpClient.command(
          "merchant.apply",
          {
            legalName: legalName.trim(),
            qualificationRef,
            categories,
          },
          { surface: "buyer" },
        );
      }
      return api.me();
    },
    invalidateKeys: (_user, vars) =>
      vars.rejectedMerchantId
        ? [merchantQueryKeys.scope(userId, vars.rejectedMerchantId)]
        : [],
  });
}
