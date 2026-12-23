import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlusOutlined, ReloadOutlined, UploadOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  ANONYMOUS_ACCESS,
  canSeeSection,
  hasPermission,
  resolveMerchantActionPolicy,
  type AccessContext,
} from "../../domain/accessControl";
import type { ClearanceLotEffectiveState } from "../../domain/clearanceValidity";
import { formatShanghaiDate } from "../../domain/dateTime";
import { formatMoneyFromCents } from "../../domain/money";
import { useExpiryClock } from "../../hooks/useExpiryClock";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import {
  flattenMerchantClearancePages,
  formatMerchantClientError,
  useAdjustMerchantInventoryMutation,
  useArchiveMerchantListingMutation,
  useMerchantClearanceLotsQuery,
  useMerchantSceneCategoriesQuery,
  useMerchantStorefrontQuery,
  useMerchantSuppliersQuery,
  useResubmitMerchantListingMutation,
  useSuspendMerchantListingMutation,
  type MerchantClearanceLotRecord,
} from "../../queries/merchantQueries";
import type { Product, SearchSeed, ToastMessage } from "../../types";
import { formatCategory, registerCategoryLabels } from "../../utils/format";
import { BulkListingImportDrawer } from "./BulkListingImportDrawer";
import { ClearanceCreateDrawer } from "./clearance/ClearanceCreateDrawer";
import { ClearanceReviseDrawer } from "./clearance/ClearanceReviseDrawer";
import {
  conditionLabel,
  effectiveLotState,
  isLotExpired,
  lotVisualProduct,
  statusLabel,
  type LotTab,
} from "./clearance/clearanceHelpers";
import {
  CLOSED_CLEARANCE_DRAWER,
  INITIAL_CLEARANCE_LOTS_FILTERS,
  computeClearanceInventorySummary,
  computeClearanceLotCounts,
  filterClearanceLots,
  getClearanceResubmitGuard,
  resolveAbnormalClearanceTab,
  type ClearanceDrawerState,
  type ClearanceLotsFilterState,
  type ClearanceSaleModeFilter,
} from "./clearance/clearanceLotsModel";

const LOT_STATE_TAG_COLOR: Readonly<
  Record<
    ClearanceLotEffectiveState,
    "success" | "warning" | "error" | "default"
  >
> = {
  PUBLISHED: "success",
  PENDING_REVIEW: "warning",
  REJECTED: "error",
  EXPIRED: "error",
  SUSPENDED: "default",
  ARCHIVED: "default",
};

export interface ClearanceLotsPageProps {
  liveUserId?: string;
  merchantId?: string;
  merchantState?: string;
  isSelfOperated?: boolean;
  searchSeed?: SearchSeed | null;
  products?: Product[];
  access?: AccessContext;
  onRefreshProducts?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家工作台清仓批次管理主页面（ConsoleTableCard + Ant Design v6 Table/Tabs/Drawer/Form.List + TanStack Query）：
 * 完整保留整批打包 `TAKE_ALL` / 按件拆卖 `PIECE` 模式、资产明细列表、成色瑕疵披露、凭证上传与审核流转。
 */
export function ClearanceLotsPage({
  liveUserId,
  merchantId,
  merchantState,
  isSelfOperated,
  searchSeed,
  products = [],
  access = ANONYMOUS_ACCESS,
  onRefreshProducts,
  onNotify,
}: ClearanceLotsPageProps) {
  const effectiveMerchantId =
    merchantId || products[0]?.merchantId || "";
  const policy = resolveMerchantActionPolicy(access, merchantState);
  const canCreate = hasPermission(access, "merchant.clearance.create");
  const canEdit = hasPermission(access, "merchant.clearance.edit");
  const canReadInventory = canSeeSection("merchant", "inventory", access);
  const isMerchantActive = policy.isMerchantActive;
  const canCreateEffective = policy.canCreateClearance;
  const canEditEffective = policy.canEditClearance;
  const canSuspendEffective = policy.canSuspendClearance;
  const canAdjustInventoryEffective = policy.canAdjustInventory;

  const [filters, setFilters] = useState<ClearanceLotsFilterState>(
    INITIAL_CLEARANCE_LOTS_FILTERS,
  );
  const [drawer, setDrawer] = useState<ClearanceDrawerState>(
    CLOSED_CLEARANCE_DRAWER,
  );
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const lastSearchSeedSeqRef = useRef<number | null>(null);

  useEffect(() => {
    setDrawer(CLOSED_CLEARANCE_DRAWER);
    setBulkImportOpen(false);
  }, [effectiveMerchantId]);

  useEffect(() => {
    if (!searchSeed) return;
    if (searchSeed.section !== "clearance") return;
    if (lastSearchSeedSeqRef.current === searchSeed.seq) return;
    lastSearchSeedSeqRef.current = searchSeed.seq;
    setFilters({
      tab: "all",
      query: searchSeed.keyword,
      saleModeFilter: "ALL",
    });
  }, [searchSeed]);

  const lotsQuery = useMerchantClearanceLotsQuery(
    liveUserId,
    effectiveMerchantId,
    { canReadInventory },
  );
  const categoriesQuery = useMerchantSceneCategoriesQuery(
    liveUserId,
    effectiveMerchantId,
    "CLEARANCE",
  );
  const storefrontQuery = useMerchantStorefrontQuery(
    liveUserId,
    effectiveMerchantId,
    { merchantState },
  );
  const suppliersQuery = useMerchantSuppliersQuery(
    liveUserId,
    effectiveMerchantId,
  );

  const suspendMutation = useSuspendMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const resubmitMutation = useResubmitMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const archiveMutation = useArchiveMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const restockMutation = useAdjustMerchantInventoryMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const effectiveSelfOperated = Boolean(
    isSelfOperated || storefrontQuery.data?.sellerType === "SELF_OPERATED",
  );

  const handleArchive = useCallback(
    async (lot: MerchantClearanceLotRecord) => {
      try {
        const outcome = await archiveMutation.submitAsync({
          listingId: lot.listingId,
          reason: "商家归档清理清仓批次",
        });
        if (!outcome.executed) return;
        await onRefreshProducts?.();
        onNotify("清仓批次已归档清理", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(
            cause,
            "归档失败，仅允许未出单的下架/驳回清仓批次归档",
          ),
          "warning",
        );
      }
    },
    [archiveMutation, onNotify, onRefreshProducts],
  );

  const lots = useMemo(
    () =>
      flattenMerchantClearancePages(lotsQuery.data?.pages).filter(
        (lot) => lot.listingState !== "ARCHIVED",
      ),
    [lotsQuery.data?.pages],
  );

  const activeLotExpiryTimestamps = useMemo(
    () =>
      lots
        .filter((lot) => lot.listingState === "PUBLISHED" && !lot.expired)
        .map((lot) => lot.expiresAt),
    [lots],
  );
  const [lotNowMs, refreshLotNow] = useExpiryClock(activeLotExpiryTimestamps);

  const categoryOptions = useMemo(
    () => categoriesQuery.data ?? [],
    [categoriesQuery.data],
  );
  useEffect(() => {
    if (categoryOptions.length > 0) {
      registerCategoryLabels(categoryOptions);
    }
  }, [categoryOptions]);
  const approvedCategories = useMemo(
    () => storefrontQuery.data?.categories ?? [],
    [storefrontQuery.data?.categories],
  );
  const suppliers = useMemo(
    () => suppliersQuery.data ?? [],
    [suppliersQuery.data],
  );

  const categoryNameMap = useMemo(
    () => new Map(categoryOptions.map((c) => [c.code, c.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.name])),
    [suppliers],
  );

  const counts = useMemo(
    () => computeClearanceLotCounts(lots, lotNowMs, effectiveLotState),
    [lots, lotNowMs],
  );
  const inventorySummary = useMemo(
    () =>
      computeClearanceInventorySummary(
        lots,
        canReadInventory,
        lotNowMs,
        effectiveLotState,
      ),
    [canReadInventory, lotNowMs, lots],
  );
  const filtered = useMemo(
    () =>
      filterClearanceLots(lots, filters, {
        nowMs: lotNowMs,
        categoryNameMap,
        supplierNameMap,
        resolveState: effectiveLotState,
      }),
    [categoryNameMap, filters, lotNowMs, lots, supplierNameMap],
  );

  const handleReload = useCallback(() => {
    refreshLotNow();
    void lotsQuery.refetch();
  }, [lotsQuery, refreshLotNow]);

  const handleSuspend = useCallback(
    async (lot: MerchantClearanceLotRecord) => {
      if (!canSuspendEffective) {
        onNotify("当前岗位无清仓批次下架权限", "warning");
        return;
      }
      try {
        const outcome = await suspendMutation.submitAsync({
          listingId: lot.listingId,
          reason: "商家下架调整清仓信息",
        });
        if (!outcome.executed) return;
        await onRefreshProducts?.();
        onNotify("清仓批次已下架", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "下架清仓批次失败"),
          "warning",
        );
      }
    },
    [canSuspendEffective, onNotify, onRefreshProducts, suspendMutation],
  );

  const handleResubmit = useCallback(
    async (
      lot: MerchantClearanceLotRecord,
      options?: { throwOnError?: boolean },
    ): Promise<boolean> => {
      const guard = getClearanceResubmitGuard({
        lot,
        canEdit,
        isMerchantActive,
        nowMs: Date.now(),
      });
      if (!guard.visible || guard.disabled) {
        const message = guard.reason ?? "当前清仓批次暂不可重新提审";
        if (options?.throwOnError) {
          throw new Error(message);
        }
        onNotify(message, "warning");
        return false;
      }
      try {
        const outcome = await resubmitMutation.submitAsync({
          listingId: lot.listingId,
        });
        if (!outcome.executed) return false;
        await onRefreshProducts?.();
        onNotify("清仓批次已重新提交平台审核", "success");
        return true;
      } catch (cause) {
        if (options?.throwOnError) {
          throw cause;
        }
        onNotify(formatMerchantClientError(cause, "重新提审失败"), "warning");
        return false;
      }
    },
    [canEdit, isMerchantActive, onNotify, onRefreshProducts, resubmitMutation],
  );

  const handleRestock = useCallback(
    async (
      lot: MerchantClearanceLotRecord,
      quantity: number,
      reason: string,
    ) => {
      const outcome = await restockMutation.submitAsync({
        stockId: lot.stockId,
        expectedVersion: lot.inventoryVersion,
        delta: quantity,
        reason,
      });
      if (!outcome.executed) return;
      setDrawer(CLOSED_CLEARANCE_DRAWER);
      await onRefreshProducts?.();
      onNotify("已登记清仓实物返仓", "success");
    },
    [onNotify, onRefreshProducts, restockMutation],
  );

  const columns = useMemo<
    NonNullable<TableProps<MerchantClearanceLotRecord>["columns"]>
  >(
    () => [
      {
        title: "清仓商品与资产明细",
        key: "lot",
        width: 280,
        render: (_, lot) => {
          const isDropship = lot.fulfillmentMode === "SUPPLIER_DROPSHIP";
          const supplierName = lot.supplierId
            ? (supplierNameMap.get(lot.supplierId) ?? "合作厂家")
            : "合作厂家";
          const assetSummary =
            lot.assets.length > 0
              ? lot.assets
                  .slice(0, 2)
                  .map((a) => `${a.name} × ${a.quantity}${a.unit}`)
                  .join("、")
              : "";
          return (
            <div className="flex min-w-0 items-center gap-3">
              <MerchantProductVisual product={lotVisualProduct(lot)} />
              <div className="min-w-0 space-y-1">
                <button
                  type="button"
                  onClick={() => setDrawer({ kind: "revise", lot })}
                  className="block max-w-56 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-console font-semibold text-ink-primary hover:text-brand-merchant"
                >
                  {lot.title}
                </button>
                <Space size={[4, 4]} wrap>
                  <span className="text-caption text-ink-muted">
                    {categoryNameMap.get(lot.category) ??
                      formatCategory(lot.category)}{" "}
                    ·{" "}
                    {lot.saleMode === "TAKE_ALL"
                      ? `含 ${lot.assets.length} 项物品`
                      : `按${lot.assets[0]?.unit ?? "件"}售卖`}
                  </span>
                  {isDropship && (
                    <Tag
                      color="orange"
                      variant="filled"
                      className="m-0 text-2xs"
                    >
                      代发 · {supplierName}
                    </Tag>
                  )}
                </Space>
                {assetSummary && (
                  <div className="max-w-56 truncate text-caption text-ink-secondary">
                    明细：{assetSummary}
                    {lot.assets.length > 2 ? ` 等 ${lot.assets.length} 项` : ""}
                  </div>
                )}
              </div>
            </div>
          );
        },
      },
      {
        title: "售卖方式",
        key: "saleMode",
        width: 108,
        render: (_, lot) => (
          <div className="space-y-1">
            <Tag
              color={lot.saleMode === "TAKE_ALL" ? "blue" : "default"}
              variant="filled"
              className="m-0 font-medium"
            >
              {lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"}
            </Tag>
            <div className="text-caption text-ink-muted">
              {lot.negotiable ? "支持议价" : "一口价"}
            </div>
          </div>
        ),
      },
      {
        title: "价格",
        key: "price",
        width: 112,
        render: (_, lot) => (
          <div className="space-y-0.5">
            <strong className="text-console font-semibold text-ink-primary">
              {formatMoneyFromCents(lot.unitOrLotPriceCents)}
            </strong>
            <div className="text-caption text-ink-muted">
              {lot.saleMode === "TAKE_ALL"
                ? "整批总价"
                : `每${lot.assets[0]?.unit ?? "件"}`}
            </div>
          </div>
        ),
      },
      {
        title: "可售 / 锁定待发",
        key: "stock",
        width: 132,
        render: (_, lot) => {
          const showStock = canReadInventory && lot.hasInventory;
          if (!showStock) {
            return (
              <div className="space-y-0.5">
                <div className="text-console text-ink-muted">—</div>
                <div className="text-caption text-ink-muted">
                  {canReadInventory ? "库存待同步" : "无库存权限"}
                </div>
              </div>
            );
          }
          const available = Math.max(0, lot.onHand - lot.reserved);
          return (
            <div className="space-y-0.5">
              <strong className="text-console font-semibold text-ink-primary">
                可售 {available}
              </strong>
              <div className="text-caption text-ink-muted">
                锁定 {lot.reserved} · 已售 {lot.sold}
              </div>
            </div>
          );
        },
      },
      {
        title: "成色与截止日",
        key: "disclosure",
        width: 144,
        render: (_, lot) => {
          const state = effectiveLotState(lot, lotNowMs);
          return (
            <div className="space-y-0.5">
              <div className="text-console font-medium text-ink-primary">
                {conditionLabel(lot.disclosure.condition)}
              </div>
              <div className="text-caption text-ink-muted">
                截止 {formatShanghaiDate(lot.expiresAt) || "—"}
                {isLotExpired(lot, lotNowMs) && state !== "EXPIRED"
                  ? " · 已过截止日"
                  : ""}
              </div>
            </div>
          );
        },
      },
      {
        title: "状态",
        key: "status",
        width: 120,
        render: (_, lot) => {
          const state = effectiveLotState(lot, lotNowMs);
          return (
            <div className="space-y-1">
              <Tag
                color={LOT_STATE_TAG_COLOR[state]}
                variant="filled"
                className="m-0 font-medium"
              >
                {statusLabel(state)}
              </Tag>
              {lot.reviewReason && (
                <div className="max-w-44 truncate text-caption text-ink-muted">
                  {lot.reviewReason}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: "操作",
        key: "actions",
        align: "right",
        fixed: "right",
        width: 168,
        render: (_, lot) => {
          const state = effectiveLotState(lot, lotNowMs);
          const resubmitGuard = getClearanceResubmitGuard({
            lot,
            canEdit,
            isMerchantActive,
            nowMs: lotNowMs,
          });
          return (
            <Space size={4} wrap>
              <Button
                size="small"
                onClick={() => setDrawer({ kind: "revise", lot })}
              >
                {canEditEffective ? "编辑" : "查看"}
              </Button>
              {state === "PUBLISHED" && (
                <Popconfirm
                  title="确认下架该清仓批次？"
                  description="下架后买家将无法继续下单，如需重新上架须再次提交平台审核。"
                  okText="确认下架"
                  cancelText="取消"
                  okButtonProps={{
                    danger: true,
                    loading: suspendMutation.isPending,
                  }}
                  disabled={!canSuspendEffective || suspendMutation.isPending}
                  onConfirm={() => handleSuspend(lot)}
                >
                  <Button
                    size="small"
                    danger
                    disabled={!canSuspendEffective || suspendMutation.isPending}
                    title={
                      !canSuspendEffective
                        ? "当前岗位无清仓批次下架权限"
                        : undefined
                    }
                  >
                    下架
                  </Button>
                </Popconfirm>
              )}
              {resubmitGuard.visible && (
                <Button
                  size="small"
                  disabled={resubmitGuard.disabled || resubmitMutation.isPending}
                  title={resubmitGuard.reason}
                  onClick={() => void handleResubmit(lot)}
                >
                  重新提审
                </Button>
              )}
              {(state === "REJECTED" || state === "SUSPENDED") &&
                (lot.sold ?? 0) === 0 && (
                  <Popconfirm
                    title="确认归档清理该清仓批次？"
                    description="仅限未出单批次，归档后将从清仓管理列表中移出。"
                    okText="确认归档"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    disabled={!canEditEffective || archiveMutation.isPending}
                    onConfirm={() => void handleArchive(lot)}
                  >
                    <Button
                      size="small"
                      disabled={!canEditEffective || archiveMutation.isPending}
                    >
                      归档清理
                    </Button>
                  </Popconfirm>
                )}
            </Space>
          );
        },
      },
    ],
    [
      archiveMutation.isPending,
      canEdit,
      canEditEffective,
      canReadInventory,
      canSuspendEffective,
      categoryNameMap,
      handleArchive,
      handleResubmit,
      handleSuspend,
      isMerchantActive,
      lotNowMs,
      resubmitMutation.isPending,
      supplierNameMap,
      suspendMutation.isPending,
    ],
  );

  const editingLot = drawer.kind === "revise" ? drawer.lot : null;
  const abnormalTotal = counts.expired + counts.suspended + counts.rejected;
  const hasMore = Boolean(lotsQuery.hasNextPage);
  const {
    loading: autoSearchingLots,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed: searchSeed?.section === "clearance" ? searchSeed : null,
    currentQuery: filters.query,
    matchedCount: filtered.length,
    initialLoaded: !lotsQuery.isPending,
    hasNextPage: Boolean(lotsQuery.hasNextPage),
    isFetchingNextPage: lotsQuery.isFetchingNextPage,
    isError: lotsQuery.isError,
    fetchNextPage: lotsQuery.fetchNextPage,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            清仓批次管理
          </h1>
        </div>
        <Space size={8} wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={lotsQuery.isFetching}
            onClick={handleReload}
          >
            刷新
          </Button>
          <Button
            icon={<UploadOutlined />}
            disabled={!canCreateEffective}
            title={
              !canCreate
                ? "当前岗位无批量导入清仓批次权限"
                : !isMerchantActive
                  ? "店铺激活后即可批量导入清仓资产"
                  : undefined
            }
            onClick={() => setBulkImportOpen(true)}
          >
            批量导入清仓
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canCreateEffective}
            title={
              !canCreate
                ? "当前岗位无发布清仓批次权限"
                : !isMerchantActive
                  ? "店铺激活后即可发布清仓商品"
                  : undefined
            }
            onClick={() => setDrawer({ kind: "create" })}
          >
            发布清仓批次
          </Button>
        </Space>
      </div>

      {!isMerchantActive && (
        <Alert
          type="warning"
          showIcon
          title="当前店铺处于暂停营业状态，暂不可发布、修订或重新提审清仓批次。"
        />
      )}

      <Row gutter={[12, 12]}>
        <Col xs={12} sm={8} xl={4}>
          <Card
            size="small"
            hoverable
            onClick={() => setFilters((prev) => ({ ...prev, tab: "all" }))}
            className={[
              "cursor-pointer border transition",
              filters.tab === "all"
                ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                : "border-line shadow-2xs",
            ].join(" ")}
          >
            <Statistic
              title={
                <span className="text-caption text-ink-muted">
                  全部清仓批次{hasMore ? "（仅已加载）" : ""}
                </span>
              }
              value={lotsQuery.isError ? "—" : counts.all}
              suffix={!lotsQuery.isError && hasMore ? "+" : undefined}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={5}>
          <Card
            size="small"
            hoverable
            onClick={() =>
              setFilters((prev) => ({ ...prev, tab: "published" }))
            }
            className={[
              "cursor-pointer border transition",
              filters.tab === "published"
                ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                : "border-line shadow-2xs",
            ].join(" ")}
          >
            <Statistic
              title={<span className="text-caption text-ink-muted">在售中</span>}
              value={lotsQuery.isError ? "—" : counts.published}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={5}>
          <Card
            size="small"
            hoverable
            onClick={() => setFilters((prev) => ({ ...prev, tab: "pending" }))}
            className={[
              "cursor-pointer border transition",
              filters.tab === "pending"
                ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                : "border-line shadow-2xs",
            ].join(" ")}
          >
            <Statistic
              title={<span className="text-caption text-ink-muted">待平台审核</span>}
              value={lotsQuery.isError ? "—" : counts.pending}
            />
          </Card>
        </Col>
        <Col xs={12} sm={12} xl={5}>
          <Card
            size="small"
            hoverable
            onClick={() =>
              setFilters((prev) => ({
                ...prev,
                tab: resolveAbnormalClearanceTab(counts),
              }))
            }
            className={[
              "cursor-pointer border transition",
              filters.tab === "abnormal"
                ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                : "border-line shadow-2xs",
            ].join(" ")}
          >
            <Statistic
              title={
                <span className="text-caption text-ink-muted">
                  已过期 / 下架 / 驳回
                </span>
              }
              value={lotsQuery.isError ? "—" : abnormalTotal}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={5}>
          <Card size="small" className="border-line shadow-2xs">
            <Statistic
              title={<span className="text-caption text-ink-muted">当前可售库存</span>}
              value={
                lotsQuery.isError || !inventorySummary.anyInventoryKnown
                  ? "—"
                  : inventorySummary.totalAvailableUnits
              }
              suffix={
                !canReadInventory ? (
                  <span className="text-caption text-ink-muted">无库存权限</span>
                ) : undefined
              }
            />
          </Card>
        </Col>
      </Row>

      <ConsoleTableCard<MerchantClearanceLotRecord>
        header={
          <Tabs
            activeKey={filters.tab}
            onChange={(key) =>
              setFilters((prev) => ({ ...prev, tab: key as LotTab }))
            }
            className="-mb-px"
            items={[
              {
                key: "all",
                label: `全部 (${counts.all}${hasMore ? "+" : ""})`,
              },
              { key: "published", label: `在售 (${counts.published})` },
              {
                key: "abnormal",
                label: `已过期/下架/驳回 (${abnormalTotal})`,
              },
              { key: "expired", label: `已过期 (${counts.expired})` },
              { key: "pending", label: `待审核 (${counts.pending})` },
              { key: "suspended", label: `已下架 (${counts.suspended})` },
              { key: "rejected", label: `已驳回 (${counts.rejected})` },
            ]}
          />
        }
        toolbar={
          <>
            <Input.Search
              allowClear
              value={filters.query}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, query: e.target.value }))
              }
              placeholder="搜索清仓标题 / 物品名称 / 代发厂家"
              aria-label="搜索清仓批次"
              className="w-72"
            />
            <Select<ClearanceSaleModeFilter>
              value={filters.saleModeFilter}
              aria-label="售卖模式筛选"
              className="w-40"
              onChange={(val) =>
                setFilters((prev) => ({ ...prev, saleModeFilter: val }))
              }
              options={[
                { value: "ALL", label: "全部售卖方式" },
                { value: "PIECE", label: "按件销售" },
                { value: "TAKE_ALL", label: "整批打包" },
              ]}
            />
            {(filters.query || filters.saleModeFilter !== "ALL") && (
              <Button
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    query: "",
                    saleModeFilter: "ALL",
                  }))
                }
              >
                重置筛选
              </Button>
            )}
          </>
        }
        banner={
          lotsQuery.isError ? (
            <Alert
              type="error"
              showIcon
              title="清仓批次目录读取失败"
              description={formatMerchantClientError(
                lotsQuery.error,
                "请检查网络连接后重试",
              )}
              action={
                <Button size="small" onClick={handleReload}>
                  重新加载
                </Button>
              }
            />
          ) : autoSearchLimitReached ? (
            <Alert
              type="info"
              showIcon
              title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多清仓批次可继续加载`}
              action={
                <Button
                  size="small"
                  loading={lotsQuery.isFetchingNextPage}
                  onClick={() => void lotsQuery.fetchNextPage()}
                >
                  继续加载
                </Button>
              }
            />
          ) : hasMore ? (
            <Alert
              type="info"
              showIcon
              title={`当前仅统计已加载的前 ${lots.length} 个清仓批次，仍有更多未加载记录`}
              action={
                <Button
                  size="small"
                  loading={lotsQuery.isFetchingNextPage}
                  onClick={() => void lotsQuery.fetchNextPage()}
                >
                  加载更多
                </Button>
              }
            />
          ) : undefined
        }
        columns={columns}
        dataSource={filtered}
        rowKey="lotId"
        loading={lotsQuery.isPending || autoSearchingLots}
        hasMore={hasMore}
        loadingMore={lotsQuery.isFetchingNextPage}
        onLoadMore={() => void lotsQuery.fetchNextPage()}
        loadedSummary={`已加载 ${lots.length} 个清仓批次（当前筛选 ${filtered.length} 条）`}
        loadMoreText="加载更多清仓批次"
        emptyTitle="暂无清仓批次记录"
        emptyDescription="点击右上角「发布清仓批次」可创建按件销售或整批打包清仓批次"
      />

      {drawer.kind === "create" && (
        <ClearanceCreateDrawer
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          canCreate={canCreateEffective}
          isSelfOperated={effectiveSelfOperated}
          onClose={() => setDrawer(CLOSED_CLEARANCE_DRAWER)}
          onCreated={async () => {
            setDrawer(CLOSED_CLEARANCE_DRAWER);
            await onRefreshProducts?.();
            onNotify(
              effectiveSelfOperated
                ? "自营清仓批次已直接上架生效"
                : "清仓批次已发布并提交平台审核",
              "success",
            );
          }}
        />
      )}

      {editingLot && (
        <ClearanceReviseDrawer
          key={editingLot.lotId}
          liveUserId={liveUserId}
          lot={editingLot}
          suppliers={suppliers}
          canEdit={canEdit}
          canReadInventory={canReadInventory}
          isMerchantActive={isMerchantActive}
          nowMs={lotNowMs}
          onRestock={
            canAdjustInventoryEffective
              ? (quantity, reason) =>
                  handleRestock(editingLot, quantity, reason)
              : undefined
          }
          onClose={() => setDrawer(CLOSED_CLEARANCE_DRAWER)}
          onResubmit={async () => {
            const ok = await handleResubmit(editingLot, { throwOnError: true });
            if (ok) {
              setDrawer(CLOSED_CLEARANCE_DRAWER);
            }
          }}
          onRevised={async (autoSuspended) => {
            setDrawer(CLOSED_CLEARANCE_DRAWER);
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

      <BulkListingImportDrawer
        open={bulkImportOpen}
        merchantId={effectiveMerchantId}
        initialScene="CLEARANCE"
        defaultCategory={approvedCategories[0] || "GENERAL"}
        canImport={canCreateEffective}
        onClose={() => setBulkImportOpen(false)}
        onImported={async (res) => {
          setBulkImportOpen(false);
          handleReload();
          await onRefreshProducts?.();
          onNotify(
            `已批量导入 ${res.createdCount} 个清仓批次并提交平台审核`,
            "success",
          );
        }}
      />
    </div>
  );
}
