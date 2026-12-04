import { selectPrefetchablePickupShipments } from "../../../domain/pickupCodeValidity";
import { classifyQueryError } from "../../../utils/useRequestEpoch";
import { storefrontApi } from "../storefrontApi";
import type { ShopDetail } from "../storefrontTypes";
import type {
  BuyerCenterDatasets,
  BuyerCenterQueryErrors,
} from "./buyerCenterModels";

export async function loadBuyerCenterSnapshot({
  isCurrent,
  onCoreLoaded,
  onShopsLoaded,
  onPickupCodesLoaded,
}: {
  isCurrent: () => boolean;
  onCoreLoaded: (
    updateDatasets: (prev: BuyerCenterDatasets) => BuyerCenterDatasets,
    errors: BuyerCenterQueryErrors,
  ) => void;
  onShopsLoaded: (shops: Record<string, ShopDetail>) => void;
  onPickupCodesLoaded: (codes: Record<string, string>) => void;
}): Promise<void> {
  const [
    ordRes,
    shipRes,
    payRes,
    vouRes,
    quoRes,
    aptRes,
    afRes,
    profRes,
    invRes,
  ] = await Promise.allSettled([
    storefrontApi.loadBuyerOrders(),
    storefrontApi.loadBuyerShipments(),
    storefrontApi.loadBuyerPayments(),
    storefrontApi.loadBuyerVouchers(),
    storefrontApi.loadBuyerQuotes(),
    storefrontApi.loadBuyerAppointments(),
    storefrontApi.loadBuyerAfterSales(),
    storefrontApi.loadInvoiceProfiles(),
    storefrontApi.loadBuyerInvoices(),
  ]);

  if (!isCurrent()) return;

  onCoreLoaded(
    (prev) => ({
      ...prev,
      orders: ordRes.status === "fulfilled" ? ordRes.value : prev.orders,
      shipments:
        shipRes.status === "fulfilled" ? shipRes.value : prev.shipments,
      payments: payRes.status === "fulfilled" ? payRes.value : prev.payments,
      vouchers: vouRes.status === "fulfilled" ? vouRes.value : prev.vouchers,
      quotes: quoRes.status === "fulfilled" ? quoRes.value : prev.quotes,
      appointments:
        aptRes.status === "fulfilled" ? aptRes.value : prev.appointments,
      afterSales: afRes.status === "fulfilled" ? afRes.value : prev.afterSales,
      profiles: profRes.status === "fulfilled" ? profRes.value : prev.profiles,
      invoices: invRes.status === "fulfilled" ? invRes.value : prev.invoices,
    }),
    {
      orders:
        ordRes.status === "fulfilled"
          ? null
          : classifyQueryError(ordRes.reason, "采购订单加载失败，请稍后重试"),
      quotes:
        quoRes.status === "fulfilled"
          ? null
          : classifyQueryError(quoRes.reason, "清仓议价单加载失败，请稍后重试"),
      appointments:
        aptRes.status === "fulfilled"
          ? null
          : classifyQueryError(aptRes.reason, "预约看货记录加载失败，请稍后重试"),
      afterSales:
        afRes.status === "fulfilled"
          ? null
          : classifyQueryError(afRes.reason, "售后与退款单加载失败，请稍后重试"),
      profiles:
        profRes.status === "fulfilled"
          ? null
          : classifyQueryError(profRes.reason, "开票抬头加载失败，请稍后重试"),
      invoices:
        invRes.status === "fulfilled"
          ? null
          : classifyQueryError(invRes.reason, "开票记录加载失败，请稍后重试"),
    },
  );

  const loadedOrders = ordRes.status === "fulfilled" ? ordRes.value : [];
  const loadedShipments = shipRes.status === "fulfilled" ? shipRes.value : [];
  const loadedQuotes = quoRes.status === "fulfilled" ? quoRes.value : [];
  const loadedApts = aptRes.status === "fulfilled" ? aptRes.value : [];
  const loadedAf = afRes.status === "fulfilled" ? afRes.value : [];

  const merchantIds = Array.from(
    new Set([
      ...loadedOrders.map((o) => o.merchantId),
      ...loadedQuotes.map((q) => q.merchantId),
      ...loadedApts.map((a) => a.merchantId),
      ...loadedAf.map((a) => a.merchantId),
    ]),
  ).filter(Boolean);

  if (merchantIds.length > 0) {
    const shopEntries = await Promise.allSettled(
      merchantIds.map(
        async (id) => [id, await storefrontApi.loadShop(id)] as const,
      ),
    );
    if (!isCurrent()) return;
    const map: Record<string, ShopDetail> = {};
    for (const entry of shopEntries) {
      if (entry.status === "fulfilled") {
        map[entry.value[0]] = entry.value[1];
      }
    }
    onShopsLoaded(map);
  }

  const lotIds = Array.from(
    new Set([
      ...loadedQuotes.map((q) => q.lotId),
      ...loadedApts.map((a) => a.lotId),
    ]),
  ).filter(Boolean);
  if (lotIds.length > 0) {
    await storefrontApi.ensureListingImages(lotIds);
    if (!isCurrent()) return;
  }

  const readyPickupShipments = selectPrefetchablePickupShipments(
    loadedShipments,
    loadedOrders,
    Date.now(),
  );
  if (readyPickupShipments.length > 0) {
    const codeEntries = await Promise.allSettled(
      readyPickupShipments.map(
        async (s) => [s.id, await storefrontApi.loadPickupCode(s.id)] as const,
      ),
    );
    if (!isCurrent()) return;
    const codeMap: Record<string, string> = {};
    for (const entry of codeEntries) {
      if (entry.status === "fulfilled" && entry.value[1]) {
        codeMap[entry.value[0]] = entry.value[1];
      }
    }
    onPickupCodesLoaded(codeMap);
  } else {
    onPickupCodesLoaded({});
  }
}
