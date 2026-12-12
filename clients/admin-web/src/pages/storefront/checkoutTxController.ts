import { classifyCommandOutcome, isRecord } from "../../services/apiBoundary";
import {
  generateTxKey,
  readPendingCheckoutHandle,
  removeTxHandle,
  saveTxHandle,
  type TxRecoveryHandle,
} from "../../services/txRecoveryStore";

export type CheckoutSubmitOutcome<TOrder> =
  | { outcome: "COMMITTED"; order: TOrder; key: string }
  | { outcome: "REJECTED"; error: unknown; key: string }
  | { outcome: "UNKNOWN"; handle: TxRecoveryHandle; error: unknown }
  | { outcome: "BLOCKED_BY_PENDING"; pendingHandle: TxRecoveryHandle };

/**
 * Shared checkout transaction controller used by both CheckoutModal and behavioral tests.
 * Enforces UNKNOWN mutual exclusion, persists zero-PII handles before order.place,
 * and releases handles ONLY on server-authoritative COMMITTED or REJECTED outcomes.
 */
export async function executeCheckoutSubmit<TOrder>(params: {
  userId: string;
  quoteId: string;
  quoteExpiresAt?: string;
  fromCart?: boolean;
  summary?: string;
  existingHandle?: TxRecoveryHandle | null;
  placeOrder: (quoteId: string, idempotencyKey: string) => Promise<TOrder>;
}): Promise<CheckoutSubmitOutcome<TOrder>> {
  const { userId, quoteId, quoteExpiresAt, fromCart, summary, existingHandle, placeOrder } = params;

  if (!existingHandle) {
    const blocking = readPendingCheckoutHandle(userId);
    if (blocking) {
      return { outcome: "BLOCKED_BY_PENDING", pendingHandle: blocking };
    }
  }

  const key = existingHandle?.key ?? generateTxKey();
  const persisted =
    saveTxHandle({
      userId,
      command: "order.place",
      key,
      quoteId,
      quoteExpiresAt,
      fromCart,
      summary,
      createdAt: existingHandle?.createdAt,
    }) ?? {
      v: 2 as const,
      userId,
      command: "order.place",
      key,
      quoteId,
      quoteExpiresAt,
      fromCart,
      summary,
      createdAt: existingHandle?.createdAt ?? Date.now(),
    };

  try {
    const order = await placeOrder(quoteId, key);
    removeTxHandle(userId, key);
    return { outcome: "COMMITTED", order, key };
  } catch (error) {
    const isUnauthorized =
      isRecord(error) &&
      (error.status === 401 || error.code === "UNAUTHORIZED");
    if (existingHandle && isUnauthorized) {
      return { outcome: "UNKNOWN", handle: persisted, error };
    }
    if (classifyCommandOutcome(error) === "REJECTED") {
      removeTxHandle(userId, key);
      return { outcome: "REJECTED", error, key };
    }
    return { outcome: "UNKNOWN", handle: persisted, error };
  }
}
