import type {
  CommandPayloads,
  CommandResponsesCategory,
  CommandResponsesInventoryItem,
  CommandResponsesListing,
} from "../../../generated/contracts";
import { api } from "../../../services/api";
import type { CategoryOption } from "../../../types";
import { merchantRequest, withMerchantError } from "../merchantApi";

export interface InventorySnapshot {
  id: string;
  version: number;
  merchantId: string;
  onHand: number;
  reserved: number;
  sold: number;
  refundRestockQuota: number;
  replenishable: boolean;
}

export async function loadSceneCategories(
  scene: "WHOLESALE" | "CLEARANCE",
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  const items = await merchantRequest<
    Array<CommandResponsesCategory & Pick<CategoryOption, "scenes">>
  >(`/api/categories?scene=${encodeURIComponent(scene)}`, { signal });
  return items.filter((item) => item.enabled !== false);
}

export async function loadInventoryItem(
  stockId: string,
): Promise<InventorySnapshot> {
  const raw = await api.resource<CommandResponsesInventoryItem>(
    "inventory",
    stockId,
  );
  return {
    id: String(raw.id ?? stockId),
    version: Number(raw.version ?? 0),
    merchantId: String(raw.merchantId ?? ""),
    onHand: Number(raw.onHand ?? 0),
    reserved: Number(raw.reserved ?? 0),
    sold: Number(raw.sold ?? 0),
    refundRestockQuota: Number(raw.refundRestockQuota ?? 0),
    replenishable: Boolean(raw.replenishable),
  };
}

export async function adjustMerchantStock(
  payload: CommandPayloads["inventory.adjust"],
): Promise<InventorySnapshot> {
  const raw = await withMerchantError(() =>
    api.runCommand<"inventory.adjust", CommandResponsesInventoryItem>(
      "inventory.adjust",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? payload.stockId),
    version: Number(raw?.version ?? payload.expectedVersion + 1),
    merchantId: String(raw?.merchantId ?? ""),
    onHand: Number(raw?.onHand ?? 0),
    reserved: Number(raw?.reserved ?? 0),
    sold: Number(raw?.sold ?? 0),
    refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
    replenishable: Boolean(raw?.replenishable ?? true),
  };
}

export async function resubmitMerchantListing(listingId: string) {
  return withMerchantError(() =>
    api.runCommand<"listing.resubmit", CommandResponsesListing>(
      "listing.resubmit",
      { listingId },
    ),
  );
}

export async function suspendMerchantListing(
  listingId: string,
  reason: string,
) {
  return withMerchantError(() =>
    api.runCommand<"listing.suspend", CommandResponsesListing>(
      "listing.suspend",
      { listingId, reason },
    ),
  );
}
