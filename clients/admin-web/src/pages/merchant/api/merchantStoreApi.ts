import type {
  CommandPayloads,
  CommandResponsesPickupPoint,
  CommandResponsesStorefront,
  SellerType,
} from "../../../generated/contracts";
import { api } from "../../../services/api";
import type { ShopInfo } from "../../../types";
import {
  isAbortError,
  merchantQueryPage,
  merchantRequest,
  normalizeSellerType,
  withMerchantError,
} from "../merchantApi";

export interface MerchantStorefrontView {
  merchantId: string;
  sellerType: SellerType;
  shopName: string;
  logoRef: string;
  intro: string;
  servicePhone: string;
  pickupAddress: string;
  categories: string[];
}

export interface PickupPointItem {
  id: string;
  version: number;
  merchantId: string;
  name: string;
  address: string;
  contactPhone: string;
  businessHours: string;
  enabled: boolean;
  updatedAt: string;
}

export async function loadMerchantStorefront(
  merchantId: string,
  fallbackSellerType?: unknown,
  fallbackName = "未命名店铺",
  options?: {
    merchantState?: string;
    signal?: AbortSignal;
  },
): Promise<MerchantStorefrontView> {
  if (!api.isLive()) {
    return {
      merchantId,
      sellerType: normalizeSellerType(fallbackSellerType),
      shopName: fallbackName,
      logoRef: "",
      intro: "源头现货直发，支持整批采购与多门店自提。",
      servicePhone: "400-800-0001",
      pickupAddress: "深圳市龙岗区一号中心仓自提区",
      categories: ["GENERAL", "PACKAGING", "EQUIPMENT"],
    };
  }
  try {
    const publicShop = await merchantRequest<ShopInfo | null>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
      {
        signal: options?.signal,
      },
    );
    return {
      merchantId: String(publicShop?.merchantId || merchantId),
      sellerType: normalizeSellerType(
        publicShop?.sellerType ?? fallbackSellerType,
      ),
      shopName: String(publicShop?.shopName || fallbackName),
      logoRef: String(publicShop?.logoRef ?? ""),
      intro: String(publicShop?.intro ?? ""),
      servicePhone: String(publicShop?.servicePhone ?? ""),
      pickupAddress: String(publicShop?.pickupAddress ?? ""),
      categories: Array.isArray(publicShop?.categories)
        ? publicShop?.categories.map(String)
        : [],
    };
  } catch (error) {
    if (isAbortError(error)) throw error;
    const status = (error as { status?: number } | undefined)?.status;
    const code = (error as { code?: string } | undefined)?.code;
    if (status !== 404 && code !== "NOT_FOUND") {
      throw error;
    }
    if (
      options?.merchantState === "APPLIED" ||
      options?.merchantState === "REJECTED"
    ) {
      return {
        merchantId,
        sellerType: normalizeSellerType(fallbackSellerType),
        shopName: fallbackName,
        logoRef: "",
        intro: "",
        servicePhone: "",
        pickupAddress: "",
        categories: [],
      };
    }
    const sf = await merchantRequest<CommandResponsesStorefront>(
      `/api/resources/storefronts/${encodeURIComponent(merchantId)}`,
      { signal: options?.signal },
    );
    return {
      merchantId,
      sellerType: normalizeSellerType(fallbackSellerType),
      shopName: String(sf?.shopName || fallbackName),
      logoRef: String(sf?.logoRef ?? ""),
      intro: String(sf?.intro ?? ""),
      servicePhone: String(sf?.servicePhone ?? ""),
      pickupAddress: String(sf?.pickupAddress ?? ""),
      categories: [],
    };
  }
}

export async function saveMerchantStorefront(
  payload: CommandPayloads["merchant.storefront"],
) {
  return withMerchantError(() =>
    api.runCommand<"merchant.storefront", CommandResponsesStorefront>(
      "merchant.storefront",
      payload,
    ),
  );
}

export async function loadMerchantPickupPoints(
  merchantId: string,
  signal?: AbortSignal,
): Promise<PickupPointItem[]> {
  if (!api.isLive()) {
    return [
      {
        id: "pp-demo-1",
        version: 0,
        merchantId,
        name: "中心直营一店",
        address: "深圳市福田区华强北路 101 号",
        contactPhone: "0755-88880001",
        businessHours: "09:00-21:00",
        enabled: true,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "pp-demo-2",
        version: 0,
        merchantId,
        name: "龙岗平湖仓储二店",
        address: "深圳市龙岗区平湖华南城二号仓",
        contactPhone: "0755-88880002",
        businessHours: "08:30-18:00",
        enabled: true,
        updatedAt: new Date().toISOString(),
      },
    ];
  }
  const page = await merchantQueryPage<CommandResponsesPickupPoint>({
    view: "pickupPoints",
    scope: "merchant",
    merchantId,
    signal,
  });
  return page.items.map((raw) => ({
    id: String(raw.id ?? ""),
    version: Number(raw.version ?? 0),
    merchantId: String(raw.merchantId ?? merchantId),
    name: String(raw.name ?? ""),
    address: String(raw.address ?? ""),
    contactPhone: String(raw.contactPhone ?? ""),
    businessHours: String(raw.businessHours ?? ""),
    enabled: Boolean(raw.enabled),
    updatedAt: String(raw.updatedAt ?? ""),
  }));
}

export async function createMerchantPickupPoint(
  payload: CommandPayloads["merchant.pickupPointCreate"],
): Promise<PickupPointItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"merchant.pickupPointCreate", CommandResponsesPickupPoint>(
      "merchant.pickupPointCreate",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? payload.merchantId),
    name: String(raw?.name ?? payload.name),
    address: String(raw?.address ?? payload.address),
    contactPhone: String(raw?.contactPhone ?? payload.contactPhone),
    businessHours: String(raw?.businessHours ?? payload.businessHours ?? ""),
    enabled: Boolean(raw?.enabled ?? true),
    updatedAt: String(raw?.updatedAt ?? new Date().toISOString()),
  };
}

export async function updateMerchantPickupPoint(
  payload: CommandPayloads["merchant.pickupPointUpdate"],
): Promise<PickupPointItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"merchant.pickupPointUpdate", CommandResponsesPickupPoint>(
      "merchant.pickupPointUpdate",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? payload.pickupPointId),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? ""),
    name: String(raw?.name ?? payload.name),
    address: String(raw?.address ?? payload.address),
    contactPhone: String(raw?.contactPhone ?? payload.contactPhone),
    businessHours: String(raw?.businessHours ?? payload.businessHours ?? ""),
    enabled: Boolean(raw?.enabled ?? payload.enabled ?? true),
    updatedAt: String(raw?.updatedAt ?? new Date().toISOString()),
  };
}
