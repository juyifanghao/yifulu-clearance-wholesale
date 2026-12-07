import { formatMoneyFromCents } from "../../domain/money";
import { formatShanghaiDate } from "../../domain/dateTime";
import { nextExpiryDelayMs } from "../../domain/clearanceValidity";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, canSeeSection } from "../../domain/accessControl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatCategory,
} from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  Product,
  SupplierItem,
  ToastMessage,
} from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "./merchantApi";
import { loadMerchantClearanceLotsPage, type ClearanceLotRecord } from "./api/merchantClearanceApi";
import { adjustMerchantStock, loadSceneCategories, resubmitMerchantListing, suspendMerchantListing } from "./api/merchantListingApi";
import { loadMerchantStorefront } from "./api/merchantStoreApi";
import { loadMerchantSuppliers } from "./api/merchantSupplierApi";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
} from "./shared";
import {
  conditionLabel,
  effectiveLotState,
  fallbackMockLots,
  isLotExpired,
  lotVisualProduct,
  statusLabel,
  statusTone,
  type LotTab,
} from "./clearance/clearanceHelpers";
import { ClearanceCreateDrawer } from "./clearance/ClearanceCreateDrawer";
import { ClearanceReviseDrawer } from "./clearance/ClearanceReviseDrawer";

export function ClearanceLotsPage({
  merchantId,
  merchantState,
  products,
  access = ANONYMOUS_ACCESS,
  onRefreshProducts,
  onNotify,
}: {
  merchantId?: string;
  merchantState?: string;
  products: Product[];
  access?: AccessContext;
  onRefreshProducts?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const effectiveMerchantId = merchantId || products[0]?.merchantId || "m-001";
  const canCreate = hasPermission(access, "merchant.clearance.create");
  const canEdit = hasPermission(access, "merchant.clearance.edit");
  const canReadInventory = canSeeSection("merchant", "inventory", access);
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  const [lots, setLots] = useState<ClearanceLotRecord[]>(() =>
    api.isLive()
      ? []
      : fallbackMockLots(products, effectiveMerchantId, canReadInventory),
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => api.isLive());
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [tab, setTab] = useState<LotTab>("all");
  const [query, setQuery] = useState("");
  const [saleModeFilter, setSaleModeFilter] = useState("ALL");
  const [creating, setCreating] = useState(false);
  const [editingLot, setEditingLot] = useState<ClearanceLotRecord | null>(null);
  const [busyLotId, setBusyLotId] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  const [approvedCategories, setApprovedCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } =
    useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setCreating(false);
    setEditingLot(null);
    setApprovedCategories([]);
    setSuppliers([]);
  }, [effectiveMerchantId]);

  useEffect(() => {
    setNextCursor(null);
    setLoadError(null);
    if (api.isLive()) {
      setLots([]);
      setLoading(true);
    }
  }, [effectiveMerchantId, canReadInventory]);

  useEffect(() => {
    if (api.isLive()) return;
    setLots(fallbackMockLots(products, effectiveMerchantId, canReadInventory));
    setLoading(false);
  }, [effectiveMerchantId, canReadInventory, products]);

  const reload = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) {
      setLoading(false);
      return;
    }
    const { epoch, signal } = nextEpoch();
    setLoading(true);
    setLoadError(null);
    try {
      const page = await loadMerchantClearanceLotsPage(effectiveMerchantId, {
        canReadInventory,
        signal,
      });
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      setLots(page.items);
      setNextCursor(page.nextCursor);
      setLoadError(null);
    } catch (error) {
      if (isAbortError(error) || !isCurrent(epoch)) return;
      setLots([]);
      setNextCursor(null);
      setLoadError(
        classifyQueryError(error, "加载清仓批次列表失败，请检查网络后重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setLoading(false);
      }
    }
  }, [effectiveMerchantId, canReadInventory, nextEpoch, isCurrent, resetLoadMore]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void Promise.all([
      loadSceneCategories("CLEARANCE", controller.signal).catch(
        () => [] as CategoryOption[],
      ),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId, undefined, undefined, {
            merchantState,
            signal: controller.signal,
          }).catch(() => null)
        : Promise.resolve(null),
      loadMerchantSuppliers(effectiveMerchantId, controller.signal).catch(
        () => [] as SupplierItem[],
      ),
    ]).then(([cats, shop, sups]) => {
      if (cancelled) return;
      setCategoryOptions(cats);
      setApprovedCategories(shop?.categories?.length ? shop.categories : []);
      setSuppliers(sups);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveMerchantId, merchantState]);

  const handleLoadMore = () => {
    if (!nextCursor || loading || !effectiveMerchantId) return;
    const activeMerchant = effectiveMerchantId;
    const cursor = nextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const more = await loadMerchantClearanceLotsPage(activeMerchant, {
          canReadInventory, cursor, signal,
        });
        if (!isLoadMoreCurrent()) return;
        setLots((prev) => {
          const seen = new Set(prev.map((item) => item.lotId));
          return [...prev, ...more.items.filter((item) => !seen.has(item.lotId))];
        });
        setNextCursor(more.nextCursor);
      },
      (error) => onNotify(formatMerchantError(error, "加载更多清仓批次失败"), "warning"),
    );
  };

  const categoryNameMap = useMemo(
    () => new Map(categoryOptions.map((c) => [c.code, c.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.name])),
    [suppliers],
  );

  const [lotNowMs, setLotNowMs] = useState(() => Date.now());

  useEffect(() => {
    setLotNowMs(Date.now());
  }, [lots]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(
      lots
        .filter((l) => effectiveLotState(l, lotNowMs) === "PUBLISHED")
        .map((l) => l.expiresAt),
      lotNowMs,
    );
    if (delay === null) return;
    const timer = window.setTimeout(() => setLotNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [lots, lotNowMs]);

  const counts = {
    all: lots.length,
    published: lots.filter((l) => effectiveLotState(l, lotNowMs) === "PUBLISHED").length,
    expired: lots.filter((l) => effectiveLotState(l, lotNowMs) === "EXPIRED").length,
    pending: lots.filter((l) => effectiveLotState(l, lotNowMs) === "PENDING_REVIEW").length,
    suspended: lots.filter((l) => effectiveLotState(l, lotNowMs) === "SUSPENDED").length,
    rejected: lots.filter((l) => effectiveLotState(l, lotNowMs) === "REJECTED").length,
  };

  const anyInventoryKnown =
    canReadInventory && (lots.length === 0 || lots.some((l) => l.hasInventory));
  const totalAvailableUnits = lots.reduce(
    (sum, item) =>
      item.hasInventory ? sum + Math.max(0, item.onHand - item.reserved) : sum,
    0,
  );

  const filtered = lots.filter((lot) => {
    const eff = effectiveLotState(lot, lotNowMs);
    if (tab === "published" && eff !== "PUBLISHED") return false;
    if (tab === "expired" && eff !== "EXPIRED") return false;
    if (tab === "pending" && eff !== "PENDING_REVIEW") return false;
    if (tab === "suspended" && eff !== "SUSPENDED") return false;
    if (tab === "rejected" && eff !== "REJECTED") return false;
    if (saleModeFilter !== "ALL" && lot.saleMode !== saleModeFilter) {
      return false;
    }
    if (query) {
      const supName = lot.supplierId
        ? (supplierNameMap.get(lot.supplierId) ?? "")
        : "";
      const hay = `${lot.title}${lot.lotId}${lot.category}${
        categoryNameMap.get(lot.category) ?? ""
      }${supName}${lot.assets.map((a) => a.name).join("")}`;
      if (!hay.toLowerCase().includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const handleSuspend = async (
    lot: ClearanceLotRecord,
    openEditorAfter = false,
  ) => {
    if (!canEdit) {
      onNotify("当前岗位无清仓批次下架权限", "warning");
      return;
    }
    setBusyLotId(lot.lotId);
    try {
      if (api.isLive()) {
        await suspendMerchantListing(lot.listingId, "商家下架调整清仓信息");
      }
      const nextLot: ClearanceLotRecord = {
        ...lot,
        listingState: "SUSPENDED",
        effectiveState: "SUSPENDED",
        listingVersion: lot.listingVersion + 1,
        reviewReason: "商家下架调整清仓信息",
      };
      setLots((prev) =>
        prev.map((item) => (item.lotId === lot.lotId ? nextLot : item)),
      );
      await onRefreshProducts?.();
      if (openEditorAfter) {
        setCreating(false);
        setEditingLot(nextLot);
        onNotify("批次已下架，现在可直接修改价格、图片与说明", "info");
      } else {
        onNotify("清仓批次已下架", "success");
      }
    } catch (error) {
      onNotify(formatMerchantError(error, "下架清仓批次失败"), "warning");
    } finally {
      setBusyLotId(null);
    }
  };

  const handleResubmit = async (lot: ClearanceLotRecord) => {
    if (!canEdit) {
      onNotify("当前岗位无清仓批次提审权限", "warning");
      return;
    }
    setBusyLotId(lot.lotId);
    try {
      if (api.isLive()) {
        await resubmitMerchantListing(lot.listingId);
      }
      setLots((prev) =>
        prev.map((item) =>
          item.lotId === lot.lotId
            ? {
                ...item,
                listingState: "PENDING_REVIEW",
                effectiveState: "PENDING_REVIEW",
                listingVersion: item.listingVersion + 1,
                reviewReason: "",
              }
            : item,
        ),
      );
      await onRefreshProducts?.();
      onNotify("清仓批次已重新提交平台审核", "success");
    } catch (error) {
      onNotify(formatMerchantError(error, "重新提审失败"), "warning");
    } finally {
      setBusyLotId(null);
    }
  };

  return (
    <div className="supplier-list-page clearance-lots-page">
      <SupplierPageHeading
        title="清仓批次管理"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={loading}
              onClick={() => void reload()}
            >
              <Icon name="refresh" size={15} />
              刷新
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canCreate || !isMerchantActive}
              title={
                !canCreate
                  ? "当前岗位无发布清仓批次权限"
                  : !isMerchantActive
                    ? "店铺激活后即可发布清仓商品"
                    : undefined
              }
              onClick={() => {
                setEditingLot(null);
                setCreating(true);
              }}
            >
              <Icon name="plus" size={16} />
              发布清仓批次
            </button>
          </>
        }
      />
      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部清仓批次",
            value: loadError ? "—" : counts.all,
            active: tab === "all",
            onClick: () => setTab("all"),
          },
          {
            label: "在售中",
            value: loadError ? "—" : counts.published,
            dot: "green",
            active: tab === "published",
            onClick: () => setTab("published"),
          },
          {
            label: "待平台审核",
            value: loadError ? "—" : counts.pending,
            dot: "orange",
            active: tab === "pending",
            onClick: () => setTab("pending"),
          },
          {
            label: "已过期 / 下架 / 驳回",
            value: loadError
              ? "—"
              : counts.expired + counts.suspended + counts.rejected,
            dot: "red",
            active:
              tab === "expired" || tab === "suspended" || tab === "rejected",
            onClick: () =>
              setTab(
                counts.expired > 0
                  ? "expired"
                  : counts.rejected > 0
                    ? "rejected"
                    : "suspended",
              ),
          },
          {
            label: "当前可售库存",
            value: loadError || !anyInventoryKnown ? "—" : totalAvailableUnits,
            helper: !canReadInventory ? "无库存权限" : undefined,
            dot: "blue",
          },
        ]}
      />
      <div className="supplier-filter-row">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索清仓标题 / 物品名称 / 代发厂家"
            aria-label="搜索清仓批次"
          />
        </label>
        <select
          value={saleModeFilter}
          onChange={(e) => setSaleModeFilter(e.target.value)}
          aria-label="售卖模式筛选"
        >
          <option value="ALL">全部售卖方式</option>
          <option value="PIECE">按件销售</option>
          <option value="TAKE_ALL">整批打包</option>
        </select>
        {(query || saleModeFilter !== "ALL") && (
          <button
            type="button"
            className="supplier-outline-button"
            onClick={() => {
              setQuery("");
              setSaleModeFilter("ALL");
            }}
          >
            重置筛选
          </button>
        )}
      </div>

      <section className="supplier-table-card">
        <SupplierTabs
          value={tab}
          onChange={setTab}
          items={[
            { value: "all", label: "全部", count: counts.all },
            { value: "published", label: "在售", count: counts.published },
            { value: "expired", label: "已过期", count: counts.expired },
            { value: "pending", label: "待审核", count: counts.pending },
            { value: "suspended", label: "已下架", count: counts.suspended },
            { value: "rejected", label: "已驳回", count: counts.rejected },
          ]}
        />
        {loadError && (
          <div className="supplier-card-error-pad">
            <QueryErrorBanner
              error={loadError}
              onRetry={() => void reload()}
            />
          </div>
        )}
        {loading ? (
          <SupplierTableSkeleton rows={6} />
        ) : loadError ? null : (
          <>
            <div className="supplier-table clearance-lots-table">
              <div className="supplier-table-head">
                <span>清仓商品与明细</span>
                <span>售卖方式</span>
                <span>价格</span>
                <span>可售 / 锁定待发</span>
                <span>成色与截止日</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {filtered.map((lot) => {
                const showStock = canReadInventory && lot.hasInventory;
                const available = showStock
                  ? Math.max(0, lot.onHand - lot.reserved)
                  : 0;
                const busy = busyLotId === lot.lotId;
                const isDropship = lot.fulfillmentMode === "SUPPLIER_DROPSHIP";
                const supplierName = lot.supplierId
                  ? (supplierNameMap.get(lot.supplierId) ?? "合作厂家")
                  : "合作厂家";
                return (
                  <div
                    className="supplier-table-row"
                    key={lot.lotId}
                    onClick={() => {
                      setCreating(false);
                      setEditingLot(lot);
                    }}
                  >
                    <span className="offer-product-cell clearance-lot-main">
                      <MerchantProductVisual product={lotVisualProduct(lot)} />
                      <span>
                        <b>{lot.title}</b>
                        <small className="offer-meta-line">
                          <span>
                            {categoryNameMap.get(lot.category) ??
                              formatCategory(lot.category)}{" "}
                            ·{" "}
                            {lot.saleMode === "TAKE_ALL"
                              ? `含 ${lot.assets.length} 项物品`
                              : `按${lot.assets[0]?.unit ?? "件"}售卖`}
                          </span>
                          {isDropship && (
                            <i className="supplier-source-tag is-orange">
                              代发 · {supplierName}
                            </i>
                          )}
                        </small>
                      </span>
                    </span>
                    <span>
                      <i
                        className={`supplier-source-tag ${
                          lot.saleMode === "TAKE_ALL" ? "is-blue" : ""
                        }`}
                      >
                        {lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"}
                      </i>
                      <small>{lot.negotiable ? "支持议价" : "一口价"}</small>
                    </span>
                    <span>
                      <b>{formatMoneyFromCents(lot.unitOrLotPriceCents)}</b>
                      <small>
                        {lot.saleMode === "TAKE_ALL"
                          ? "整批总价"
                          : `每${lot.assets[0]?.unit ?? "件"}`}
                      </small>
                    </span>
                    <span>
                      {showStock ? (
                        <>
                          <b>可售 {available}</b>
                          <small>
                            锁定 {lot.reserved} · 已售 {lot.sold}
                          </small>
                        </>
                      ) : (
                        <>
                          <b className="is-muted">—</b>
                          <small>
                            {canReadInventory ? "库存待同步" : "无库存权限"}
                          </small>
                        </>
                      )}
                    </span>
                    <span>
                      <b>{conditionLabel(lot.disclosure.condition)}</b>
                      <small>
                        截止 {formatShanghaiDate(lot.expiresAt) || "—"}
                        {isLotExpired(lot, lotNowMs) &&
                        effectiveLotState(lot, lotNowMs) !== "EXPIRED"
                          ? " · 已过截止日"
                          : ""}
                      </small>
                    </span>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${statusTone(
                          effectiveLotState(lot, lotNowMs),
                        )}`}
                      >
                        {statusLabel(effectiveLotState(lot, lotNowMs))}
                      </i>
                      {lot.reviewReason && <small>{lot.reviewReason}</small>}
                    </span>
                    <span
                      className="offer-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCreating(false);
                          setEditingLot(lot);
                        }}
                      >
                        编辑
                      </button>
                      {lot.listingState === "PUBLISHED" && (
                        <button
                          type="button"
                          className="is-danger"
                          disabled={!canEdit || busy}
                          onClick={() => void handleSuspend(lot, false)}
                        >
                          {busy ? "处理中…" : "下架"}
                        </button>
                      )}
                      {(lot.listingState === "SUSPENDED" ||
                        lot.listingState === "REJECTED") && (
                        <button
                          type="button"
                          disabled={!canEdit || busy}
                          onClick={() => void handleResubmit(lot)}
                        >
                          {busy ? "提审中…" : "重新提审"}
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <EmptyState
                  title="暂无清仓批次记录"
                  desc="点击右上角「发布清仓批次」可创建按件销售或整批打包清仓批次"
                />
              )}
            </div>
            {(lots.length > 0 || nextCursor) && (
              <div className="supplier-table-footer">
                <div>
                  <span>已加载 {lots.length} 个清仓批次</span>
                </div>
                <div className="supplier-pagination">
                  <span>当前筛选 {filtered.length} 条</span>
                  {nextCursor && (
                    <button
                      type="button"
                      className="supplier-outline-button"
                      disabled={loadingMore}
                      onClick={() => void handleLoadMore()}
                    >
                      {loadingMore ? "加载中…" : "加载更多"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {creating && (
        <ClearanceCreateDrawer
          merchantId={effectiveMerchantId}
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          canCreate={canCreate && isMerchantActive}
          onClose={() => setCreating(false)}
          onCreated={async () => {
            setCreating(false);
            await reload();
            await onRefreshProducts?.();
            onNotify("清仓批次已发布并提交平台审核", "success");
          }}
        />
      )}

      {editingLot && (
        <ClearanceReviseDrawer
          lot={editingLot}
          suppliers={suppliers}
          canEdit={canEdit}
          canReadInventory={canReadInventory}
          onRestock={api.isLive() && isMerchantActive && (hasPermission(access, "merchant.inventory.adjust"))
            ? async (quantity, reason) => {
                await adjustMerchantStock({stockId: editingLot.stockId, expectedVersion: editingLot.inventoryVersion,
                  delta: quantity, reason});
                setEditingLot(null);
                await reload();
                await onRefreshProducts?.();
                onNotify("已登记清仓实物返仓", "success");
              } : undefined}
          onClose={() => setEditingLot(null)}
          onResubmit={async () => {
            await handleResubmit(editingLot);
            setEditingLot(null);
          }}
          onRevised={async (autoSuspended) => {
            setEditingLot(null);
            await reload();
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
