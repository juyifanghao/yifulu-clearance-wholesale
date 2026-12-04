import { formatShanghaiDate } from "../domain/dateTime";
import type {
  AuditLogItem,
  CategoryOption,
  PiiEncryptionStatusInfo,
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  SupplierReconciliationReport,
  WechatShippingSyncItem,
} from "../types";
import type {
  CommandResponsesCategory,
  ReadResponsesAuditEntry,
  ReadResponsesTrackingResult,
} from "../generated/contracts";
import {
  type Page,
  type QueryOptions,
  configuredBase,
  getAuthToken,
  request,
} from "./apiCore";
import { mapAuditLogItem, text } from "./apiMappers";

export interface FinanceViewRowMap {
  payments: PlatformPaymentItem;
  vouchers: PlatformVoucherItem;
  refunds: PlatformRefundItem;
  reconciliation: PlatformReconciliationItem;
  invoices: PlatformInvoiceItem;
  wechatShipping: WechatShippingSyncItem;
}

export type FinanceViewKey = keyof FinanceViewRowMap;

export const FINANCE_ENRICHED_VIEWS: ReadonlySet<FinanceViewKey> = new Set([
  "payments",
  "vouchers",
  "refunds",
  "reconciliation",
  "invoices",
]);

interface PlatformOpsReadSelf {
  query: <T = unknown>(
    view: string,
    scope?: "platform" | "merchant" | "supplier" | "buyer",
    merchantId?: string,
    state?: string,
    supplierId?: string,
    options?: QueryOptions,
  ) => Promise<Page<T>>;
  loadCategories: (scene?: string) => Promise<CategoryOption[]>;
  loadAuditLogsPage: (cursor?: string) => Promise<Page<AuditLogItem>>;
}

export const platformOpsReadMethods = {
  async loadAllPlatformCategories(
    this: PlatformOpsReadSelf,
  ): Promise<CategoryOption[]> {
    const [publicItems, persistedPage] = await Promise.all([
      this.loadCategories().catch(() => [] as CategoryOption[]),
      this.query<CommandResponsesCategory>("categories", "platform").catch(
        () => ({ items: [] }),
      ),
    ]);
    const byCode = new Map<string, CategoryOption>();
    for (const item of publicItems) {
      byCode.set(item.code, {
        code: item.code,
        name: item.name,
        parentCode: item.parentCode ?? "",
        scenes: Array.isArray(item.scenes)
          ? item.scenes
          : ["CLEARANCE", "WHOLESALE"],
        sortOrder: Number(item.sortOrder ?? 10),
        enabled: item.enabled !== false,
        version: Number(item.version ?? 0),
      });
    }
    for (const raw of persistedPage.items) {
      const code = text(raw.code);
      if (!code) continue;
      byCode.set(code, {
        code,
        name: text(raw.name, code),
        parentCode: text(raw.parentCode, ""),
        scenes: Array.isArray(raw.scenes)
          ? (raw.scenes as CategoryOption["scenes"])
          : [],
        sortOrder: Number(raw.sortOrder ?? 10),
        enabled: Boolean(raw.enabled),
        version: Number(raw.version ?? 0),
      });
    }
    return Array.from(byCode.values()).sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.code.localeCompare(b.code),
    );
  },
  async loadPiiEncryptionStatus(): Promise<PiiEncryptionStatusInfo> {
    return request<PiiEncryptionStatusInfo>("/api/admin/pii-encryption-status");
  },
  async loadSupplierReconciliation(
    merchantId?: string,
    supplierId?: string,
  ): Promise<SupplierReconciliationReport> {
    const params = new URLSearchParams({ format: "json" });
    if (merchantId) params.set("merchantId", merchantId);
    if (supplierId) params.set("supplierId", supplierId);
    return request<SupplierReconciliationReport>(
      `/api/reports/supplier-reconciliation?${params.toString()}`,
    );
  },
  async downloadSupplierReconciliationCsv(
    merchantId?: string,
    supplierId?: string,
  ): Promise<void> {
    const params = new URLSearchParams({ format: "csv" });
    if (merchantId) params.set("merchantId", merchantId);
    if (supplierId) params.set("supplierId", supplierId);
    const headers = new Headers();
    const activeToken = getAuthToken();
    if (activeToken) headers.set("Authorization", `Bearer ${activeToken}`);
    const response = await fetch(
      `${configuredBase}/api/reports/supplier-reconciliation?${params.toString()}`,
      { headers, credentials: "include" },
    );
    if (!response.ok) {
      throw new Error(`对账 CSV 导出失败（${response.status}）`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `supplier-reconciliation-${formatShanghaiDate()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  async loadShipmentTracking(
    shipmentId: string,
  ): Promise<ReadResponsesTrackingResult> {
    return request<ReadResponsesTrackingResult>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/tracking`,
    );
  },
  async loadFinanceViewPage<V extends FinanceViewKey>(
    this: PlatformOpsReadSelf,
    view: V,
    options?: { cursor?: string; state?: string; orderId?: string },
  ): Promise<Page<FinanceViewRowMap[V]>> {
    const page = await this.query<FinanceViewRowMap[V]>(
      view,
      "platform",
      undefined,
      options?.state,
      undefined,
      {
        cursor: options?.cursor,
        orderId: options?.orderId,
        enrich: FINANCE_ENRICHED_VIEWS.has(view),
      },
    );
    return { items: page.items, nextCursor: page.nextCursor ?? null };
  },
  async loadAuditLogsPage(
    this: PlatformOpsReadSelf,
    cursor?: string,
  ): Promise<Page<AuditLogItem>> {
    const page = await this.query<ReadResponsesAuditEntry>(
      "audit",
      "platform",
      undefined,
      undefined,
      undefined,
      { cursor },
    );
    return {
      items: page.items.map(mapAuditLogItem),
      nextCursor: page.nextCursor ?? null,
    };
  },
  async loadAuditLogs(
    this: PlatformOpsReadSelf,
    cursor?: string,
  ): Promise<AuditLogItem[]> {
    const page = await this.loadAuditLogsPage(cursor);
    return page.items;
  },
};
