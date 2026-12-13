import type { BuyerCenterTab } from "./storefrontTypes";

export type ParsedStorefrontRoute =
  | { view: "market" }
  | { view: "product"; listingId: string }
  | { view: "shop"; merchantId: string }
  | { view: "buyer-center"; buyerTab: BuyerCenterTab };

export function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function buyerTabFromSegment(seg: string): BuyerCenterTab | null {
  switch (seg) {
    case "orders":
      return "orders";
    case "frequent":
      return "frequent";
    case "inquiries":
    case "quotes":
      return "quotes";
    case "aftersales":
      return "aftersales";
    case "invoices":
      return "invoices";
    case "addresses":
      return "addresses";
    default:
      return null;
  }
}

export function buyerTabToHashSegment(tab: BuyerCenterTab): string {
  if (tab === "quotes") return "inquiries";
  return tab;
}

export function buildBuyerHash(tab: BuyerCenterTab): string {
  return `#market/buyer/${buyerTabToHashSegment(tab)}`;
}

export function parseStorefrontHash(rawHash: string): ParsedStorefrontRoute | null {
  const hash = (rawHash || "").trim();
  if (
    hash === "#merchant" ||
    hash === "#supplier" ||
    hash === "#platform"
  ) {
    return null;
  }
  if (!hash || hash === "#" || hash === "#market" || hash === "#buyer") {
    return { view: "market" };
  }
  if (!hash.startsWith("#market/")) {
    return { view: "market" };
  }
  const rest = hash.slice("#market/".length);
  const slashIdx = rest.indexOf("/");
  const kind = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const param = slashIdx === -1 ? "" : rest.slice(slashIdx + 1).split("?")[0];

  if (kind === "product" && param) {
    const listingId = safeDecode(param).trim();
    if (listingId) {
      return { view: "product", listingId };
    }
  }
  if (kind === "shop" && param) {
    const merchantId = safeDecode(param).trim();
    if (merchantId) {
      return { view: "shop", merchantId };
    }
  }
  if (kind === "buyer") {
    const tab = buyerTabFromSegment(safeDecode(param).trim() || "orders");
    return { view: "buyer-center", buyerTab: tab ?? "orders" };
  }
  return { view: "market" };
}

export function pushStorefrontHash(targetHash: string): void {
  if (typeof window === "undefined") return;
  if (window.location.hash !== targetHash) {
    window.history.pushState(null, "", targetHash);
  }
}

export function replaceStorefrontHash(targetHash: string): void {
  if (typeof window === "undefined") return;
  if (window.location.hash !== targetHash) {
    window.history.replaceState(null, "", targetHash);
  }
}
