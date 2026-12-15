import { useEffect, useState } from "react";
import { FileText, Gavel, MapPin, Repeat, ShieldCheck, Truck } from "lucide-react";
import { countPendingBuyerAfterSales } from "../../../domain/afterSalesTimeline";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import type { BuyerAfterSales, BuyerCenterTab } from "../storefrontTypes";

export { countPendingBuyerAfterSales };

interface BuyerCenterNavProps {
  activeTab: BuyerCenterTab;
  clearanceEnabled?: boolean;
  pendingOrdersCount: number;
  pendingInquiriesCount: number;
  pendingAfterSalesCount?: number;
  onTabChange: (tab: BuyerCenterTab) => void;
}

function readCachedPendingAfterSalesCount(
  queryClient: ReturnType<typeof useAppQueryClient>,
): number {
  const queries = queryClient.getQueryCache().findAll({
    predicate: (query) =>
      Array.isArray(query.queryKey) &&
      query.queryKey[0] === "buyer" &&
      query.queryKey[2] === "buyer-center",
  });
  for (let idx = queries.length - 1; idx >= 0; idx -= 1) {
    const data = queries[idx]?.state.data as
      | { afterSales?: BuyerAfterSales[] }
      | undefined;
    if (Array.isArray(data?.afterSales)) {
      return countPendingBuyerAfterSales(data.afterSales);
    }
  }
  return 0;
}

export function BuyerCenterNav({
  activeTab,
  clearanceEnabled = true,
  pendingOrdersCount,
  pendingInquiriesCount,
  pendingAfterSalesCount,
  onTabChange,
}: BuyerCenterNavProps) {
  const queryClient = useAppQueryClient();
  const [cachedAfterSalesCount, setCachedAfterSalesCount] = useState(() =>
    pendingAfterSalesCount === undefined
      ? readCachedPendingAfterSalesCount(queryClient)
      : pendingAfterSalesCount,
  );

  useEffect(() => {
    if (pendingAfterSalesCount !== undefined) return;
    const sync = () => {
      setCachedAfterSalesCount(readCachedPendingAfterSalesCount(queryClient));
    };
    sync();
    return queryClient.getQueryCache().subscribe(sync);
  }, [pendingAfterSalesCount, queryClient]);

  const effectivePendingAfterSalesCount =
    pendingAfterSalesCount ?? cachedAfterSalesCount;

  const navBtnClass = (active: boolean) =>
    `flex w-auto shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-console font-semibold transition-colors lg:w-full ${
      active
        ? "bg-brand-storefront-soft text-brand-storefront shadow-2xs"
        : "text-ink-secondary hover:bg-canvas-storefront hover:text-ink-storefront"
    }`;

  return (
    <aside className="rounded-2xl border border-line bg-surface p-3 shadow-card">
      <h3 className="mb-2 px-2 text-caption font-bold tracking-wider text-ink-muted uppercase">
        买家采购中心
      </h3>
      <div className="flex flex-row gap-1 overflow-x-auto lg:flex-col">
        <button
          type="button"
          className={navBtnClass(activeTab === "orders")}
          onClick={() => onTabChange("orders")}
        >
          <Truck size={17} className="shrink-0" />
          <span className="flex-1 whitespace-nowrap">我的订单</span>
          {pendingOrdersCount > 0 && (
            <em className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-storefront px-1.5 py-0.5 text-2xs font-bold text-white not-italic">
              {pendingOrdersCount}
            </em>
          )}
        </button>

        <button
          type="button"
          className={navBtnClass(activeTab === "frequent")}
          onClick={() => onTabChange("frequent")}
        >
          <Repeat size={17} className="shrink-0" />
          <span className="flex-1 whitespace-nowrap">常购清单</span>
        </button>

        {clearanceEnabled && (
          <button
            type="button"
            className={navBtnClass(activeTab === "quotes")}
            onClick={() => onTabChange("quotes")}
          >
            <Gavel size={17} className="shrink-0" />
            <span className="flex-1 whitespace-nowrap">议价与看货</span>
            {pendingInquiriesCount > 0 && (
              <em className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-storefront px-1.5 py-0.5 text-2xs font-bold text-white not-italic">
                {pendingInquiriesCount}
              </em>
            )}
          </button>
        )}

        <button
          type="button"
          className={navBtnClass(activeTab === "aftersales")}
          onClick={() => onTabChange("aftersales")}
        >
          <ShieldCheck size={17} className="shrink-0" />
          <span className="flex-1 whitespace-nowrap">售后与退款</span>
          {effectivePendingAfterSalesCount > 0 && (
            <em className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-storefront px-1.5 py-0.5 text-2xs font-bold text-white not-italic">
              {effectivePendingAfterSalesCount}
            </em>
          )}
        </button>

        <button
          type="button"
          className={navBtnClass(activeTab === "invoices")}
          onClick={() => onTabChange("invoices")}
        >
          <FileText size={17} className="shrink-0" />
          <span className="flex-1 whitespace-nowrap">我的发票</span>
        </button>

        <button
          type="button"
          className={navBtnClass(activeTab === "addresses")}
          onClick={() => onTabChange("addresses")}
        >
          <MapPin size={17} className="shrink-0" />
          <span className="flex-1 whitespace-nowrap">收货地址</span>
        </button>
      </div>
    </aside>
  );
}
