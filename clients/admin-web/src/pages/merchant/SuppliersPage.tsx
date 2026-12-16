import { useEffect, useMemo, useRef, useState } from "react";
import {
  DownloadOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Tabs,
} from "antd";
import {
  ANONYMOUS_ACCESS,
  hasAnyPermission,
  hasPermission,
  resolveMerchantActionPolicy,
  type AccessContext,
} from "../../domain/accessControl";
import {
  downloadMerchantSupplierReconciliationCsv,
  flattenInfinitePages,
  formatMerchantClientError,
  useMerchantDispatchesQuery,
  useMerchantSupplierReconciliationQuery,
  useMerchantSuppliersQuery,
} from "../../queries/merchantQueries";
import type { SupplierItem, ToastMessage } from "../../types";
import { classifyQueryError } from "../../utils/queryError";
import {
  type IssuedSupplierKeyInfo,
  SupplierApiKeyModal,
} from "./suppliers/SupplierApiKeyModal";
import { SupplierDirectoryTab } from "./suppliers/SupplierDirectoryTab";
import { SupplierFormDrawer } from "./suppliers/SupplierFormDrawer";
import {
  SupplierDispatchesTab,
  SupplierReconciliationTab,
} from "./suppliers/SupplierFulfillmentTabs";
import { SupplierMembersDrawer } from "./suppliers/SupplierMembersDrawer";
import { SupplierStateDrawer } from "./suppliers/SupplierStateDrawer";
import {
  buildSupplierKpiItems,
  filterDispatches,
  filterSuppliers,
  type SuppliersTab,
} from "./suppliers/supplierHelpers";

type ActiveSupplierOverlay =
  | { kind: "edit"; mode: "create" | "edit"; item?: SupplierItem }
  | { kind: "members"; item: SupplierItem }
  | { kind: "state"; item: SupplierItem; nextState: "ACTIVE" | "DISABLED" }
  | { kind: "issuedKey"; info: IssuedSupplierKeyInfo }
  | null;

export interface SuppliersPageProps {
  liveUserId?: string;
  merchantId?: string;
  merchantState?: string;
  access?: AccessContext;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function SuppliersPage({
  liveUserId,
  merchantId,
  merchantState,
  access = ANONYMOUS_ACCESS,
  onNotify,
}: SuppliersPageProps) {
  const [tab, setTab] = useState<SuppliersTab>("suppliers");
  const [query, setQuery] = useState("");
  const [filterSupplierId, setFilterSupplierId] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);
  const [overlay, setOverlay] = useState<ActiveSupplierOverlay>(null);

  const effectiveMerchantId = merchantId || "";
  const policy = resolveMerchantActionPolicy(access, merchantState);
  const isMerchantActive = policy.isMerchantActive;
  const hasStaffManagePermission = hasPermission(access, "merchant.staff.manage");
  const canManageSuppliers = policy.canManageSuppliers;
  const canRevokeSupplierAccess = policy.canRevokeSupplierAccess;
  const canReadDispatches = hasAnyPermission(access, [
    "merchant.order.read",
    "merchant.order.ship",
  ]);

  const csvBusyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setFilterSupplierId("");
    setOverlay(null);
  }, [effectiveMerchantId]);

  const suppliersQuery = useMerchantSuppliersQuery(
    liveUserId,
    merchantId,
    Boolean(merchantId),
  );
  const dispatchesQuery = useMerchantDispatchesQuery(
    liveUserId,
    merchantId,
    filterSupplierId || undefined,
    Boolean(merchantId && canReadDispatches),
  );
  const reconciliationQuery = useMerchantSupplierReconciliationQuery(
    liveUserId,
    merchantId,
    filterSupplierId || undefined,
    Boolean(merchantId && canReadDispatches),
  );

  const suppliers = useMemo(
    () => suppliersQuery.data ?? [],
    [suppliersQuery.data],
  );
  const dispatches = useMemo(
    () => flattenInfinitePages(dispatchesQuery.data?.pages),
    [dispatchesQuery.data?.pages],
  );
  const report = reconciliationQuery.data ?? null;

  const rawError =
    suppliersQuery.error ??
    (canReadDispatches
      ? (dispatchesQuery.error ?? reconciliationQuery.error)
      : null);
  const loadError = useMemo(
    () =>
      rawError
        ? classifyQueryError(
            rawError,
            "读取代发供应商与对账数据失败，请重试",
          )
        : null,
    [rawError],
  );

  const isLoading =
    Boolean(merchantId) &&
    ((suppliersQuery.isLoading && suppliers.length === 0) ||
      (canReadDispatches &&
        dispatchesQuery.isLoading &&
        dispatches.length === 0));

  const isFetchingAny =
    suppliersQuery.isFetching ||
    dispatchesQuery.isFetching ||
    reconciliationQuery.isFetching;

  const reloadAll = async () => {
    await Promise.all([
      suppliersQuery.refetch(),
      canReadDispatches ? dispatchesQuery.refetch() : Promise.resolve(),
      canReadDispatches ? reconciliationQuery.refetch() : Promise.resolve(),
    ]);
  };

  const supplierNames = useMemo(
    () => new Map(suppliers.map((item) => [item.id, item.name])),
    [suppliers],
  );

  const handleDownloadCsv = async () => {
    if (csvBusyRef.current || !merchantId) return;
    csvBusyRef.current = true;
    setCsvBusy(true);
    try {
      await downloadMerchantSupplierReconciliationCsv(
        merchantId,
        filterSupplierId || undefined,
      );
      if (mountedRef.current) {
        onNotify("供应商代发对账单 CSV 已开始下载", "success");
      }
    } catch (cause) {
      if (mountedRef.current) {
        onNotify(
          formatMerchantClientError(cause, "导出对账 CSV 失败"),
          "warning",
        );
      }
    } finally {
      csvBusyRef.current = false;
      if (mountedRef.current) setCsvBusy(false);
    }
  };

  const pendingDispatchCount = useMemo(
    () =>
      dispatches.filter(
        (d) =>
          d.state === "PENDING" ||
          d.state === "PARTIALLY_SHIPPED" ||
          d.state === "PARTIAL",
      ).length,
    [dispatches],
  );

  const filteredSuppliers = useMemo(
    () => filterSuppliers(suppliers, query),
    [suppliers, query],
  );
  const filteredDispatches = useMemo(
    () => filterDispatches(dispatches, filterSupplierId, query, supplierNames),
    [dispatches, filterSupplierId, query, supplierNames],
  );

  const kpiItems = useMemo(
    () =>
      buildSupplierKpiItems({
        hasError: Boolean(loadError),
        suppliers,
        dispatchesCount: dispatches.length,
        pendingDispatchCount,
        report,
        tab,
        onSelectTab: setTab,
      }),
    [loadError, suppliers, dispatches.length, pendingDispatchCount, report, tab],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-semibold text-ink-primary">
            代发供应商与对账
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            管理合作厂家一件代发档案、签发/轮换打单回调 API 密钥、授权门户操作员并导出代发成本对账单
          </p>
        </div>

        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={isFetchingAny}
            onClick={() => void reloadAll()}
          >
            {isFetchingAny ? "同步中…" : "刷新"}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canManageSuppliers}
            title={
              !hasStaffManagePermission
                ? "需商家成员管理权限"
                : !isMerchantActive
                  ? "当前店铺非营业状态，暂不可新增或管理代发供应商"
                  : undefined
            }
            onClick={() => setOverlay({ kind: "edit", mode: "create" })}
          >
            新增代发供应商
          </Button>
        </Space>
      </div>

      {!isMerchantActive && (
        <Alert
          type="warning"
          showIcon
          title="当前店铺未处于营业状态，代发供应商新增、编辑、启停及密钥轮换已暂停；仍可执行密钥吊销、移除已绑定操作员与只读对账导出。"
        />
      )}

      {loadError && (
        <Alert
          type="error"
          showIcon
          title="代发供应商与对账数据加载失败"
          description={loadError.message}
          action={
            <Button size="small" onClick={() => void reloadAll()}>
              重试
            </Button>
          }
        />
      )}

      <Row gutter={[12, 12]}>
        {kpiItems.map((item) => (
          <Col xs={12} sm={6} key={item.label}>
            <Card
              size="small"
              hoverable
              onClick={item.onClick}
              className={
                item.active
                  ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                  : "border-line bg-surface shadow-card"
              }
            >
              <Statistic
                title={
                  <span className="text-caption text-ink-secondary">
                    {item.label}
                  </span>
                }
                value={item.value}
                styles={{
                  content: {
                    color: item.dot === "orange" ? "#ff5000" : undefined,
                    fontSize: 20,
                    fontWeight: 700,
                  },
                }}
              />
              {item.helper && (
                <div className="mt-1 text-caption text-ink-muted">
                  {item.helper}
                </div>
              )}
            </Card>
          </Col>
        ))}
      </Row>

      <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        <div className="border-b border-line px-4 pt-2">
          <Tabs
            activeKey={tab}
            onChange={(key) => setTab(key as SuppliersTab)}
            className="mb-0"
            items={[
              {
                key: "suppliers",
                label: `代发供应商${loadError ? "" : ` (${suppliers.length})`}`,
              },
              {
                key: "dispatches",
                label: `代发派单${loadError ? "" : ` (${dispatches.length})`}`,
              },
              {
                key: "reconciliation",
                label: `代发对账单${loadError ? "" : ` (${report?.rows.length ?? 0})`}`,
              },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas-subtle px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === "suppliers"
                  ? "搜索供应商名称 / 联系人 / 电话"
                  : tab === "reconciliation"
                    ? "搜索派单号 / 订单号 / 供应商 / 商品 / 货号 / 运单号"
                    : "搜索派单号 / 订单号 / 收件人 / 商品"
              }
              aria-label="搜索代发数据"
              className="w-72"
            />
            {(tab === "dispatches" || tab === "reconciliation") && (
              <Select
                value={filterSupplierId}
                onChange={(val) => setFilterSupplierId(val)}
                aria-label="按供应商筛选"
                className="w-52"
                options={[
                  { value: "", label: "全部代发供应商" },
                  ...suppliers.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
            )}
          </div>

          {tab === "reconciliation" && (
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              loading={csvBusy}
              disabled={isLoading || Boolean(loadError) || !canReadDispatches}
              onClick={() => void handleDownloadCsv()}
            >
              {csvBusy ? "导出中…" : "导出对账 CSV"}
            </Button>
          )}
        </div>

        {tab === "suppliers" ? (
          <SupplierDirectoryTab
            key={effectiveMerchantId}
            liveUserId={liveUserId}
            effectiveMerchantId={effectiveMerchantId}
            suppliers={loadError ? [] : filteredSuppliers}
            loading={isLoading}
            canManageSuppliers={canManageSuppliers}
            canRevokeSupplierAccess={canRevokeSupplierAccess}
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
            onLiveMutated={reloadAll}
            onNotify={onNotify}
          />
        ) : tab === "dispatches" ? (
          <SupplierDispatchesTab
            dispatches={loadError ? [] : filteredDispatches}
            totalLoadedCount={dispatches.length}
            supplierNames={supplierNames}
            hasMore={Boolean(dispatchesQuery.hasNextPage)}
            loading={isLoading}
            loadingMore={dispatchesQuery.isFetchingNextPage}
            onLoadMore={() =>
              dispatchesQuery.fetchNextPage().then(() => undefined)
            }
          />
        ) : (
          <SupplierReconciliationTab
            report={loadError ? null : report}
            query={query}
            loading={isLoading}
          />
        )}
      </section>

      {overlay?.kind === "edit" && (
        <SupplierFormDrawer
          key={`${overlay.mode}-${overlay.item?.id ?? "new"}`}
          liveUserId={liveUserId}
          mode={overlay.mode}
          item={overlay.item}
          merchantId={merchantId}
          onLiveSaved={reloadAll}
          onNotify={onNotify}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "members" && (
        <SupplierMembersDrawer
          key={overlay.item.id}
          liveUserId={liveUserId}
          merchantId={merchantId}
          supplier={overlay.item}
          allowAddMember={canManageSuppliers}
          onLiveSaved={reloadAll}
          onNotify={onNotify}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "state" && (
        <SupplierStateDrawer
          key={`${overlay.item.id}-${overlay.nextState}`}
          liveUserId={liveUserId}
          merchantId={merchantId}
          item={overlay.item}
          nextState={overlay.nextState}
          onLiveSaved={reloadAll}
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
