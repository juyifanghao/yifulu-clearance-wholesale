import type {
  BuyerCheckoutContextResponseDTO,
  BuyerCheckoutContextResponseDTOLineSummaryDTO,
} from "../../../generated/contracts";
import type {
  CheckoutSelection,
  PickupPointItem,
  SavedBuyerAddress,
  ShopDetail,
} from "../storefrontTypes";
import { storefrontApi } from "../storefrontApi";

export interface CheckoutBootstrapResult {
  context: BuyerCheckoutContextResponseDTO;
  lines: BuyerCheckoutContextResponseDTOLineSummaryDTO[];
  shop: ShopDetail;
  pickupPoints: PickupPointItem[];
  allowShip: boolean;
  allowPickup: boolean;
  deliveryConflict: boolean;
  requiresDisclosureAck: boolean;
  blockedReason: string;
  pickupUnavailableReason: string;
  method: "SHIP" | "PICKUP";
  pickupPointId: string;
  addressBook: SavedBuyerAddress[];
  selectedAddressId: string;
  receiver: string;
  phone: string;
  address: string;
}

export async function loadCheckoutBootstrap(
  selections: CheckoutSelection[],
  fromCart: boolean,
  signal?: AbortSignal,
): Promise<CheckoutBootstrapResult> {
  const ctx = await storefrontApi.loadBuyerCheckoutContext(
    {
      selections: selections.map((s) => ({
        listingId: s.listingId,
        quantity: s.quantity,
        ...(s.quotationId ? { quotationId: s.quotationId } : {}),
      })),
      fromCart,
    },
    signal,
  );

  const pickupPoints: PickupPointItem[] = (ctx.availablePickupPoints ?? []).map(
    (p) => ({
      id: p.id,
      merchantId: p.merchantId,
      name: p.name,
      address: p.address,
      contactPhone: p.contactPhone,
      businessHours: p.businessHours,
      supportsHeavyClearance: p.supportsHeavyClearance,
    }),
  );

  const shop: ShopDetail = {
    merchantId: ctx.merchantId,
    shopName: ctx.shopName,
    legalName: ctx.legalName,
    servicePhone: ctx.servicePhone || undefined,
    pickupAddress: ctx.pickupAddress || undefined,
    sellerType: ctx.sellerType,
    taxPolicy: ctx.taxPolicy,
    pickupPoints,
  };

  const addressBook: SavedBuyerAddress[] = (ctx.savedAddresses ?? []).map(
    (a) => ({
      id: a.id,
      receiver: a.receiver,
      phone: a.phone,
      address: a.address,
      isDefault: Boolean(a.isDefault),
      source: "saved" as const,
    }),
  );
  const primary =
    addressBook.find((item) => item.isDefault) ?? addressBook[0] ?? null;

  const allowPickup = Boolean(ctx.allowPickup) && !ctx.pickupUnavailableReason;
  const method: "SHIP" | "PICKUP" =
    ctx.defaultMethod === "PICKUP" && allowPickup
      ? "PICKUP"
      : ctx.defaultMethod === "SHIP"
        ? "SHIP"
        : !ctx.allowShip && allowPickup
          ? "PICKUP"
          : "SHIP";

  return {
    context: ctx,
    lines: ctx.lines ?? [],
    shop,
    pickupPoints,
    allowShip: Boolean(ctx.allowShip),
    allowPickup,
    deliveryConflict: Boolean(ctx.deliveryConflict),
    requiresDisclosureAck: Boolean(ctx.requiresDisclosureAck),
    blockedReason: ctx.blockedReason ?? "",
    pickupUnavailableReason: ctx.pickupUnavailableReason ?? "",
    method,
    pickupPointId: pickupPoints[0]?.id ?? "",
    addressBook,
    selectedAddressId: primary ? primary.id : "NEW",
    receiver: primary ? primary.receiver : "",
    phone: primary ? primary.phone : "",
    address: primary ? primary.address : "",
  };
}
