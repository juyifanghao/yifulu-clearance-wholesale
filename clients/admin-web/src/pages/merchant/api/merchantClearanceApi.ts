import type {
  ClearanceLotAssetLine,
  CommandPayloads,
  CommandResponsesAppointment,
  CommandResponsesClearanceLot,
  DeliveryMethod,
  Disclosure,
  EnrichedLISTINGSStaff,
  FulfillmentMode,
} from "../../../generated/contracts";
import { api } from "../../../services/api";
import type { ProductStatus } from "../../../types";
import { formatBuyerContact, shortCode } from "../../../utils/format";
import {
  isAbortError,
  mapListingStatus,
  merchantQueryPage,
  merchantRequest,
  withMerchantError,
  type PagedResult,
} from "../merchantApi";

export interface ClearanceLotRecord {
  lotId: string;
  listingId: string;
  stockId: string;
  merchantId: string;
  title: string;
  category: string;
  saleMode: "PIECE" | "TAKE_ALL";
  assets: ClearanceLotAssetLine[];
  unitOrLotPriceCents: number;
  negotiable: boolean;
  disclosure: Disclosure;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeCents: number;
  expiresAt: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostCents: number | null;
  lotVersion: number;
  listingState: ProductStatus;
  effectiveState?: ProductStatus | "EXPIRED";
  expired?: boolean;
  listingVersion: number;
  reviewReason: string;
  publishedAt?: string | null;
  hasInventory: boolean;
  onHand: number;
  reserved: number;
  sold: number;
  refundRestockQuota?: number;
  frozenLegacyRestockQuota?: number;
  inventoryVersion: number;
  imageUrl?: string;
}

export interface MerchantAppointmentItem {
  id: string;
  version: number;
  ownerId: string;
  buyerDisplay: string;
  merchantId: string;
  lotId: string;
  lotTitle: string;
  requestedAt: string;
  message: string;
  state: string;
  reply: string;
}

export async function loadMerchantClearanceLotsPage(
  merchantId: string,
  options?: {
    canReadInventory?: boolean;
    cursor?: string | null;
    signal?: AbortSignal;
  },
): Promise<PagedResult<ClearanceLotRecord>> {
  if (!api.isLive() || !merchantId) {
    return { items: [], nextCursor: null };
  }
  const canReadInventory = options?.canReadInventory !== false;
  const page = await merchantQueryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    enrich: true,
    signal: options?.signal,
  });
  const items: ClearanceLotRecord[] = [];
  for (const listing of page.items) {
    if (String(listing?.scene ?? "").toUpperCase() !== "CLEARANCE") continue;
    const lot = listing?._detail as
      | CommandResponsesClearanceLot
      | null
      | undefined;
    if (!lot) continue;
    const targetId = String(listing.targetId ?? listing.id ?? "");
    const stockId = String(listing.stockId ?? targetId);
    const inventory = canReadInventory ? (listing?._inventory ?? null) : null;
    const hasInventory = canReadInventory && inventory != null;
    const saleMode: "PIECE" | "TAKE_ALL" =
      lot.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE";
    const assets: ClearanceLotAssetLine[] = Array.isArray(lot.assets)
      ? lot.assets.map((asset) => ({
          assetRef: String(asset.assetRef ?? ""),
          name: String(asset.name ?? ""),
          quantity: Number(asset.quantity ?? 1),
          unit: String(asset.unit ?? "件"),
        }))
      : [];
    const fulfillmentMode: FulfillmentMode =
      lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? "SUPPLIER_DROPSHIP"
        : "COMPANY_WAREHOUSE";
    const merchantActive = listing?._merchantActive !== false;
    items.push({
      lotId: String(lot.id ?? targetId),
      listingId: String(listing.id ?? targetId),
      stockId,
      merchantId: String(lot.merchantId ?? merchantId),
      title: String(lot.title ?? ""),
      category: String(lot.category ?? ""),
      saleMode,
      assets,
      unitOrLotPriceCents: Number(lot.unitOrLotPriceCents ?? 0),
      negotiable: Boolean(lot.negotiable),
      disclosure: {
        condition: String(lot.disclosure?.condition ?? "OTHER"),
        defects: String(lot.disclosure?.defects ?? ""),
        manufactureYear:
          lot.disclosure?.manufactureYear == null
            ? null
            : Number(lot.disclosure.manufactureYear),
        publicLocation: String(lot.disclosure?.publicLocation ?? ""),
        images: Array.isArray(lot.disclosure?.images)
          ? lot.disclosure.images.map(String)
          : [],
        handoverTerms: String(lot.disclosure?.handoverTerms ?? ""),
        afterSalesTerms: String(lot.disclosure?.afterSalesTerms ?? ""),
        policyVersion: String(lot.disclosure?.policyVersion ?? "vNext-D"),
        ownershipDeclaration:
          lot.disclosure?.ownershipDeclaration == null
            ? null
            : String(lot.disclosure.ownershipDeclaration),
      },
      deliveryMethods: Array.isArray(lot.deliveryMethods)
        ? lot.deliveryMethods.filter(
            (m: unknown): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
          )
        : [],
      deliveryFeeCents: Number(lot.deliveryFeeCents ?? 0),
      expiresAt: String(lot.expiresAt ?? ""),
      fulfillmentMode,
      supplierId: String(lot.supplierId ?? ""),
      supplierSkuCode: String(lot.supplierSkuCode ?? ""),
      supplierCostCents:
        lot.supplierCostCents == null ? null : Number(lot.supplierCostCents),
      lotVersion: Number(lot.version ?? 0),
      listingState: mapListingStatus(listing.state),
      effectiveState:
        listing._effectiveState === "EXPIRED"
          ? "EXPIRED"
          : mapListingStatus(listing._effectiveState ?? listing.state),
      expired: listing._expired === true,
      listingVersion: Number(listing.version ?? 0),
      reviewReason: String(listing.reviewReason ?? ""),
      publishedAt: listing.publishedAt ? String(listing.publishedAt) : null,
      hasInventory,
      onHand: hasInventory ? Number(inventory.onHand ?? 0) : 0,
      reserved: hasInventory ? Number(inventory.reserved ?? 0) : 0,
      sold: hasInventory ? Number(inventory.sold ?? 0) : 0,
      frozenLegacyRestockQuota: hasInventory
        ? Number(inventory.frozenLegacyRestockQuota ?? 0)
        : undefined,
      refundRestockQuota: hasInventory
        ? Number(inventory.refundRestockQuota ?? 0)
        : undefined,
      inventoryVersion: hasInventory ? Number(inventory.version ?? 0) : 0,
      imageUrl: (() => {
        const imgs = Array.isArray(lot.disclosure?.images)
          ? lot.disclosure.images.map(String)
          : [];
        const first = imgs[0] ?? "";
        if (!first) return undefined;
        const lid = String(listing.id ?? "");
        const notExp =
          !lot.expiresAt ||
          new Date(String(lot.expiresAt)).getTime() > Date.now();
        if (
          api.isLive() &&
          lid &&
          String(listing.state) === "PUBLISHED" &&
          merchantActive &&
          notExp
        ) {
          return api.publicMediaUrl(lid, first);
        }
        return api.getCachedEvidenceUrl(first);
      })(),
    });
  }
  return { items, nextCursor: page.nextCursor };
}

export async function createClearanceLot(
  payload: CommandPayloads["clearance.create"],
) {
  return withMerchantError(() =>
    api.runCommand<"clearance.create", CommandResponsesClearanceLot>(
      "clearance.create",
      payload,
    ),
  );
}

export async function reviseClearanceLot(
  payload: CommandPayloads["clearance.revise"],
) {
  return withMerchantError(() =>
    api.runCommand<"clearance.revise", CommandResponsesClearanceLot>(
      "clearance.revise",
      payload,
    ),
  );
}

const mapAppointmentRecord = (
  raw: CommandResponsesAppointment,
  fallbackMerchantId: string,
  lotTitleMap?: Map<string, string>,
): MerchantAppointmentItem => {
  const ownerId = String(raw?.ownerId ?? "");
  const lotId = String(raw?.lotId ?? "");
  const msg = String(raw?.message ?? "");
  const phoneMatch = msg.match(/1\d{10}/);
  const extractedPhone = phoneMatch ? phoneMatch[0] : "";
  const fallbackBuyer = ownerId
    ? `采购商 #${shortCode(ownerId, 6)}`
    : "采购客户";
  const buyerDisplay = extractedPhone
    ? formatBuyerContact("", extractedPhone, fallbackBuyer)
    : fallbackBuyer;
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    ownerId,
    buyerDisplay,
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    lotId,
    lotTitle:
      lotTitleMap?.get(lotId) ||
      (lotId ? `清仓批次 #${shortCode(lotId, 6)}` : "清仓物资批次"),
    requestedAt: String(raw?.requestedAt ?? ""),
    message: msg,
    state: String(raw?.state ?? "REQUESTED"),
    reply: String(raw?.reply ?? ""),
  };
};

export async function loadMerchantAppointments(
  merchantId: string,
  options?: {
    cursor?: string | null;
    lotTitleMap?: Map<string, string>;
    signal?: AbortSignal;
  },
): Promise<PagedResult<MerchantAppointmentItem>> {
  if (!api.isLive()) {
    return {
      items: [
        {
          id: "apt_demo_01",
          version: 0,
          ownerId: "buyer_demo_01",
          buyerDisplay: "采购商 #DEMO01 · 138****8810",
          merchantId,
          lotId: "lot_demo_01",
          lotTitle: "门店撤场立式双门商用冷柜整批清仓",
          requestedAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
          message: "林主管 13800138810，希望现场通电测试压缩机并核对台数",
          state: "REQUESTED",
          reply: "",
        },
        {
          id: "apt_demo_02",
          version: 1,
          ownerId: "buyer_demo_02",
          buyerDisplay: "采购商 #DEMO02 · 139****6620",
          merchantId,
          lotId: "lot_demo_02",
          lotTitle: "重型仓储货架 2米加厚层板尾货批次",
          requestedAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
          message: "自带货车现场看货，合适当场拍下自提",
          state: "ACCEPTED",
          reply: "已安排仓管接待，请携带身份证件准时到场",
        },
      ],
      nextCursor: null,
    };
  }
  if (!merchantId) return { items: [], nextCursor: null };
  const page = await merchantQueryPage<CommandResponsesAppointment>({
    view: "appointments",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    signal: options?.signal,
  });

  const resolvedTitles = new Map<string, string>(options?.lotTitleMap ?? []);
  const missingLotIds = Array.from(
    new Set(
      page.items
        .map((r) => String(r?.lotId ?? ""))
        .filter((id) => id && !resolvedTitles.has(id)),
    ),
  );
  if (missingLotIds.length > 0) {
    await Promise.all(
      missingLotIds.map(async (lotId) => {
        const lot = await merchantRequest<CommandResponsesClearanceLot>(
          `/api/resources/lots/${encodeURIComponent(lotId)}`,
          { signal: options?.signal },
        ).catch((err) => {
          if (isAbortError(err)) throw err;
          return null;
        });
        if (lot?.title) {
          resolvedTitles.set(lotId, String(lot.title));
        }
      }),
    );
  }

  return {
    items: page.items.map((raw) =>
      mapAppointmentRecord(raw, merchantId, resolvedTitles),
    ),
    nextCursor: page.nextCursor,
  };
}

export async function replyMerchantAppointment(
  payload: CommandPayloads["appointment.reply"],
  lotTitleMap?: Map<string, string>,
): Promise<MerchantAppointmentItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"appointment.reply", CommandResponsesAppointment>(
      "appointment.reply",
      payload,
    ),
  );
  return mapAppointmentRecord(raw, String(raw?.merchantId ?? ""), lotTitleMap);
}
