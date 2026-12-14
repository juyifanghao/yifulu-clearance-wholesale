import type { BuyerCenterTab } from "./storefrontTypes";

export type ParsedStorefrontRoute =
  | { view: "market" }
  | { view: "product"; listingId: string }
  | { view: "shop"; merchantId: string }
  | {
      view: "buyer-center";
      buyerTab: BuyerCenterTab;
      highlightOrderId?: string;
    };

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

export function buildBuyerOrderHash(orderId?: string): string {
  const cleanId = orderId?.trim() ?? "";
  return cleanId
    ? `#market/buyer/orders?order=${encodeURIComponent(cleanId)}`
    : buildBuyerHash("orders");
}

function extractQueryParam(query: string, key: string): string {
  if (!query) return "";
  for (const part of query.split("&")) {
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    if (safeDecode(rawKey) === key) {
      const rawVal = eqIdx === -1 ? "" : part.slice(eqIdx + 1);
      return safeDecode(rawVal).trim();
    }
  }
  return "";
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
  const qIdx = rest.indexOf("?");
  const pathPart = qIdx === -1 ? rest : rest.slice(0, qIdx);
  const queryPart = qIdx === -1 ? "" : rest.slice(qIdx + 1);
  const slashIdx = pathPart.indexOf("/");
  const kind = slashIdx === -1 ? pathPart : pathPart.slice(0, slashIdx);
  const param = slashIdx === -1 ? "" : pathPart.slice(slashIdx + 1);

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
    const buyerTab =
      buyerTabFromSegment(safeDecode(param).trim() || "orders") ?? "orders";
    const highlightOrderId =
      buyerTab === "orders" ? extractQueryParam(queryPart, "order") : "";
    return highlightOrderId
      ? { view: "buyer-center", buyerTab, highlightOrderId }
      : { view: "buyer-center", buyerTab };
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
