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

export function formatCartCheckoutDiffEntry(
  entry: CartCheckoutDiffEntry,
): string {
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
  prevSelections: ReadonlyArray<CheckoutSelectionLike>,
  cartItems: ReadonlyArray<CartItemLike>,
  resolveTitle: (listingId: string) => string | undefined = () => undefined,
): ReconciledCartCheckout {
  const byListingId = new Map<string, CartItemLike>();
  for (const item of cartItems) {
    if (item && typeof item.listingId === "string" && item.listingId) {
      byListingId.set(item.listingId, item);
    }
  }

  const nextSelections: CheckoutSelectionLike[] = [];
  const changes: CartCheckoutDiffEntry[] = [];

  for (const sel of prevSelections) {
    const item = byListingId.get(sel.listingId);
    const title = resolveTitle(sel.listingId)?.trim() || "结算商品";
    if (!item || item.quantity <= 0) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "REMOVED",
        prevQuantity: sel.quantity,
        nextQuantity: 0,
      });
      continue;
    }
    if (item.selected === false) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "UNSELECTED",
        prevQuantity: sel.quantity,
        nextQuantity: 0,
      });
      continue;
    }
    nextSelections.push({
      listingId: sel.listingId,
      quantity: item.quantity,
      quotationId: sel.quotationId || "",
    });
    if (item.quantity < sel.quantity) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "REDUCED",
        prevQuantity: sel.quantity,
        nextQuantity: item.quantity,
      });
    } else if (item.quantity > sel.quantity) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "INCREASED",
        prevQuantity: sel.quantity,
        nextQuantity: item.quantity,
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
