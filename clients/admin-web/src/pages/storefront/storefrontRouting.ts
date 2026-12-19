import type { BuyerCenterTab } from "./storefrontTypes";

const SEGMENT_TO_BUYER_TAB: Record<string, BuyerCenterTab> = {
  orders: "orders",
  frequent: "frequent",
  inquiries: "quotes",
  quotes: "quotes",
  aftersales: "aftersales",
  invoices: "invoices",
  addresses: "addresses",
};

export function buyerTabFromSegment(seg: string): BuyerCenterTab | null {
  return SEGMENT_TO_BUYER_TAB[seg] ?? null;
}

export function buyerTabToHashSegment(tab: BuyerCenterTab): string {
  return tab === "quotes" ? "inquiries" : tab;
}

export function buildStorefrontProductPath(listingId: string): string {
  return `/market/product/${encodeURIComponent(listingId)}`;
}

export function buildStorefrontShopPath(merchantId: string): string {
  return `/market/shop/${encodeURIComponent(merchantId)}`;
}

export function buildBuyerCenterPath(tab: BuyerCenterTab): string {
  return `/market/buyer/${buyerTabToHashSegment(tab)}`;
}

export function buildBuyerOrderPath(orderId?: string): string {
  const cleanId = orderId?.trim() ?? "";
  return cleanId
    ? `/market/buyer/orders?order=${encodeURIComponent(cleanId)}`
    : buildBuyerCenterPath("orders");
}

export function buildBuyerOrderHash(orderId?: string): string {
  return `#${buildBuyerOrderPath(orderId).slice(1)}`;
}
