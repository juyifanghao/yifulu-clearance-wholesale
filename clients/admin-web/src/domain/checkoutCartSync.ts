export interface CheckoutSelectionLike {
  listingId: string;
  quantity: number;
  quotationId?: string;
}

export interface CartItemLike {
  listingId: string;
  merchantId?: string;
  quantity: number;
  selected?: boolean | null;
}

export type CartCheckoutDiffKind =
  | "REDUCED"
  | "INCREASED"
  | "REMOVED"
  | "UNSELECTED";

export interface CartCheckoutDiffEntry {
  listingId: string;
  title: string;
  kind: CartCheckoutDiffKind;
  prevQuantity: number;
  nextQuantity: number;
}

export interface ReconciledCartCheckout {
  nextSelections: CheckoutSelectionLike[];
  changes: CartCheckoutDiffEntry[];
  changed: boolean;
  empty: boolean;
  summaryText: string;
}

export type CheckoutTitleResolver =
  | ((listingId: string) => string | undefined)
  | Readonly<Record<string, string | undefined>>
  | null
  | undefined;

export function formatCartCheckoutDiffEntry(
  entry: CartCheckoutDiffEntry | null | undefined,
): string {
  if (!entry) return "";
  switch (entry.kind) {
    case "REDUCED":
    case "INCREASED":
      return `${entry.title}（${entry.prevQuantity} → ${entry.nextQuantity}）`;
    case "REMOVED":
      return `${entry.title}（已移除）`;
    case "UNSELECTED":
      return `${entry.title}（已取消勾选）`;
  }
}

export function reconcileCheckoutSelectionsWithCart(
  prevSelections: ReadonlyArray<CheckoutSelectionLike> | null | undefined,
  cartItems: ReadonlyArray<CartItemLike> | null | undefined,
  resolveTitle?: CheckoutTitleResolver,
): ReconciledCartCheckout {
  const byListingId = new Map<string, CartItemLike>();
  const items: ReadonlyArray<CartItemLike> = Array.isArray(cartItems)
    ? cartItems
    : [];
  for (const item of items) {
    if (item && typeof item.listingId === "string" && item.listingId) {
      byListingId.set(item.listingId, item);
    }
  }

  const lookupTitle = (listingId: string): string => {
    const raw =
      typeof resolveTitle === "function"
        ? resolveTitle(listingId)
        : resolveTitle &&
            typeof resolveTitle === "object" &&
            Object.prototype.hasOwnProperty.call(resolveTitle, listingId)
          ? resolveTitle[listingId]
          : undefined;
    return (
      (raw === undefined || raw === null ? "" : String(raw).trim()) ||
      "结算商品"
    );
  };

  const selections: ReadonlyArray<CheckoutSelectionLike> = Array.isArray(
    prevSelections,
  )
    ? prevSelections
    : [];
  const nextSelections: CheckoutSelectionLike[] = [];
  const changes: CartCheckoutDiffEntry[] = [];

  for (const sel of selections) {
    if (!sel || !sel.listingId) continue;
    const item = byListingId.get(sel.listingId);
    const title = lookupTitle(sel.listingId);
    const prevQty = Number(sel.quantity) || 0;
    const nextQty = item ? Number(item.quantity) || 0 : 0;
    if (!item || nextQty <= 0) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "REMOVED",
        prevQuantity: prevQty,
        nextQuantity: 0,
      });
      continue;
    }
    if (item.selected === false) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "UNSELECTED",
        prevQuantity: prevQty,
        nextQuantity: 0,
      });
      continue;
    }
    nextSelections.push({
      listingId: sel.listingId,
      quantity: nextQty,
      quotationId: sel.quotationId || "",
    });
    if (nextQty < prevQty) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "REDUCED",
        prevQuantity: prevQty,
        nextQuantity: nextQty,
      });
    } else if (nextQty > prevQty) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "INCREASED",
        prevQuantity: prevQty,
        nextQuantity: nextQty,
      });
    }
  }

  const empty = nextSelections.length === 0;
  let summaryText: string;
  if (empty) {
    const allUnselected =
      changes.length > 0 && changes.every((c) => c.kind === "UNSELECTED");
    const allRemoved =
      changes.length > 0 && changes.every((c) => c.kind === "REMOVED");
    summaryText = allUnselected
      ? "购物车已变更，原待结算商品已取消勾选，已返回进货单"
      : allRemoved
        ? "购物车已变更，原待结算商品已从进货单移除，已返回进货单"
        : "购物车已变更，原待结算商品已移除或取消勾选，已返回进货单";
  } else {
    summaryText =
      "购物车已变更，已按最新进货单刷新商品明细与应付金额，请核对后再次提交";
  }

  return {
    nextSelections,
    changes,
    changed: changes.length > 0,
    empty,
    summaryText,
  };
}
