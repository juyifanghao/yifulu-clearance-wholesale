import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AccessContext, ANONYMOUS_ACCESS, hasAnyPermission, hasPermission } from "../../domain/accessControl";
import { Icon, QueryErrorBanner } from "../../components/ui";
import { api } from "../../services/api";
import type {
  FulfillmentDispatchItem,
  SupplierItem,
  SupplierReconciliationReport,
  ToastMessage,
} from "../../types";
import { classifyQueryError, useRequestEpoch, type QueryErrorInfo } from "../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "./merchantApi";
import { loadMerchantDispatchesPage, loadMerchantSuppliers } from "./api/merchantSupplierApi";
import { SupplierKpiStrip, SupplierPageHeading, SupplierTableSkeleton, SupplierTabs } from "./shared";
import { type IssuedSupplierKeyInfo, SupplierApiKeyModal } from "./suppliers/SupplierApiKeyModal";
import { SupplierDirectoryTab } from "./suppliers/SupplierDirectoryTab";
import { SupplierFormDrawer } from "./suppliers/SupplierFormDrawer";
import { SupplierDispatchesTab, SupplierReconciliationTab } from "./suppliers/SupplierFulfillmentTabs";
import { SupplierMembersDrawer } from "./suppliers/SupplierMembersDrawer";
import { SupplierStateDrawer } from "./suppliers/SupplierStateDrawer";
import {
  type SuppliersTab,
  buildSupplierKpiItems,
  exportOfflineReconciliationCsv,
  filterDispatches,
  filterSuppliers,
} from "./suppliers/supplierHelpers";

interface SuppliersFeedState {
  loading: boolean;
  loadError: QueryErrorInfo | null;
  suppliers: SupplierItem[];
  dispatches: FulfillmentDispatchItem[];
  dispatchesNextCursor: string | null;
  loadingMoreDispatches: boolean;
  report: SupplierReconciliationReport | null;
}

type ActiveSupplierOverlay =
  | { kind: "edit"; mode: "create" | "edit"; item?: SupplierItem }
  | { kind: "members"; item: SupplierItem }
  | { kind: "state"; item: SupplierItem; nextState: "ACTIVE" | "DISABLED" }
  | { kind: "issuedKey"; info: IssuedSupplierKeyInfo }
  | null;

export function SuppliersPage({
  merchantId,
  access = ANONYMOUS_ACCESS,
  onNotify,
}: {
  merchantId?: string;
  access?: AccessContext;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<SuppliersTab>("suppliers");
  const [query, setQuery] = useState("");
  const [filterSupplierId, setFilterSupplierId] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);
  const [keyOpBusy, setKeyOpBusy] = useState(false);
  const [overlay, setOverlay] = useState<ActiveSupplierOverlay>(null);
  const [feed, setFeed] = useState<SuppliersFeedState>(() => ({
    loading: Boolean(api.isLive()),
    loadError: null,
    suppliers: [],
    dispatches: [],
    dispatchesNextCursor: null,
    loadingMoreDispatches: false,
    report: null,
  }));

  const effectiveMerchantId = merchantId || "m-001";
  const canManageSuppliers = hasPermission(access, "merchant.staff.manage");
  const canReadDispatches = hasAnyPermission(access, ["merchant.order.read", "merchant.order.ship"]);
  const { nextEpoch, isCurrent } = useRequestEpoch(
    `${effectiveMerchantId}:${filterSupplierId}`,
  );
  const loadingMoreRef = useRef(false);
  const csvBusyRef = useRef(false);
  const keyOpBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const merchantRef = useRef(effectiveMerchantId);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    merchantRef.current = effectiveMerchantId;
    loadingMoreRef.current = false;
    keyOpBusyRef.current = false;
    setKeyOpBusy(false);
    setFeed({ loading: Boolean(api.isLive()), loadError: null, suppliers: [], dispatches: [], dispatchesNextCursor: null, loadingMoreDispatches: false, report: null });
    setFilterSupplierId("");
    setOverlay(null);
  }, [effectiveMerchantId]);

  useEffect(() => { loadingMoreRef.current = false; }, [filterSupplierId]);

  const supplierNames = useMemo(
    () => new Map(feed.suppliers.map((item) => [item.id, item.name])),
    [feed.suppliers],
  );

  const loadAll = useCallback(async () => {
    const { epoch, signal } = nextEpoch();
    if (!api.isLive()) {
      const mockSups = await loadMerchantSuppliers(effectiveMerchantId, signal);
      if (!isCurrent(epoch)) return;
      setFeed((prev) => ({ ...prev, suppliers: mockSups, loading: false }));
      return;
    }
    if (!merchantId) {
      setFeed((prev) => ({ ...prev, loading: false }));
      return;
    }
    setFeed((prev) => ({
      ...prev,
      loading: true,
      loadingMoreDispatches: false,
      loadError: null,
    }));
    loadingMoreRef.current = false;
    try {
      const [supItems, dispPage, reconReport] = await Promise.all([
        loadMerchantSuppliers(merchantId, signal),
        canReadDispatches
          ? loadMerchantDispatchesPage(merchantId, { supplierId: filterSupplierId || undefined, signal })
          : Promise.resolve({ items: [] as FulfillmentDispatchItem[], nextCursor: null }),
        canReadDispatches
          ? api.loadSupplierReconciliation(merchantId, filterSupplierId || undefined)
          : Promise.resolve(null),
      ]);
      if (!isCurrent(epoch)) return;
      setFeed((prev) => ({
        ...prev,
        suppliers: supItems,
        dispatches: dispPage.items,
        dispatchesNextCursor: dispPage.nextCursor,
        report: reconReport,
        loadError: null,
      }));
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setFeed((prev) => ({
        ...prev,
        loadError: classifyQueryError(cause, "读取代发供应商与对账数据失败，请重试"),
      }));
    } finally {
      if (isCurrent(epoch)) setFeed((prev) => ({ ...prev, loading: false }));
    }
  }, [canReadDispatches, effectiveMerchantId, filterSupplierId, merchantId, nextEpoch, isCurrent]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleLoadMoreDispatches = async () => {
    if (
      loadingMoreRef.current ||
      feed.loading ||
      !feed.dispatchesNextCursor ||
      feed.loadingMoreDispatches ||
      !merchantId
    ) {
      return;
    }
    const activeMerchant = merchantId;
    const cursor = feed.dispatchesNextCursor;
    const { epoch, signal } = nextEpoch();
    loadingMoreRef.current = true;
    setFeed((prev) => ({ ...prev, loadingMoreDispatches: true }));
    try {
      const next = await loadMerchantDispatchesPage(activeMerchant, {
        supplierId: filterSupplierId || undefined,
        cursor,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setFeed((prev) => {
        const seen = new Set(prev.dispatches.map((d) => d.id));
        return {
          ...prev,
          dispatches: [
            ...prev.dispatches,
            ...next.items.filter((d) => !seen.has(d.id)),
          ],
          dispatchesNextCursor: next.nextCursor,
        };
      });
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      onNotify(formatMerchantError(cause, "加载更多代发派单失败"), "warning");
    } finally {
      if (isCurrent(epoch)) {
        loadingMoreRef.current = false;
        setFeed((prev) => ({ ...prev, loadingMoreDispatches: false }));
      }
    }
  };

  const handleDownloadCsv = async () => {
    if (csvBusyRef.current || (!merchantId && api.isLive())) return;
    csvBusyRef.current = true;
    setCsvBusy(true);
    try {
      if (api.isLive() && merchantId) {
        await api.downloadSupplierReconciliationCsv(
          merchantId,
          filterSupplierId || undefined,
        );
      } else {
        exportOfflineReconciliationCsv(feed.report, feed.suppliers);
      }
      if (mountedRef.current) {
        onNotify("供应商代发对账单 CSV 已开始下载", "success");
      }
    } catch (cause) {
      if (mountedRef.current) {
        onNotify(formatMerchantError(cause, "导出对账 CSV 失败"), "warning");
      }
    } finally {
      csvBusyRef.current = false;
      if (mountedRef.current) setCsvBusy(false);
    }
  };

  const updateMockSuppliers = (
    updater: (prev: SupplierItem[]) => SupplierItem[],
  ) => {
    setFeed((prev) => ({ ...prev, suppliers: updater(prev.suppliers) }));
  };

  const pendingDispatchCount = feed.dispatches.filter(
    (d) =>
      d.state === "PENDING" || d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL",
  ).length;
  const filteredSuppliers = filterSuppliers(feed.suppliers, query);
  const filteredDispatches = filterDispatches(feed.dispatches, filterSupplierId, query, supplierNames);
  const kpiItems = buildSupplierKpiItems({
    hasError: Boolean(feed.loadError),
    suppliers: feed.suppliers,
    dispatchesCount: feed.dispatches.length,
    pendingDispatchCount,
    report: feed.report,
    tab,
    onSelectTab: setTab,
  });

  return (
    <div className="supplier-list-page suppliers-manage-page">
      <SupplierPageHeading
        title="代发供应商与对账"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={feed.loading}
              onClick={() => void loadAll()}
            >
              <Icon name="refresh" size={15} />
              {feed.loading ? "同步中…" : "刷新"}
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canManageSuppliers}
              title={canManageSuppliers ? undefined : "需商家成员管理权限"}
              onClick={() => setOverlay({ kind: "edit", mode: "create" })}
            >
              <Icon name="plus" size={16} />
              新增代发供应商
            </button>
          </>
        }
      />

      {feed.loadError && (
        <QueryErrorBanner
          error={feed.loadError}
          onRetry={() => void loadAll()}
          title="代发供应商与对账数据加载失败"
        />
      )}

      <SupplierKpiStrip className="suppliers-kpis" items={kpiItems} />

      <section className="supplier-table-card">
        <SupplierTabs
          value={tab}
          onChange={setTab}
          items={[
            { value: "suppliers", label: "代发供应商", count: feed.loadError ? undefined : feed.suppliers.length },
            { value: "dispatches", label: "代发派单", count: feed.loadError ? undefined : feed.dispatches.length },
            { value: "reconciliation", label: "代发对账单", count: feed.loadError ? undefined : (feed.report?.rows.length ?? 0) },
          ]}
        />

        <div className="shipping-filter-row">
          <label className="supplier-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === "suppliers"
                  ? "搜索供应商名称 / 联系人 / 电话"
                  : "搜索派单号 / 订单号 / 收件人 / 商品"
              }
              aria-label="搜索代发数据"
            />
          </label>
          {(tab === "dispatches" || tab === "reconciliation") && (
            <select
              value={filterSupplierId}
              onChange={(e) => setFilterSupplierId(e.target.value)}
              aria-label="按供应商筛选"
            >
              <option value="">全部代发供应商</option>
              {feed.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {tab === "reconciliation" && (
            <button
              type="button"
              className="supplier-primary-button"
              disabled={csvBusy || feed.loading || Boolean(feed.loadError) || !canReadDispatches}
              onClick={() => void handleDownloadCsv()}
            >
              <Icon name="download" size={15} />
              {csvBusy ? "导出中…" : "导出对账 CSV"}
            </button>
          )}
        </div>

        {feed.loading ? (
          <SupplierTableSkeleton rows={5} />
        ) : feed.loadError ? (
          <div className="supplier-card-error-pad">
            <QueryErrorBanner
              error={feed.loadError}
              onRetry={() => void loadAll()}
              title="列表数据加载失败"
            />
          </div>
        ) : tab === "suppliers" ? (
          <SupplierDirectoryTab
            key={effectiveMerchantId}
            effectiveMerchantId={effectiveMerchantId}
            keyOpBusy={keyOpBusy}
            keyOpBusyRef={keyOpBusyRef}
            onKeyOpBusyChange={(v) => { if (mountedRef.current) setKeyOpBusy(v); }}
            isPageActive={(mId) => mountedRef.current && merchantRef.current === mId}
            suppliers={filteredSuppliers}
            canManageSuppliers={canManageSuppliers}
            onEdit={(item) => setOverlay({ kind: "edit", mode: "edit", item })}
            onManageMembers={(item) => setOverlay({ kind: "members", item })}
            onToggleState={(item) =>
              setOverlay({
                kind: "state",
                item,
                nextState: item.state === "ACTIVE" ? "DISABLED" : "ACTIVE",
              })
            }
            onKeyIssued={(info) => setOverlay({ kind: "issuedKey", info })}
            onLiveMutated={loadAll}
            onMockMutated={updateMockSuppliers}
            onNotify={onNotify}
          />
        ) : tab === "dispatches" ? (
          <SupplierDispatchesTab
            dispatches={filteredDispatches}
            totalLoadedCount={feed.dispatches.length}
            supplierNames={supplierNames}
            nextCursor={feed.dispatchesNextCursor}
            loadingMore={feed.loadingMoreDispatches}
            onLoadMore={handleLoadMoreDispatches}
          />
        ) : (
          <SupplierReconciliationTab report={feed.report} />
        )}
      </section>

      {overlay?.kind === "edit" && (
        <SupplierFormDrawer
          key={`${overlay.mode}-${overlay.item?.id ?? "new"}`}
          mode={overlay.mode}
          item={overlay.item}
          merchantId={merchantId}
          effectiveMerchantId={effectiveMerchantId}
          onLiveSaved={loadAll}
          onMockCreated={(item) => updateMockSuppliers((prev) => [item, ...prev])}
          onMockUpdated={(id, patch) =>
            updateMockSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
          }
          onNotify={onNotify}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "members" && (
        <SupplierMembersDrawer
          key={overlay.item.id}
          supplier={overlay.item}
          onLiveSaved={loadAll}
          onMockUpdated={(id, memberUserIds) =>
            updateMockSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, memberUserIds } : s)))
          }
          onNotify={onNotify}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "state" && (
        <SupplierStateDrawer
          key={`${overlay.item.id}-${overlay.nextState}`}
          item={overlay.item}
          nextState={overlay.nextState}
          onLiveSaved={loadAll}
          onMockUpdated={(id, state) =>
            updateMockSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, state } : s)))
          }
          onNotify={onNotify}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "issuedKey" && (
        <SupplierApiKeyModal
          key={overlay.info.apiKey}
          issuedKey={overlay.info}
          onNotify={onNotify}
          onClose={() => setOverlay(null)}
        />
      )}
    </div>
  );
}
