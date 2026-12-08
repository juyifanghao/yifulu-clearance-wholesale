import { useMemo, useState } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  hasPermission,
} from "../../domain/accessControl";
import type { AfterSalesItem, ToastMessage } from "../../types";
import { AfterSalesCaseDrawer } from "./after-sales/AfterSalesCaseDrawer";
import { AfterSalesTableSection } from "./after-sales/AfterSalesTableSection";
import {
  AfterSalesHeaderAndKpis,
  AfterSalesTabsAndSearch,
} from "./after-sales/AfterSalesToolbarSection";
import {
  computeAfterSalesCounts,
  filterAfterSalesCases,
  type AfterSalesTab,
} from "./after-sales/afterSalesModel";
import { useMerchantAfterSalesList } from "./after-sales/useMerchantAfterSalesList";

export interface MerchantAfterSalesPageProps {
  merchantId?: string;
  fallbackItems: AfterSalesItem[];
  access?: AccessContext;
  onRefreshAfterSales?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 商家工作台售后服务处理主页面（瘦入口协调组件） */
export function MerchantAfterSalesPage({
  merchantId,
  fallbackItems,
  access = ANONYMOUS_ACCESS,
  onRefreshAfterSales,
  onNotify,
}: MerchantAfterSalesPageProps) {
  const effectiveMerchantId = merchantId || "m-001";
  const canReview = hasPermission(access, "merchant.aftersales.review");
  const canRefundRequest = hasPermission(access, "merchant.refund.request");

  const [tab, setTab] = useState<AfterSalesTab>("ALL");
  const [query, setQuery] = useState("");

  const {
    cases,
    nextCursor,
    storefront,
    loading,
    loadingMore,
    loadError,
    selectedId,
    setSelectedId,
    reload,
    handleLoadMore,
    mutateMockCase,
  } = useMerchantAfterSalesList({
    effectiveMerchantId,
    fallbackItems,
    onNotify,
  });

  const counts = useMemo(() => computeAfterSalesCounts(cases), [cases]);
  const filtered = useMemo(
    () => filterAfterSalesCases(cases, tab, query),
    [cases, tab, query],
  );

  const selectedCase = selectedId
    ? (cases.find((item) => item.id === selectedId) ?? null)
    : null;

  return (
    <div className="supplier-list-page merchant-aftersales-page">
      <AfterSalesHeaderAndKpis
        counts={counts}
        tab={tab}
        loading={loading}
        loadError={loadError}
        onSelectTab={setTab}
        onReload={() => void reload()}
      />

      <div className="shipping-workspace">
        <section className="supplier-table-card shipping-table-card">
          <AfterSalesTabsAndSearch
            counts={counts}
            tab={tab}
            query={query}
            onTabChange={setTab}
            onQueryChange={setQuery}
          />
          <AfterSalesTableSection
            casesCount={cases.length}
            filtered={filtered}
            selectedId={selectedCase?.id ?? null}
            loading={loading}
            loadingMore={loadingMore}
            loadError={loadError}
            nextCursor={nextCursor}
            onSelectCase={setSelectedId}
            onReload={() => void reload()}
            onLoadMore={() => void handleLoadMore()}
          />
        </section>

        {selectedCase && (
          <AfterSalesCaseDrawer
            key={`${selectedCase.id}-${selectedCase.state}-${selectedCase.version}`}
            detail={selectedCase}
            storefront={storefront}
            canReview={canReview}
            canRefundRequest={canRefundRequest}
            onMockMutate={(nextState, reasonText) =>
              mutateMockCase(selectedCase.id, nextState, reasonText)
            }
            onChanged={async () => {
              await reload();
              await onRefreshAfterSales?.();
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}
