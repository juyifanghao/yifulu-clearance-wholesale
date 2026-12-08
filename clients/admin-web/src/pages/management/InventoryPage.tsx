import { useState } from "react";
import { Icon, PageTitle } from "../../components/ui";
import {
  ANONYMOUS_ACCESS,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { api } from "../../services/api";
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

/** 库存与预警管理主页面（瘦入口协调组件） */
export function InventoryPage({
  products,
  access = ANONYMOUS_ACCESS,
  hasMoreProducts = false,
  loadingMoreProducts = false,
  onLoadMoreProducts,
  onProductUpdated,
  onNotify,
}: {
  products: Product[];
  merchantId?: string;
  access?: AccessContext;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [modeTab, setModeTab] = useState<InventoryModeTab>("all");
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");

  const actions = useInventoryPageActions({
    onProductUpdated,
    onNotify,
  });

  const canAdjust = hasPermission(access, "merchant.inventory.adjust");
  const warningLine = resolveInventoryWarningLine(api.isLive());
  const visible = filterInventoryProducts(products, {
    modeTab,
    query,
    stockFilter,
    warningLine,
  });
  const kpi = buildInventoryKpiSummary({
    products,
    modeTab,
    warningLine,
    hasMoreProducts,
  });

  return (
    <div className="list-page">
      <PageTitle title="库存与预警管理" />
      {kpi.partialNotice && (
        <div className="section-tip tip-orange section-tip-bar" role="status">
          <div className="section-tip-body">
            <Icon name="alert" size={16} />
            <span>{kpi.partialNotice}</span>
          </div>
          {onLoadMoreProducts && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreProducts}
              onClick={onLoadMoreProducts}
            >
              {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
            </button>
          )}
        </div>
      )}
      <div className="inventory-cards">
        <div>
          <span>可售库存总量</span>
          <b>
            {kpi.allRestricted ? "—" : kpi.availableStock.toLocaleString()}
          </b>
          {kpi.availableStockNote && <small>{kpi.availableStockNote}</small>}
        </div>
        <div>
          <span>低库存预警</span>
          <b
            className={
              !kpi.allRestricted && kpi.lowStockWarnings > 0
                ? "warn-text"
                : undefined
            }
          >
            {kpi.allRestricted ? "—" : kpi.lowStockWarnings}
          </b>
          <small>{kpi.lowStockNote}</small>
        </div>
        <div>
          <span>{kpi.managedCountTitle}</span>
          <b>{kpi.managedCountDisplay}</b>
          <small>{kpi.managedCountNote}</small>
        </div>
        <div>
          <span>累计已售</span>
          <b>{kpi.allRestricted ? "—" : kpi.totalSold.toLocaleString()}</b>
          {kpi.totalSoldNote && <small>{kpi.totalSoldNote}</small>}
        </div>
      </div>

      <InventoryTableSection
        visible={visible}
        kpi={kpi}
        modeTab={modeTab}
        query={query}
        stockFilter={stockFilter}
        warningLine={warningLine}
        canAdjust={canAdjust}
        hasMoreProducts={hasMoreProducts}
        loadingMoreProducts={loadingMoreProducts}
        onModeTabChange={setModeTab}
        onQueryChange={setQuery}
        onStockFilterChange={setStockFilter}
        onLoadMoreProducts={onLoadMoreProducts}
        onOpenAdjustModal={actions.openAdjustModal}
      />

      <InventoryAdjustModal
        adjustTarget={actions.adjustTarget}
        adjustDir={actions.adjustDir}
        adjustQty={actions.adjustQty}
        adjustReason={actions.adjustReason}
        adjustBusy={actions.adjustBusy}
        adjustError={actions.adjustError}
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
