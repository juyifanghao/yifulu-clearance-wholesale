import { isRecord } from "../../../services/apiBoundary";
import type { CheckoutSelection } from "../storefrontTypes";

const CHECKOUT_DRAFT_STORAGE_KEY = "yifulu.checkout.deliveryDraft.v1";

export interface CheckoutDeliveryDraft {
  userId: string;
  selectionsKey: string;
  method: "SHIP" | "PICKUP";
  pickupPointId: string;
  selectedAddressId: string;
  receiver: string;
  phone: string;
  address: string;
  savedAt: number;
}

export function buildSelectionsDraftKey(
  selections: ReadonlyArray<CheckoutSelection>,
): string {
  return selections
    .map((s) => `${s.listingId}:${s.quantity}:${s.quotationId || ""}`)
    .join(",");
}

export function saveCheckoutDeliveryDraft(draft: CheckoutDeliveryDraft): void {
  if (!draft.userId || !draft.selectionsKey) return;
  try {
    sessionStorage.setItem(CHECKOUT_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function readCheckoutDeliveryDraft(
  userId: string | undefined,
  selections: ReadonlyArray<CheckoutSelection>,
): CheckoutDeliveryDraft | null {
  if (!userId || selections.length === 0) return null;
  try {
    const raw = sessionStorage.getItem(CHECKOUT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const expectedKey = buildSelectionsDraftKey(selections);
    if (parsed.userId !== userId || parsed.selectionsKey !== expectedKey) {
      return null;
    }
    const method = parsed.method === "PICKUP" ? "PICKUP" : "SHIP";
    return {
      userId: parsed.userId,
      selectionsKey: parsed.selectionsKey,
      method,
      pickupPointId: typeof parsed.pickupPointId === "string" ? parsed.pickupPointId : "",
      selectedAddressId:
        typeof parsed.selectedAddressId === "string" ? parsed.selectedAddressId : "NEW",
      receiver: typeof parsed.receiver === "string" ? parsed.receiver : "",
      phone: typeof parsed.phone === "string" ? parsed.phone : "",
      address: typeof parsed.address === "string" ? parsed.address : "",
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearCheckoutDeliveryDraft(): void {
  try {
    sessionStorage.removeItem(CHECKOUT_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures
  }
}
