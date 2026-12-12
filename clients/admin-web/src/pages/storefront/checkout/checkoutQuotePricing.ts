import type {
  CartView,
  CatalogDetail,
  CheckoutCartChangeNotice,
  CheckoutPriceDiffNotice,
  CheckoutPriceSnapshot,
  CheckoutQuoteView,
  CheckoutSelection,
} from "../storefrontTypes";
import { isValidContactPhone } from "../address-book/addressBookFormModel";
import { matchWholesaleTier } from "../storefrontFormat";

export type CheckoutDeliveryMethod = "SHIP" | "PICKUP";

export interface CheckoutContactInput {
  receiver: string;
  phone: string;
  address: string;
}

export interface CheckoutLocalEstimate {
  goodsCents: number;
  freightCents: number;
  totalCents: number;
}

export interface CheckoutLineFallbackPricing {
  unitCents: number;
  subtotalCents: number;
}

export interface NegotiatedQuoteFailure {
  code: string;
  message: string;
}

export interface CheckoutPreviewResult {
  quote: CheckoutQuoteView | null;
  priceChanged: boolean;
  cartChanged: boolean;
  errorCode?: string;
  stale?: boolean;
}

export type CheckoutDeliveryValidation =
  | { ok: true; contact: CheckoutContactInput }
  | { ok: false; message: string };

export function buildCheckoutQuoteSignature(params: {
  selections: ReadonlyArray<CheckoutSelection>;
  fromCart: boolean;
  method: CheckoutDeliveryMethod;
  pickupPointId: string;
  contact: CheckoutContactInput;
}): string {
  const selKey = params.selections
    .map((s) => `${s.listingId}:${s.quantity}:${s.quotationId || ""}`)
    .join(",");
  return `${selKey}|${Boolean(params.fromCart)}|${params.method}|${params.pickupPointId}|${params.contact.receiver.trim()}|${params.contact.phone.trim()}|${params.contact.address.trim()}`;
}

export function validateCheckoutDeliveryInput(params: {
  contact: CheckoutContactInput;
  method: CheckoutDeliveryMethod;
  pickupPointCount: number;
  pickupPointId: string;
}): CheckoutDeliveryValidation {
  const cleanReceiver = params.contact.receiver.trim();
  const cleanPhone = params.contact.phone.trim();
  const cleanAddress = params.contact.address.trim();

  if (!cleanReceiver || !cleanPhone) {
    return {
      ok: false,
      message: "请填写收货或提货联系人姓名与联系电话",
    };
  }
  if (cleanReceiver.length > 80) {
    return {
      ok: false,
      message: "请填写收货人或提货人姓名（1-80 个字符）",
    };
  }
  if (cleanPhone.length > 40) {
    return {
      ok: false,
      message: "请填写有效的联系手机或固话号码（1-40 个字符）",
    };
  }
  if (!isValidContactPhone(cleanPhone)) {
    return {
      ok: false,
      message:
        "请填写有效的联系手机或固话号码（至少 7 位数字，仅支持数字及 + - ( ) 空格）",
    };
  }
  if (params.method === "SHIP" && !cleanAddress) {
    return {
      ok: false,
      message: "请填写详细的快递收货地址",
    };
  }
  if (params.method === "SHIP" && cleanAddress.length > 500) {
    return {
      ok: false,
      message: "请填写详细的收货地址（1-500 个字符）",
    };
  }
  if (
    params.method === "PICKUP" &&
    params.pickupPointCount > 0 &&
    !params.pickupPointId
  ) {
    return {
      ok: false,
      message: "请选择自提门店",
    };
  }
  return {
    ok: true,
    contact: {
      receiver: cleanReceiver,
      phone: cleanPhone,
      address: cleanAddress,
    },
  };
}

export function computeCheckoutLineFallbackPricing(
  detail: CatalogDetail | undefined,
  quantity: number,
): CheckoutLineFallbackPricing {
  const fallbackTier =
    detail && detail.scene === "WHOLESALE"
      ? matchWholesaleTier(detail.tiers, quantity)
      : null;
  const unitCents = fallbackTier
    ? fallbackTier.unitPriceCents
    : (detail?.priceCents ?? 0);
  const subtotalCents =
    detail?.scene === "CLEARANCE" && detail.saleMode === "TAKE_ALL"
      ? (detail.priceCents ?? 0)
      : unitCents * quantity;
  return { unitCents, subtotalCents };
}

export function computeLocalCheckoutEstimate(
  selections: ReadonlyArray<CheckoutSelection>,
  details: ReadonlyArray<CatalogDetail>,
  method: CheckoutDeliveryMethod,
): CheckoutLocalEstimate {
  let goodsCents = 0;
  const feeBySpu = new Map<string, number>();

  for (const sel of selections) {
    const d = details.find((item) => item.id === sel.listingId);
    if (!d) continue;
    if (d.scene === "CLEARANCE") {
      const lineGoods =
        d.saleMode === "TAKE_ALL" ? d.priceCents : d.priceCents * sel.quantity;
      goodsCents += lineGoods;
      feeBySpu.set(d.id, d.deliveryFeeCents ?? 0);
    } else {
      const tier = matchWholesaleTier(d.tiers, sel.quantity);
      const unitCents = tier ? tier.unitPriceCents : d.priceCents;
      goodsCents += unitCents * sel.quantity;
      const spuKey = d.spuId || d.id;
      feeBySpu.set(
        spuKey,
        Math.max(feeBySpu.get(spuKey) ?? 0, d.deliveryFeeCents ?? 0),
      );
    }
  }

  const freightCents =
    method === "PICKUP"
      ? 0
      : Array.from(feeBySpu.values()).reduce((sum, fee) => sum + fee, 0);

  return {
    goodsCents,
    freightCents,
    totalCents: goodsCents + freightCents,
  };
}

export function buildPreviewCheckoutPayload(params: {
  fromCart: boolean;
  selections: ReadonlyArray<CheckoutSelection>;
  method: CheckoutDeliveryMethod;
  contact: CheckoutContactInput;
  pickupPointId: string;
  pickupPointCount: number;
  shopPickupAddress?: string;
}): {
  fromCart: boolean;
  selections: Array<{ listingId: string; quantity: number; quotationId: string }>;
  delivery: {
    method: CheckoutDeliveryMethod;
    receiver: string;
    phone: string;
    address: string;
    pickupPointId?: string;
  };
  pickupPointId?: string;
} {
  const selectedPointId =
    params.method === "PICKUP" && params.pickupPointCount > 0
      ? params.pickupPointId
      : "";
  const fallbackPickupAddress =
    params.method === "PICKUP" && params.pickupPointCount === 0
      ? params.shopPickupAddress || "到店自提"
      : "";

  return {
    fromCart: Boolean(params.fromCart),
    selections: params.selections.map((s) => ({
      listingId: s.listingId,
      quantity: s.quantity,
      quotationId: s.quotationId || "",
    })),
    delivery: {
      method: params.method,
      receiver: params.contact.receiver,
      phone: params.contact.phone,
      address:
        params.method === "SHIP"
          ? params.contact.address
          : fallbackPickupAddress,
      pickupPointId: selectedPointId || undefined,
    },
    pickupPointId: selectedPointId || undefined,
  };
}

export function toCheckoutPriceSnapshot(
  quote: CheckoutQuoteView,
): CheckoutPriceSnapshot {
  return {
    quoteId: quote.id,
    goodsCents: quote.goodsCents,
    freightCents: quote.freightCents,
    totalCents: quote.totalCents,
  };
}

export function detectCheckoutPriceDiff(
  prevShown: CheckoutPriceSnapshot | null,
  nextQuote: CheckoutQuoteView,
): CheckoutPriceDiffNotice | null {
  if (!prevShown) return null;
  if (
    nextQuote.goodsCents === prevShown.goodsCents &&
    nextQuote.freightCents === prevShown.freightCents &&
    nextQuote.totalCents === prevShown.totalCents
  ) {
    return null;
  }
  return {
    prevGoodsCents: prevShown.goodsCents,
    prevFreightCents: prevShown.freightCents,
    prevTotalCents: prevShown.totalCents,
    nextGoodsCents: nextQuote.goodsCents,
    nextFreightCents: nextQuote.freightCents,
    nextTotalCents: nextQuote.totalCents,
  };
}

export function isCheckoutQuoteExpired(
  quote: Pick<CheckoutQuoteView, "expiresAt">,
  nowMs: number = Date.now(),
): boolean {
  return Boolean(quote.expiresAt) && Date.parse(quote.expiresAt) <= nowMs;
}

export function hasNegotiatedQuotation(
  selections: ReadonlyArray<CheckoutSelection>,
): boolean {
  return selections.some((s) => Boolean(s.quotationId));
}

export function buildCartListingTitleMap(
  details: ReadonlyArray<CatalogDetail>,
  cart: CartView,
): Map<string, string> {
  const titleById = new Map<string, string>();
  for (const d of details) {
    titleById.set(d.id, d.title);
  }
  for (const g of cart.merchantGroups ?? []) {
    for (const line of g.lines ?? []) {
      if (line.title) titleById.set(line.listingId, line.title);
    }
  }
  return titleById;
}

export function buildCartChangeNotice(params: {
  summaryText: string;
  changeLabels: string[];
  prevShown: CheckoutPriceSnapshot | null;
  nextQuote: CheckoutQuoteView | null;
}): CheckoutCartChangeNotice {
  return {
    summaryText: params.summaryText,
    changeLabels: params.changeLabels,
    prevGoodsCents: params.prevShown?.goodsCents ?? null,
    prevFreightCents: params.prevShown?.freightCents ?? null,
    prevTotalCents: params.prevShown?.totalCents ?? null,
    nextGoodsCents: params.nextQuote ? params.nextQuote.goodsCents : null,
    nextFreightCents: params.nextQuote ? params.nextQuote.freightCents : null,
    nextTotalCents: params.nextQuote ? params.nextQuote.totalCents : null,
  };
}
