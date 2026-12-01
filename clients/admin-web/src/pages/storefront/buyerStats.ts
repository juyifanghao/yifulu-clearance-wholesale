import { orderStatusInfo } from "./storefrontFormat";
import type {
  BuyerAppointment,
  BuyerLiveStats,
  BuyerOrder,
  BuyerQuote,
} from "./storefrontTypes";

type ListOrPage<T> = T[] | { items: T[]; nextCursor?: string | null };

function unwrapList<T>(value: ListOrPage<T>): { items: T[]; truncated: boolean } {
  if (Array.isArray(value)) {
    return { items: value, truncated: false };
  }
  return {
    items: Array.isArray(value?.items) ? value.items : [],
    truncated: Boolean(value?.nextCursor),
  };
}

export function summarizeBuyerLiveStats(
  ordRes: PromiseSettledResult<ListOrPage<BuyerOrder>>,
  quoRes: PromiseSettledResult<ListOrPage<BuyerQuote>>,
  aptRes: PromiseSettledResult<ListOrPage<BuyerAppointment>>,
): BuyerLiveStats {
  let pendingPay: number | null = null;
  let pendingReceive: number | null = null;
  let pendingPickup: number | null = null;
  let ordersTruncated = false;

  if (ordRes.status === "fulfilled") {
    const ordPage = unwrapList(ordRes.value);
    pendingPay = 0;
    pendingReceive = 0;
    pendingPickup = 0;
    ordersTruncated = ordPage.truncated;
    for (const o of ordPage.items) {
      const info = orderStatusInfo(o);
      if (info.bucket === "PENDING_PAY") {
        pendingPay += 1;
      } else if (
        info.bucket === "PENDING_RECEIVE" ||
        info.bucket === "PENDING_SHIP"
      ) {
        if (o.delivery?.method === "PICKUP") {
          pendingPickup += 1;
        } else if (info.bucket === "PENDING_RECEIVE") {
          pendingReceive += 1;
        }
      }
    }
  }

  const quoPage = quoRes.status === "fulfilled" ? unwrapList(quoRes.value) : null;
  const aptPage = aptRes.status === "fulfilled" ? unwrapList(aptRes.value) : null;
  const inquiriesTruncated = Boolean(quoPage?.truncated || aptPage?.truncated);

  const activeInquiries: number | null =
    quoPage && aptPage
      ? quoPage.items.filter(
          (q) =>
            q.state === "REQUESTED" ||
            q.state === "ISSUED" ||
            q.state === "QUOTED" ||
            q.state === "ACCEPTED",
        ).length +
        aptPage.items.filter(
          (a) => a.state === "REQUESTED" || a.state === "ACCEPTED",
        ).length
      : null;

  return {
    pendingPay,
    pendingReceive,
    pendingPickup,
    activeInquiries,
    ordersTruncated,
    inquiriesTruncated,
    hasError:
      ordRes.status !== "fulfilled" ||
      quoRes.status !== "fulfilled" ||
      aptRes.status !== "fulfilled",
  };
}
