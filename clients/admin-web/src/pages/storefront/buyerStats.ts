import { orderStatusInfo } from "./storefrontFormat";
import type {
  BuyerAppointment,
  BuyerLiveStats,
  BuyerOrder,
  BuyerQuote,
} from "./storefrontTypes";

export function summarizeBuyerLiveStats(
  ordRes: PromiseSettledResult<BuyerOrder[]>,
  quoRes: PromiseSettledResult<BuyerQuote[]>,
  aptRes: PromiseSettledResult<BuyerAppointment[]>,
): BuyerLiveStats {
  let pendingPay: number | null = null;
  let pendingReceive: number | null = null;
  let pendingPickup: number | null = null;

  if (ordRes.status === "fulfilled") {
    pendingPay = 0;
    pendingReceive = 0;
    pendingPickup = 0;
    for (const o of ordRes.value) {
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

  const activeInquiries: number | null =
    quoRes.status === "fulfilled" && aptRes.status === "fulfilled"
      ? quoRes.value.filter(
          (q) =>
            q.state === "REQUESTED" ||
            q.state === "ISSUED" ||
            q.state === "QUOTED" ||
            q.state === "ACCEPTED",
        ).length +
        aptRes.value.filter(
          (a) => a.state === "REQUESTED" || a.state === "ACCEPTED",
        ).length
      : null;

  return {
    pendingPay,
    pendingReceive,
    pendingPickup,
    activeInquiries,
    hasError:
      ordRes.status !== "fulfilled" ||
      quoRes.status !== "fulfilled" ||
      aptRes.status !== "fulfilled",
  };
}
