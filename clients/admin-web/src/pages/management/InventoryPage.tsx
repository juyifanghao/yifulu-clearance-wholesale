import { useMemo, useState } from "react";
import { Alert, Button, Card, Statistic } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  resolveMerchantActionPolicy,
  type AccessContext,
} from "../../domain/accessControl";
import {
  isClearanceSceneEnabled,
  isWholesaleSceneEnabled,
} from "../../domain/navigation";
import type { MarketScene } from "../../generated/contracts";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { usePlatformInventoryQuery } from "../../queries/platform/platformCatalogQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type { Product, ToastMessage } from "../../types";
import { InventoryAdjustModal } from "./inventory/InventoryAdjustModal";
import {
  buildInventoryKpiSummary,
  filterInventoryProducts,
  resolveInventoryWarningLine,
  type InventoryModeTab,
} from "./inventory/inventoryPageModel";
import { InventoryTableSection } from "./inventory/InventoryTableSection";
import { useInventoryPageActions } from "./inventory/useInventoryPageActions";

/** 库存与预警管理主页面（Ant Design v6 + TanStack Query 自主订阅 / 商家端 props 兼容） */
export function InventoryPage({
  products: propProducts,
  merchantId,
  merchantState,
  liveUserId,
  access = ANONYMOUS_ACCESS,
  enabledScenes,
  hasMoreProducts: propHasMore,
  loadingMoreProducts: propLoadingMore,
  onLoadMoreProducts,
  onProductUpdated,
  onNotify,
}: {
  products?: Product[];
  merchantId?: string;
  merchantState?: string;
  liveUserId?: string;
  access?: AccessContext;
  enabledScenes?: readonly MarketScene[];
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [modeTab, setModeTab] = useState<InventoryModeTab>("all");
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");

  const wholesaleEnabled = isWholesaleSceneEnabled(enabledScenes);
  const clearanceEnabled = isClearanceSceneEnabled(enabledScenes);
  const effectiveModeTab: InventoryModeTab =
    !clearanceEnabled && modeTab === "clearance"
      ? "all"
      : !wholesaleEnabled && modeTab === "wholesale"
        ? "all"
        : modeTab;

  const isAutonomous = propProducts === undefined;
  const scope: "platform" | "merchant" = merchantId ? "merchant" : "platform";
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReadInventory = canReadWorkspaceResource(access, "inventory");

  const inventoryQuery = usePlatformInventoryQuery(liveUserId, {
    enabled: isAutonomous && canReadProducts,
    scope,
    merchantId,
    canReadInventory,
  });

  const rawProducts = useMemo(
    () => propProducts ?? flattenInfinitePages(inventoryQuery.data?.pages),
    [propProducts, inventoryQuery.data?.pages],
  );

  const products = useMemo(() => {
    const activeProducts = rawProducts.filter(
      (item) => item.status !== "ARCHIVED",
    );
    return wholesaleEnabled && clearanceEnabled
      ? activeProducts
      : activeProducts.filter(
          (item) =>
            (item.mode === "wholesale" && wholesaleEnabled) ||
            (item.mode === "clearance" && clearanceEnabled),
        );
  }, [rawProducts, wholesaleEnabled, clearanceEnabled]);

  const actions = useInventoryPageActions({
    liveUserId,
    scope,
    merchantId,
    onProductUpdated,
    onNotify,
  });

  const merchantPolicy = resolveMerchantActionPolicy(access, merchantState);
  const isMerchantActive =
    scope === "merchant" ? merchantPolicy.isMerchantActive : true;
  const canAdjustPermission = hasPermission(
    access,
    "merchant.inventory.adjust",
  );
  const merchantReadOnlyReason =
    scope === "merchant" && !isMerchantActive
      ? "当前店铺未处于营业状态，暂不可调整库存"
      : undefined;
  const warningLine = resolveInventoryWarningLine();

  const hasMoreProducts = isAutonomous
    ? Boolean(inventoryQuery.hasNextPage)
    : Boolean(propHasMore);
  const loadingMoreProducts = isAutonomous
    ? inventoryQuery.isFetchingNextPage
    : Boolean(propLoadingMore);
  const handleLoadMore = isAutonomous
    ? () => void inventoryQuery.fetchNextPage()
    : onLoadMoreProducts;

  const visible = useMemo(
    () =>
      filterInventoryProducts(products, {
        modeTab: effectiveModeTab,
        query,
        stockFilter,
        warningLine,
      }),
    [products, effectiveModeTab, query, stockFilter, warningLine],
  );

  const kpi = useMemo(
    () =>
      buildInventoryKpiSummary({
        products,
        modeTab: effectiveModeTab,
        warningLine,
        hasMoreProducts,
        wholesaleEnabled,
        clearanceEnabled,
      }),
    [
      products,
      effectiveModeTab,
      warningLine,
      hasMoreProducts,
      wholesaleEnabled,
      clearanceEnabled,
    ],
  );

  const loadError =
    isAutonomous &&
    inventoryQuery.error &&
    !isForbiddenQueryError(inventoryQuery.error)
      ? inventoryQuery.error
      : null;
  const isColdLoadError = Boolean(loadError) && rawProducts.length === 0;

  const subtitle =
    wholesaleEnabled && clearanceEnabled
      ? "实时监控双板块商品可售库存水位、低库存预警阈值与盘点调整记录"
      : wholesaleEnabled
        ? "实时监控批发商品可售库存水位、低库存预警阈值与盘点调整记录"
        : "实时监控清仓批次可售库存水位、低库存预警阈值与盘点调整记录";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="m-0 text-xl font-bold text-ink-primary">
          库存与预警管理
        </h1>
        <p className="mt-0.5 mb-0 text-dense text-ink-muted">{subtitle}</p>
      </div>

      {scope === "merchant" && !isMerchantActive && (
        <Alert
          type="warning"
          showIcon
          title="当前店铺未处于营业状态，库存调整操作已暂停，仅支持只读查看。"
        />
      )}

      {Boolean(loadError) && (
        <Alert
          type="error"
          showIcon
          title="库存商品数据读取失败"
          description={
            loadError instanceof Error ? loadError.message : "请稍后重试"
          }
          action={
            <Button size="small" onClick={() => void inventoryQuery.refetch()}>
              重新加载
            </Button>
          }
        />
      )}

      {!isColdLoadError && (
        <>
          {kpi.partialNotice && (
            <Alert
              type="warning"
              showIcon
              title={kpi.partialNotice}
              action={
                handleLoadMore ? (
                  <Button
                    size="small"
                    loading={loadingMoreProducts}
                    onClick={handleLoadMore}
                  >
                    立即加载更多商品
                  </Button>
                ) : undefined
              }
            />
          )}

          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
            <Card size="small" className="border-line shadow-card">
              <Statistic
                title="可售库存总量"
                value={
                  kpi.allRestricted ? "—" : kpi.availableStock.toLocaleString()
                }
              />
              {kpi.availableStockNote && (
                <div className="mt-1 text-caption text-ink-muted">
                  {kpi.availableStockNote}
                </div>
              )}
            </Card>
            <Card size="small" className="border-line shadow-card">
              <Statistic
                title="低库存预警"
                value={kpi.allRestricted ? "—" : kpi.lowStockWarnings}
                styles={{
                  content:
                    !kpi.allRestricted && kpi.lowStockWarnings > 0
                      ? { color: "#d97706" }
                      : undefined,
                }}
              />
              <div className="mt-1 text-caption text-ink-muted">
                {kpi.lowStockNote}
              </div>
            </Card>
            <Card size="small" className="border-line shadow-card">
              <Statistic
                title={kpi.managedCountTitle}
                value={kpi.managedCountDisplay}
              />
              {kpi.managedCountNote && (
                <div className="mt-1 text-caption text-ink-muted">
                  {kpi.managedCountNote}
                </div>
              )}
            </Card>
            <Card size="small" className="border-line shadow-card">
              <Statistic
                title="累计已售"
                value={kpi.allRestricted ? "—" : kpi.totalSold.toLocaleString()}
              />
              {kpi.totalSoldNote && (
                <div className="mt-1 text-caption text-ink-muted">
                  {kpi.totalSoldNote}
                </div>
              )}
            </Card>
          </div>

          <InventoryTableSection
            visible={visible}
            kpi={kpi}
            modeTab={effectiveModeTab}
            query={query}
            stockFilter={stockFilter}
            warningLine={warningLine}
            canAdjust={canAdjustPermission}
            readOnlyReason={merchantReadOnlyReason}
            wholesaleEnabled={wholesaleEnabled}
            clearanceEnabled={clearanceEnabled}
            loading={isAutonomous && inventoryQuery.isPending}
            hasMoreProducts={hasMoreProducts}
            loadingMoreProducts={loadingMoreProducts}
            onModeTabChange={setModeTab}
            onQueryChange={setQuery}
            onStockFilterChange={setStockFilter}
            onLoadMoreProducts={handleLoadMore}
            onOpenAdjustModal={actions.openAdjustModal}
          />
        </>
      )}

      <InventoryAdjustModal
        adjustTarget={actions.adjustTarget}
        adjustDir={actions.adjustDir}
        adjustQty={actions.adjustQty}
        adjustReason={actions.adjustReason}
        adjustBusy={actions.adjustBusy}
        adjustError={actions.adjustError}
        inventoryLoading={actions.liveInventoryLoading}
        previewStock={actions.previewStock}
        isDirty={actions.isDirty}
        onClose={actions.closeAdjustModal}
        onChangeDir={actions.changeAdjustDir}
        onChangeQty={actions.setAdjustQty}
        onChangeReason={actions.setAdjustReason}
        onSubmit={actions.submitAdjustInventory}
      />
    </div>
  );
}
