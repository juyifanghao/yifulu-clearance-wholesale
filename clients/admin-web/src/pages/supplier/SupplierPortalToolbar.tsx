import type { ReactNode } from "react";
import {
  DownloadOutlined,
  LogoutOutlined,
  PrinterOutlined,
  ReloadOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { Alert, Button, Select, Space } from "antd";
import { BRAND_LOGO_SRC } from "../../constants/brandAssets";
import { BRAND } from "../../generated/brand";
import type { FulfillmentDispatchItem, SupplierShipmentItem, Workspace } from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import type { PortalViewState } from "./supplierPortalModel";

const WORKSPACE_LABELS: Readonly<Record<Workspace, string>> = {
  supplier: "代发门户",
  platform: "平台管理端",
  merchant: "商家工作台",
  buyer: "采购商城",
};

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
  const workspaceOptions = (["supplier", "platform", "merchant"] as const).filter(
    (ws) => ws === "supplier" || availableWorkspaces.includes(ws),
  );

  return (
    <header className="supplier-portal-header flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-6 py-3">
      <div className="supplier-portal-brand flex items-center gap-3">
        <span className="supplier-portal-logo inline-flex h-9 w-9 shrink-0 overflow-hidden rounded-lg shadow-xs">
          <img
            src={BRAND_LOGO_SRC}
            alt=""
            width={36}
            height={36}
            decoding="async"
            className="h-full w-full object-cover"
          />
        </span>
        <div>
          <b className="block text-base text-ink-primary">{BRAND.brandName} · 代发门户</b>
          <small className="text-dense text-ink-muted">
            {currentSupplierName ?? "源头厂家协同打单"}
          </small>
        </div>
      </div>

      <Space wrap size={10}>
        {marketLink}
        {suppliers.length > 1 && (
          <Select
            aria-label="选择代发供应商"
            value={selectedSupplierId}
            onChange={onSelectSupplier}
            className="min-w-44"
            options={suppliers.map((s) => ({ label: s.name, value: s.id }))}
          />
        )}
        {workspaceOptions.length > 1 && (
          <Select<Workspace>
            aria-label="切换工作空间"
            value="supplier"
            onChange={onWorkspaceChange}
            className="min-w-36"
            options={workspaceOptions.map((ws) => ({ label: WORKSPACE_LABELS[ws], value: ws }))}
          />
        )}
        {onLogout && (
          <Button icon={<LogoutOutlined />} onClick={onLogout}>
            退出登录
          </Button>
        )}
      </Space>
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
  costExportBusy = false,
  onExportCsv,
  onDownloadCostCsv,
  onOpenBatchImport,
  onPrintPickingSheet,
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
  costExportBusy?: boolean;
  onExportCsv: () => void;
  onDownloadCostCsv?: () => void;
  onOpenBatchImport?: () => void;
  onPrintPickingSheet?: () => void;
  onRefresh: () => void;
  onPatchView: (patch: Partial<PortalViewState>) => void;
}) {
  const unavailable = Boolean(loadError) || (loading && dispatches.length === 0);
  const toggleFilter = (target: "PENDING" | "PARTIAL" | "SHIPPED") =>
    onPatchView({
      tab: "dispatches",
      dispatchFilter: view.dispatchFilter === target ? "ALL" : target,
    });

  const kpis = [
    {
      key: "pending",
      label: "待发货派单",
      value: unavailable ? "—" : pendingCount,
      dot: loadError
        ? "bg-status-danger"
        : !unavailable && pendingCount > 0
          ? "bg-brand-merchant"
          : "bg-ink-placeholder",
      active: view.tab === "dispatches" && view.dispatchFilter === "PENDING",
      onClick: () => toggleFilter("PENDING"),
    },
    {
      key: "partial",
      label: "部分发货",
      value: unavailable ? "—" : partialCount,
      dot: "bg-brand-platform",
      active: view.tab === "dispatches" && view.dispatchFilter === "PARTIAL",
      onClick: () => toggleFilter("PARTIAL"),
    },
    {
      key: "shipped",
      label: "已发完派单",
      value: unavailable ? "—" : shippedDispatchCount,
      dot: "bg-status-success",
      active: view.tab === "dispatches" && view.dispatchFilter === "SHIPPED",
      onClick: () => toggleFilter("SHIPPED"),
    },
    {
      key: "shipments",
      label: "累计包裹数",
      value: unavailable ? "—" : shipments.length,
      dot: "bg-status-info",
      active: view.tab === "shipments",
      onClick: () => onPatchView({ tab: "shipments" }),
    },
  ];

  return (
    <div className="space-y-4 mb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">待发派单</h1>
        </div>
        <Space wrap size={8}>
          {onPrintPickingSheet && (
            <Button
              icon={<PrinterOutlined />}
              disabled={loading || Boolean(loadError) || pendingCount + partialCount === 0}
              onClick={onPrintPickingSheet}
            >
              打印合并拣货单
            </Button>
          )}
          {onOpenBatchImport && (
            <Button
              icon={<UploadOutlined />}
              disabled={loading || Boolean(loadError) || pendingCount + partialCount === 0}
              onClick={onOpenBatchImport}
            >
              批量导入运单
            </Button>
          )}
          {onDownloadCostCsv && (
            <Button
              icon={<DownloadOutlined />}
              loading={costExportBusy}
              disabled={loading || Boolean(loadError)}
              onClick={onDownloadCostCsv}
            >
              下载成本对账单 CSV
            </Button>
          )}
          <Button
            icon={<DownloadOutlined />}
            disabled={loading || Boolean(loadError) || dispatches.length === 0}
            onClick={onExportCsv}
          >
            导出派单明细
          </Button>
          <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={onRefresh}>
            {loading ? "同步中…" : "刷新派单"}
          </Button>
        </Space>
      </div>

      {loadError && (
        <Alert
          type="error"
          showIcon
          title="代发门户数据加载失败"
          description={loadError.message}
          action={<Button size="small" onClick={onRefresh}>重新加载</Button>}
        />
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={card.onClick}
            className={[
              "flex flex-col items-start rounded-xl border bg-surface px-4 py-3 text-left transition cursor-pointer",
              card.active
                ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                : "border-line hover:border-brand-merchant-border",
            ].join(" ")}
          >
            <span className="flex items-center gap-2 text-dense text-ink-muted">
              <i className={`inline-block h-2 w-2 rounded-full ${card.dot}`} />
              {card.label}
            </span>
            <strong className="mt-1 text-2xl font-bold text-ink-primary">{card.value}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}
