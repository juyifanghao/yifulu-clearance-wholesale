import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type AccessContext,
  ANONYMOUS_ACCESS,
  canSeeSection,
  hasPermission,
} from "../../domain/accessControl";
import { api } from "../../services/api";
import type { Product, ToastMessage } from "../../types";
import type { ClearanceLotRecord } from "./api/merchantClearanceApi";
import { ClearanceCreateDrawer } from "./clearance/ClearanceCreateDrawer";
import { ClearanceLotsTableSection } from "./clearance/ClearanceLotsTableSection";
import { ClearanceLotsToolbarSection } from "./clearance/ClearanceLotsToolbarSection";
import { ClearanceReviseDrawer } from "./clearance/ClearanceReviseDrawer";
import { effectiveLotState, type LotTab } from "./clearance/clearanceHelpers";
import {
  CLOSED_CLEARANCE_DRAWER,
  INITIAL_CLEARANCE_LOTS_FILTERS,
  type ClearanceDrawerState,
  type ClearanceLotsFilterState,
  type ClearanceSaleModeFilter,
  computeClearanceInventorySummary,
  computeClearanceLotCounts,
  filterClearanceLots,
} from "./clearance/clearanceLotsModel";
import { useClearanceLotActions } from "./clearance/useClearanceLotActions";
import { useClearanceLotsCatalog } from "./clearance/useClearanceLotsCatalog";
import { useClearanceReferenceData } from "./clearance/useClearanceReferenceData";

export interface ClearanceLotsPageProps {
  merchantId?: string;
  merchantState?: string;
  products: Product[];
  access?: AccessContext;
  onRefreshProducts?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 商家工作台清仓批次管理主页面（瘦入口协调组件）。 */
export function ClearanceLotsPage({
  merchantId,
  merchantState,
  products,
  access = ANONYMOUS_ACCESS,
  onRefreshProducts,
  onNotify,
}: ClearanceLotsPageProps) {
  const effectiveMerchantId =
    merchantId || products[0]?.merchantId || "m-001";
  const canCreate = hasPermission(access, "merchant.clearance.create");
  const canEdit = hasPermission(access, "merchant.clearance.edit");
  const canAdjustInventory = hasPermission(access, "merchant.inventory.adjust");
  const canReadInventory = canSeeSection("merchant", "inventory", access);
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  const [filters, setFilters] = useState<ClearanceLotsFilterState>(
    INITIAL_CLEARANCE_LOTS_FILTERS,
  );
  const [drawer, setDrawer] = useState<ClearanceDrawerState>(
    CLOSED_CLEARANCE_DRAWER,
  );

  // 切换商户时收起既有抽屉，防止跨商户误提交 (#320)
  useEffect(() => {
    setDrawer(CLOSED_CLEARANCE_DRAWER);
  }, [effectiveMerchantId]);

  const reference = useClearanceReferenceData({
    effectiveMerchantId,
    merchantState,
  });

  const catalog = useClearanceLotsCatalog({
    effectiveMerchantId,
    canReadInventory,
    products,
    onNotify,
  });

  const openCreateDrawer = useCallback(() => {
    setDrawer({ kind: "create" });
  }, []);

  const openReviseDrawer = useCallback((lot: ClearanceLotRecord) => {
    setDrawer({ kind: "revise", lot });
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawer(CLOSED_CLEARANCE_DRAWER);
  }, []);

  const actions = useClearanceLotActions({
    effectiveMerchantId,
    canEdit,
    updateLot: catalog.updateLot,
    reload: catalog.reload,
    onRefreshProducts,
    onOpenRevise: openReviseDrawer,
    onCloseDrawer: closeDrawer,
    onNotify,
  });

  const counts = useMemo(
    () =>
      computeClearanceLotCounts(
        catalog.lots,
        catalog.lotNowMs,
        effectiveLotState,
      ),
    [catalog.lots, catalog.lotNowMs],
  );

  const inventorySummary = useMemo(
    () => computeClearanceInventorySummary(catalog.lots, canReadInventory),
    [catalog.lots, canReadInventory],
  );

  const filtered = useMemo(
    () =>
      filterClearanceLots(catalog.lots, filters, {
        nowMs: catalog.lotNowMs,
        categoryNameMap: reference.categoryNameMap,
        supplierNameMap: reference.supplierNameMap,
        resolveState: effectiveLotState,
      }),
    [
      catalog.lots,
      filters,
      catalog.lotNowMs,
      reference.categoryNameMap,
      reference.supplierNameMap,
    ],
  );

  const handleSelectTab = useCallback((tab: LotTab) => {
    setFilters((prev) => ({ ...prev, tab }));
  }, []);

  const handleQueryChange = useCallback((query: string) => {
    setFilters((prev) => ({ ...prev, query }));
  }, []);

  const handleSaleModeChange = useCallback(
    (saleModeFilter: ClearanceSaleModeFilter) => {
      setFilters((prev) => ({ ...prev, saleModeFilter }));
    },
    [],
  );

  const handleResetFilters = useCallback(() => {
    setFilters((prev) => ({ ...prev, query: "", saleModeFilter: "ALL" }));
  }, []);

  const editingLot = drawer.kind === "revise" ? drawer.lot : null;

  return (
    <div className="supplier-list-page clearance-lots-page">
      <ClearanceLotsToolbarSection
        loading={catalog.loading}
        canCreate={canCreate}
        isMerchantActive={isMerchantActive}
        canReadInventory={canReadInventory}
        loadError={catalog.loadError}
        counts={counts}
        inventorySummary={inventorySummary}
        filters={filters}
        onReload={() => void catalog.reload()}
        onOpenCreate={openCreateDrawer}
        onSelectTab={handleSelectTab}
        onQueryChange={handleQueryChange}
        onSaleModeChange={handleSaleModeChange}
        onResetFilters={handleResetFilters}
      />

      <ClearanceLotsTableSection
        tab={filters.tab}
        counts={counts}
        lotsCount={catalog.lots.length}
        filtered={filtered}
        lotNowMs={catalog.lotNowMs}
        loading={catalog.loading}
        loadingMore={catalog.loadingMore}
        loadError={catalog.loadError}
        nextCursor={catalog.nextCursor}
        canReadInventory={canReadInventory}
        canEdit={canEdit}
        busyLotId={actions.busyLotId}
        categoryNameMap={reference.categoryNameMap}
        supplierNameMap={reference.supplierNameMap}
        onTabChange={handleSelectTab}
        onReload={() => void catalog.reload()}
        onLoadMore={() => void catalog.handleLoadMore()}
        onEditLot={openReviseDrawer}
        onSuspendLot={(lot) => void actions.handleSuspend(lot, false)}
        onResubmitLot={(lot) => void actions.handleResubmit(lot)}
      />

      {drawer.kind === "create" && (
        <ClearanceCreateDrawer
          merchantId={effectiveMerchantId}
          categoryOptions={reference.categoryOptions}
          approvedCategories={reference.approvedCategories}
          suppliers={reference.suppliers}
          canCreate={canCreate && isMerchantActive}
          onClose={closeDrawer}
          onCreated={async () => {
            closeDrawer();
            await catalog.reload();
            await onRefreshProducts?.();
            onNotify("清仓批次已发布并提交平台审核", "success");
          }}
        />
      )}

      {editingLot && (
        <ClearanceReviseDrawer
          lot={editingLot}
          suppliers={reference.suppliers}
          canEdit={canEdit}
          canReadInventory={canReadInventory}
          onRestock={
            api.isLive() && isMerchantActive && canAdjustInventory
              ? (quantity, reason) =>
                  actions.handleRestock(editingLot, quantity, reason)
              : undefined
          }
          onClose={closeDrawer}
          onResubmit={async () => {
            await actions.handleResubmit(editingLot);
            closeDrawer();
          }}
          onRevised={async (autoSuspended) => {
            closeDrawer();
            await catalog.reload();
            await onRefreshProducts?.();
            onNotify(
              autoSuspended
                ? "已自动下架并保存清仓批次修改，重新进入平台审核"
                : "清仓批次已修订并重新提交平台审核",
              "success",
            );
          }}
        />
      )}
    </div>
  );
}
