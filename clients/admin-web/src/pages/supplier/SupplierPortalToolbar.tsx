import type { ReactNode } from "react";
import { Icon, QueryErrorBanner } from "../../components/ui";
import type {
  FulfillmentDispatchItem,
  SupplierShipmentItem,
  Workspace,
} from "../../types";
import type { QueryErrorInfo } from "../../utils/useRequestEpoch";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTabs,
} from "../merchant/shared";
import type { DispatchFilter, PortalViewState } from "./supplierPortalModel";

export function SupplierPortalHeader({
  currentSupplierName,
  suppliers,
  selectedSupplierId,
  availableWorkspaces,
  marketLink,
  onSelectSupplier,
  onWorkspaceChange,
  onLogout,
}: {
  currentSupplierName?: string;
  suppliers: Array<{ id: string; name: string }>;
  selectedSupplierId: string;
  availableWorkspaces: Workspace[];
  marketLink: ReactNode;
  onSelectSupplier: (supplierId: string) => void;
  onWorkspaceChange: (workspace: Workspace) => void;
  onLogout?: () => void;
}) {
  return (
    <header className="supplier-portal-header">
      <div className="supplier-portal-brand">
        <span className="supplier-portal-logo">易</span>
        <div>
          <b>易富路 · 代发门户</b>
          <small>{currentSupplierName ?? "源头厂家协同打单"}</small>
        </div>
      </div>
      <div className="supplier-portal-actions">
        {marketLink}
        {suppliers.length > 1 && (
          <select
            className="portal-header-select"
            value={selectedSupplierId}
            onChange={(e) => onSelectSupplier(e.target.value)}
            aria-label="选择代发供应商"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {availableWorkspaces.length > 1 && (
          <select
            className="portal-header-select"
            value="supplier"
            onChange={(e) => onWorkspaceChange(e.target.value as Workspace)}
            aria-label="切换工作空间"
          >
            <option value="supplier">代发门户</option>
            {availableWorkspaces.includes("platform") && (
              <option value="platform">平台管理端</option>
            )}
            {availableWorkspaces.includes("merchant") && (
              <option value="merchant">商家工作台</option>
            )}
          </select>
        )}
        {onLogout && (
          <button
            type="button"
            className="supplier-outline-button"
            onClick={onLogout}
          >
            <Icon name="logout" size={15} />
            退出登录
          </button>
        )}
      </div>
    </header>
  );
}

export function SupplierPortalToolbar({
  loading,
  loadError,
  dispatches,
  shipments,
  pendingCount,
  partialCount,
  shippedDispatchCount,
  view,
  onExportCsv,
  onRefresh,
  onPatchView,
}: {
  loading: boolean;
  loadError: QueryErrorInfo | null;
  dispatches: FulfillmentDispatchItem[];
  shipments: SupplierShipmentItem[];
  pendingCount: number;
  partialCount: number;
  shippedDispatchCount: number;
  view: PortalViewState;
  onExportCsv: () => void;
  onRefresh: () => void;
  onPatchView: (patch: Partial<PortalViewState>) => void;
}) {
  const unavailableMetrics =
    Boolean(loadError) || (loading && dispatches.length === 0);

  return (
    <>
      <SupplierPageHeading
        title="待发派单"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={loading || Boolean(loadError) || dispatches.length === 0}
              onClick={onExportCsv}
            >
              <Icon name="download" size={15} />
              导出发货对账单 CSV
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={loading}
              onClick={onRefresh}
            >
              <Icon name="refresh" size={15} />
              {loading ? "同步中…" : "刷新派单"}
            </button>
          </>
        }
      />

      {loadError && (
        <QueryErrorBanner
          error={loadError}
          onRetry={onRefresh}
          title="代发门户数据加载失败"
        />
      )}

      <SupplierKpiStrip
        className="portal-kpis"
        items={[
          {
            label: "待发货派单",
            value: unavailableMetrics ? "—" : pendingCount,
            dot: loadError
              ? "red"
              : !unavailableMetrics && pendingCount > 0
                ? "orange"
                : "gray",
            helper: loadError ? "数据同步失败" : undefined,
            active:
              view.tab === "dispatches" && view.dispatchFilter === "PENDING",
            onClick: () =>
              onPatchView({
                tab: "dispatches",
                dispatchFilter:
                  view.dispatchFilter === "PENDING" ? "ALL" : "PENDING",
              }),
          },
          {
            label: "部分发货",
            value: unavailableMetrics ? "—" : partialCount,
            dot: "blue",
            active:
              view.tab === "dispatches" && view.dispatchFilter === "PARTIAL",
            onClick: () =>
              onPatchView({
                tab: "dispatches",
                dispatchFilter:
                  view.dispatchFilter === "PARTIAL" ? "ALL" : "PARTIAL",
              }),
          },
          {
            label: "已发完派单",
            value: unavailableMetrics ? "—" : shippedDispatchCount,
            dot: "green",
            active:
              view.tab === "dispatches" && view.dispatchFilter === "SHIPPED",
            onClick: () =>
              onPatchView({
                tab: "dispatches",
                dispatchFilter:
                  view.dispatchFilter === "SHIPPED" ? "ALL" : "SHIPPED",
              }),
          },
          {
            label: "累计包裹数",
            value: unavailableMetrics ? "—" : shipments.length,
            dot: "blue",
            active: view.tab === "shipments",
            onClick: () => onPatchView({ tab: "shipments" }),
          },
        ]}
      />
    </>
  );
}

export function SupplierPortalFilterHeader({
  view,
  loadError,
  dispatchCount,
  shipmentCount,
  onPatchView,
}: {
  view: PortalViewState;
  loadError: QueryErrorInfo | null;
  dispatchCount: number;
  shipmentCount: number;
  onPatchView: (patch: Partial<PortalViewState>) => void;
}) {
  return (
    <>
      <SupplierTabs
        value={view.tab}
        onChange={(nextTab) => onPatchView({ tab: nextTab })}
        items={[
          {
            value: "dispatches",
            label: "代发派单",
            count: loadError ? undefined : dispatchCount,
          },
          {
            value: "shipments",
            label: "已发包裹",
            count: loadError ? undefined : shipmentCount,
          },
        ]}
      />

      <div className="shipping-filter-row">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={view.query}
            onChange={(e) => onPatchView({ query: e.target.value })}
            placeholder={
              view.tab === "dispatches"
                ? "搜索派单号 / 订单号 / 收件人 / 商品 / 厂家货号"
                : "搜索包裹号 / 订单号 / 快递公司 / 运单号"
            }
            aria-label="搜索代发记录"
          />
        </label>
        {view.tab === "dispatches" && (
          <select
            value={view.dispatchFilter}
            onChange={(e) =>
              onPatchView({
                dispatchFilter: e.target.value as DispatchFilter,
              })
            }
            aria-label="筛选派单状态"
          >
            <option value="ALL">全部派单状态</option>
            <option value="PENDING">待发货</option>
            <option value="PARTIAL">部分发货</option>
            <option value="SHIPPED">已发完</option>
            <option value="CANCELLED">已取消（退款）</option>
          </select>
        )}
        {(view.query || view.dispatchFilter !== "ALL") && (
          <button
            type="button"
            className="supplier-outline-button"
            onClick={() => onPatchView({ query: "", dispatchFilter: "ALL" })}
          >
            重置筛选
          </button>
        )}
      </div>
    </>
  );
}
