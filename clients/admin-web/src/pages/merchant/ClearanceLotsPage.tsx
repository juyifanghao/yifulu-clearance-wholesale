import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  ClearanceLotAssetLine,
  DeliveryMethod,
  FulfillmentMode,
} from "../../generated/contracts";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatCategory,
} from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  Product,
  ProductStatus,
  SupplierItem,
  ToastMessage,
} from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import { FulfillmentModeFields } from "./FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "./ProductGalleryUploader";
import {
  adjustMerchantStock,
  createClearanceLot,
  formatMerchantError,
  isAbortError,
  loadMerchantClearanceLotsPage,
  loadMerchantStorefront,
  loadMerchantSuppliers,
  loadSceneCategories,
  resubmitMerchantListing,
  reviseClearanceLot,
  suspendMerchantListing,
  uploadProductImage,
  type ClearanceLotRecord,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  formatDateTimeInput,
  price,
} from "./shared";

type LotTab = "all" | "published" | "pending" | "suspended" | "rejected";

const CONDITION_OPTIONS: Array<{
  code: string;
  label: string;
  pill: string;
  defaultDefects: string;
}> = [
  {
    code: "NEW_OVERSTOCK",
    label: "全新尾货",
    pill: "全新尾货",
    defaultDefects: "全新未拆封库存尾货，包装完好功能正常",
  },
  {
    code: "DISPLAY_SAMPLE",
    label: "门店撤场9成新",
    pill: "门店撤场9成新",
    defaultDefects: "门店撤场陈列样品，约9成新，通电功能正常",
  },
  {
    code: "USED_EQUIPMENT",
    label: "闲置设备",
    pill: "闲置设备",
    defaultDefects: "成色良好，正常商业使用痕迹，无结构性损坏",
  },
  {
    code: "OTHER",
    label: "轻微瑕疵",
    pill: "轻微瑕疵",
    defaultDefects: "外观有轻微使用划痕或外箱破损，不影响正常使用",
  },
  {
    code: "MIXED_ASSETS",
    label: "整店撤场打包",
    pill: "整店撤场打包",
    defaultDefects: "整店撤场打包物资，按清单现场清点交接",
  },
];

const CLEARANCE_UNIT_PILLS = ["台", "件", "组", "套", "箱"];
const EXPIRY_DAY_PILLS = [7, 15, 30, 60];
const STANDARD_OWNERSHIP_DECLARATION =
  "商家承诺对处置物品享有合法完整处分权，无权属争议";

const conditionLabel = (code: string) =>
  CONDITION_OPTIONS.find((item) => item.code === code)?.label ?? code;

const lotVisualProduct = (lot: ClearanceLotRecord): Product => ({
  id: lot.lotId,
  listingId: lot.listingId,
  stockId: lot.stockId,
  title: lot.title,
  mode: "clearance",
  category: lot.category,
  merchantName: "",
  merchantId: lot.merchantId,
  price: lot.unitOrLotPriceCents / 100,
  stock: lot.hasInventory ? Math.max(0, lot.onHand - lot.reserved) : 0,
  sold: lot.hasInventory ? lot.sold : 0,
  updatedAt: "—",
  cover: "清",
  accent: "orange",
  condition: conditionLabel(lot.disclosure.condition),
  status: lot.listingState,
  imageUrl: lot.imageUrl,
});

const statusTone = (state: ProductStatus) => {
  if (state === "PUBLISHED") return "green";
  if (state === "PENDING_REVIEW") return "orange";
  if (state === "REJECTED") return "red";
  return "gray";
};

const statusLabel = (state: ProductStatus) => {
  if (state === "PUBLISHED") return "在售";
  if (state === "PENDING_REVIEW") return "待审核";
  if (state === "REJECTED") return "已驳回";
  return "已下架";
};

const fallbackMockLots = (
  products: Product[],
  merchantId: string,
  canReadInventory: boolean,
): ClearanceLotRecord[] =>
  products
    .filter((item) => item.mode === "clearance")
    .map((item) => ({
      lotId: item.id,
      listingId: item.listingId || item.id,
      stockId: item.stockId || item.id,
      merchantId: item.merchantId || merchantId,
      title: item.title,
      category: item.category,
      saleMode: item.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE",
      assets: [
        {
          assetRef: `AST-${item.id.toUpperCase()}`,
          name: item.title,
          quantity: item.saleMode === "TAKE_ALL" ? 1 : Math.max(1, item.stock),
          unit: item.unit || "台",
        },
      ],
      unitOrLotPriceCents: Math.round(item.price * 100),
      negotiable: true,
      disclosure: {
        condition: "USED_EQUIPMENT",
        defects: item.condition || "外观轻微使用痕迹，功能正常",
        manufactureYear: 2024,
        publicLocation: "深圳总仓",
        images: ["mock_evidence_1"],
        handoverTerms: "支持现场验机点交或物流直发",
        afterSalesTerms: "按披露现状交接，签收前可核验清单",
        policyVersion: "vNext-D-2026",
        ownershipDeclaration: STANDARD_OWNERSHIP_DECLARATION,
      },
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      fulfillmentMode:
        item.stockSource === "DROPSHIP"
          ? "SUPPLIER_DROPSHIP"
          : "COMPANY_WAREHOUSE",
      supplierId: item.stockSource === "DROPSHIP" ? "sup-demo-1" : "",
      supplierSkuCode: "",
      supplierCostCents: null,
      lotVersion: item.contentVersion ?? 0,
      listingState: item.status,
      listingVersion: item.listingVersion ?? 0,
      reviewReason: item.reason ?? "",
      publishedAt: null,
      hasInventory: canReadInventory,
      onHand: canReadInventory ? item.stock : 0,
      reserved: 0,
      sold: canReadInventory ? (item.sold ?? 0) : 0,
      inventoryVersion: item.inventoryVersion ?? 0,
      imageUrl: item.imageUrl,
    }));

export function ClearanceLotsPage({
  merchantId,
  merchantState,
  products,
  permissions,
  onRefreshProducts,
  onNotify,
}: {
  merchantId?: string;
  merchantState?: string;
  products: Product[];
  permissions?: string[];
  onRefreshProducts?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const effectiveMerchantId =
    merchantId || products[0]?.merchantId || "m-001";
  const canCreate =
    !permissions || permissions.includes("merchant.clearance.create");
  const canEdit =
    !permissions || permissions.includes("merchant.clearance.edit");
  const canReadInventory =
    !permissions ||
    permissions.includes("merchant.inventory.read") ||
    permissions.includes("merchant.inventory.adjust");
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

  const { nextEpoch, branchRequest, isCurrent } =
    useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setCreating(false);
    setEditingLot(null);
    setNextCursor(null);
    setLoadError(null);
    setApprovedCategories([]);
    setSuppliers([]);
    if (api.isLive()) {
      setLots([]);
      setLoading(true);
    } else {
      setLots(fallbackMockLots(products, effectiveMerchantId, canReadInventory));
      setLoading(false);
    }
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
  }, [effectiveMerchantId, canReadInventory, nextEpoch, isCurrent]);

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

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore || !effectiveMerchantId) return;
    const { epoch, signal, finish } = branchRequest();
    setLoadingMore(true);
    try {
      const more = await loadMerchantClearanceLotsPage(effectiveMerchantId, {
        canReadInventory,
        cursor: nextCursor,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setLots((prev) => {
        const seen = new Set(prev.map((item) => item.lotId));
        return [...prev, ...more.items.filter((item) => !seen.has(item.lotId))];
      });
      setNextCursor(more.nextCursor);
    } catch (error) {
      if (isAbortError(error) || !isCurrent(epoch)) return;
      onNotify(formatMerchantError(error, "加载更多清仓批次失败"), "warning");
    } finally {
      finish();
      if (isCurrent(epoch)) setLoadingMore(false);
    }
  };

  const categoryNameMap = useMemo(
    () => new Map(categoryOptions.map((c) => [c.code, c.name])),
    [categoryOptions],
  );
  const supplierNameMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.name])),
    [suppliers],
  );

  const counts = {
    all: lots.length,
    published: lots.filter((l) => l.listingState === "PUBLISHED").length,
    pending: lots.filter((l) => l.listingState === "PENDING_REVIEW").length,
    suspended: lots.filter((l) => l.listingState === "SUSPENDED").length,
    rejected: lots.filter((l) => l.listingState === "REJECTED").length,
  };

  const anyInventoryKnown =
    canReadInventory && (lots.length === 0 || lots.some((l) => l.hasInventory));
  const totalAvailableUnits = lots.reduce(
    (sum, item) =>
      item.hasInventory ? sum + Math.max(0, item.onHand - item.reserved) : sum,
    0,
  );

  const filtered = lots.filter((lot) => {
    if (tab === "published" && lot.listingState !== "PUBLISHED") return false;
    if (tab === "pending" && lot.listingState !== "PENDING_REVIEW") return false;
    if (tab === "suspended" && lot.listingState !== "SUSPENDED") return false;
    if (tab === "rejected" && lot.listingState !== "REJECTED") return false;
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
            label: "已下架 / 已驳回",
            value: loadError ? "—" : counts.suspended + counts.rejected,
            dot: "red",
            active: tab === "suspended" || tab === "rejected",
            onClick: () =>
              setTab(counts.rejected > 0 ? "rejected" : "suspended"),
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
                      <b>{price(lot.unitOrLotPriceCents / 100)}</b>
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
                        截止 {lot.expiresAt.replace("T", " ").slice(0, 10)}
                      </small>
                    </span>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${statusTone(
                          lot.listingState,
                        )}`}
                      >
                        {statusLabel(lot.listingState)}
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
          onRestock={api.isLive() && isMerchantActive && (!permissions || permissions.includes("merchant.inventory.adjust"))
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

function ClearanceCreateDrawer({
  merchantId,
  categoryOptions,
  approvedCategories,
  suppliers,
  canCreate,
  onClose,
  onCreated,
}: {
  merchantId: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  canCreate: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const seedSuffix = useMemo(() => Date.now().toString(36).toUpperCase(), []);
  const [saleMode, setSaleMode] = useState<"PIECE" | "TAKE_ALL">("PIECE");
  const [fulfillmentMode, setFulfillmentMode] =
    useState<FulfillmentMode>("COMPANY_WAREHOUSE");
  const [supplierId, setSupplierId] = useState(
    () => suppliers.find((s) => s.state === "ACTIVE")?.id ?? "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState("");
  const [supplierCostYuan, setSupplierCostYuan] = useState("");
  const [category, setCategory] = useState(
    () => selectableCategories[0]?.code ?? "EQUIPMENT",
  );
  const [title, setTitle] = useState("");
  const [priceYuan, setPriceYuan] = useState("180.00");
  const [negotiable, setNegotiable] = useState(true);
  const [pieceUnit, setPieceUnit] = useState("台");
  const [initialStock, setInitialStock] = useState("10");
  const [bundleAssets, setBundleAssets] = useState<
    Array<{ name: string; quantity: string; unit: string }>
  >([
    { name: "", quantity: "4", unit: "台" },
    { name: "", quantity: "6", unit: "组" },
  ]);

  const [condition, setCondition] = useState("NEW_OVERSTOCK");
  const [defects, setDefects] = useState(
    "全新未拆封库存尾货，包装完好功能正常",
  );
  const [sourceLocation, setSourceLocation] = useState("直营仓现场存放");
  const [warrantyTerms, setWarrantyTerms] = useState(
    "按实拍现状交接，提货或签收当场核对数量",
  );
  const [handoverTerms, setHandoverTerms] = useState(
    "支持预约现场看货自提或快递物流直发",
  );
  const [manufactureYear, setManufactureYear] = useState("2024");
  const [ownershipAgreed, setOwnershipAgreed] = useState(true);
  const [showMoreTerms, setShowMoreTerms] = useState(false);
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => new Set(["SHIP", "PICKUP"]),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState("0");
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    30,
  );
  const [expiresAt, setExpiresAt] = useState(() =>
    formatDateTimeInput(new Date(Date.now() + 30 * 86400_000)),
  );
  const [images, setImages] = useState<GalleryImageItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (
      selectableCategories.length > 0 &&
      !selectableCategories.some((c) => c.code === category)
    ) {
      setCategory(selectableCategories[0].code);
    }
  }, [selectableCategories, category]);

  const dirty = Boolean(
    title.trim() ||
      images.length > 0 ||
      supplierSkuCode.trim() ||
      supplierCostYuan.trim() ||
      bundleAssets.some((row) => row.name.trim()),
  );

  const applyExpiryPreset = (days: number) => {
    setSelectedExpiryDays(days);
    setExpiresAt(formatDateTimeInput(new Date(Date.now() + days * 86400_000)));
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张清仓实拍图片");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const next: GalleryImageItem[] = [];
      for (const file of files) {
        const id = api.isLive()
          ? await uploadProductImage(file)
          : `mock_lot_img_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        next.push({
          id,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      setImages((prev) => [...prev, ...next]);
    } catch (cause) {
      setError(formatMerchantError(cause, "实拍图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const toggleDelivery = (method: DeliveryMethod) => {
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && method === "PICKUP") return;
    setDeliveryMethods((prev) => {
      const next = new Set(prev);
      if (next.has(method)) next.delete(method);
      else next.add(method);
      return next;
    });
  };

  const submit = async () => {
    if (!canCreate) {
      setError("当前账号无清仓发布权限或商家尚未激活");
      return;
    }
    if (!ownershipAgreed) {
      setError("请勾选确认对处置物资享有合法完整处分权");
      return;
    }
    if (!category || /[\u4e00-\u9fa5]/.test(category)) {
      setError("请选择有效的清仓分类");
      return;
    }
    if (!title.trim()) {
      setError("请填写清仓批次标题");
      return;
    }
    const priceNum = Number.parseFloat(priceYuan);
    const priceCents = Math.round(priceNum * 100);
    if (!Number.isFinite(priceNum) || priceCents <= 0) {
      setError("请填写大于 0 的销售价格");
      return;
    }
    const feeNum = Number.parseFloat(deliveryFeeYuan);
    if (!Number.isFinite(feeNum) || feeNum < 0) {
      setError("运费不能为负数");
      return;
    }
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && !supplierId.trim()) {
      setError("请选择合作代发供应商");
      return;
    }
    const resolvedCostCents =
      fulfillmentMode === "SUPPLIER_DROPSHIP" && supplierCostYuan.trim()
        ? Math.round(Number.parseFloat(supplierCostYuan) * 100)
        : null;
    if (
      resolvedCostCents !== null &&
      (!Number.isFinite(resolvedCostCents) || resolvedCostCents < 0)
    ) {
      setError("请填写有效的代发结算底价");
      return;
    }
    const activeMethods: DeliveryMethod[] =
      fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(deliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少选择一种交付方式（快递发货 / 到店自提）");
      return;
    }
    const expiryDate = new Date(expiresAt);
    if (
      Number.isNaN(expiryDate.getTime()) ||
      expiryDate.getTime() <= Date.now()
    ) {
      setError("批次截止有效期必须晚于当前时间");
      return;
    }
    if (
      !defects.trim() ||
      !sourceLocation.trim() ||
      !warrantyTerms.trim() ||
      !handoverTerms.trim()
    ) {
      setError("请完整填写成色瑕疵、存放地、交接与售后说明");
      return;
    }
    const yearNum = manufactureYear.trim() ? Number(manufactureYear) : null;
    if (
      yearNum !== null &&
      (!Number.isInteger(yearNum) || yearNum < 1900 || yearNum > 2100)
    ) {
      setError("出厂年份需在 1900 - 2100 之间");
      return;
    }
    if (images.length === 0) {
      setError("请至少上传 1 张清仓实物照片");
      return;
    }

    let assetsPayload: ClearanceLotAssetLine[] = [];
    if (saleMode === "PIECE") {
      const stockQty = Number(initialStock);
      if (!Number.isInteger(stockQty) || stockQty < 1) {
        setError("按件销售的可售数量必须为大于等于 1 的整数");
        return;
      }
      assetsPayload = [
        {
          assetRef: `ITEM-1-${seedSuffix}`,
          name: title.trim(),
          quantity: stockQty,
          unit: pieceUnit.trim() || "件",
        },
      ];
    } else {
      if (bundleAssets.length === 0) {
        setError("整批打包请至少填写 1 项物品清单");
        return;
      }
      for (let i = 0; i < bundleAssets.length; i += 1) {
        const row = bundleAssets[i];
        const nm = row.name.trim();
        const qty = Number(row.quantity);
        const u = row.unit.trim() || "件";
        if (!nm) {
          setError(`请填写第 ${i + 1} 行物品的名称`);
          return;
        }
        if (!Number.isInteger(qty) || qty < 1) {
          setError(`第 ${i + 1} 行物品数量必须为正整数`);
          return;
        }
        assetsPayload.push({
          assetRef: `ITEM-${i + 1}-${seedSuffix}`,
          name: nm,
          quantity: qty,
          unit: u,
        });
      }
    }

    setError("");
    setSubmitting(true);
    try {
      if (api.isLive()) {
        await createClearanceLot({
          merchantId,
          title: title.trim(),
          category,
          saleMode,
          assets: assetsPayload,
          priceCents,
          negotiable,
          disclosure: {
            condition,
            defects: defects.trim(),
            manufactureYear: yearNum,
            publicLocation: sourceLocation.trim(),
            images: images.map((img) => img.id),
            handoverTerms: handoverTerms.trim(),
            afterSalesTerms: warrantyTerms.trim(),
            policyVersion: "vNext-D-2026",
            ownershipDeclaration: STANDARD_OWNERSHIP_DECLARATION,
          },
          deliveryMethods: activeMethods,
          deliveryFeeCents: Math.round(feeNum * 100),
          expiresAt: expiryDate.toISOString(),
          fulfillmentMode,
          supplierId:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
          supplierSkuCode:
            fulfillmentMode === "SUPPLIER_DROPSHIP"
              ? supplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        });
      }
      await onCreated();
    } catch (cause) {
      setError(formatMerchantError(cause, "发布清仓批次失败"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SupplierDrawer
      title="发布清仓批次"
      dirty={dirty}
      busy={submitting || uploading}
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
            onModeChange={(nextMode) => {
              setFulfillmentMode(nextMode);
              if (nextMode === "SUPPLIER_DROPSHIP") {
                setDeliveryMethods(new Set(["SHIP"]));
                if (!supplierId) {
                  const first = suppliers.find((s) => s.state === "ACTIVE");
                  if (first) setSupplierId(first.id);
                }
              }
            }}
            onSupplierIdChange={setSupplierId}
            onSupplierSkuCodeChange={setSupplierSkuCode}
            onSupplierCostYuanChange={setSupplierCostYuan}
          />
        </div>

        <div className="quote-editor-section">
          <h3>售卖方式</h3>
          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={saleMode === "PIECE"}
                onChange={() => setSaleMode("PIECE")}
              />
              <i />
              <span>按件销售（同款逐件购买）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={saleMode === "TAKE_ALL"}
                onChange={() => setSaleMode("TAKE_ALL")}
              />
              <i />
              <span>整批打包（一单打包买断）</span>
            </label>
          </div>

          <div className="quote-field-grid">
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                清仓标题 <em>*</em>
              </span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  saleMode === "TAKE_ALL"
                    ? "例如：门店升级撤场商用冷柜与不锈钢货架整批转让"
                    : "例如：全新尾货铝合金折叠梯 5 步加厚款清仓"
                }
                aria-label="清仓批次标题"
              />
            </label>
            <label className="supplier-form-field">
              <span>
                所属分类 <em>*</em>
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="清仓批次分类"
              >
                {selectableCategories.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name || formatCategory(c.code)}
                  </option>
                ))}
              </select>
            </label>
            <label className="supplier-form-field">
              <span>
                {saleMode === "TAKE_ALL"
                  ? "整批打包总价（元）"
                  : "单件清仓价（元）"}{" "}
                <em>*</em>
              </span>
              <div className="supplier-prefix-input">
                <i>¥</i>
                <input
                  value={priceYuan}
                  inputMode="decimal"
                  onChange={(e) => setPriceYuan(e.target.value)}
                  aria-label="清仓价格"
                />
              </div>
            </label>
            {saleMode === "PIECE" && (
              <>
                <label className="supplier-form-field">
                  <span>
                    可售数量 <em>*</em>
                  </span>
                  <div className="supplier-suffix-input">
                    <input
                      value={initialStock}
                      inputMode="numeric"
                      aria-label="清仓初始库存"
                      onChange={(e) => setInitialStock(e.target.value)}
                    />
                    <i>{pieceUnit || "件"}</i>
                  </div>
                </label>
                <div className="supplier-form-field">
                  <span>
                    计价单位 <em>*</em>
                  </span>
                  <input
                    value={pieceUnit}
                    onChange={(e) => setPieceUnit(e.target.value)}
                    placeholder="台 / 件 / 组"
                    aria-label="按件资产单位"
                  />
                  <div className="quick-pill-bar">
                    {CLEARANCE_UNIT_PILLS.map((pill) => (
                      <button
                        type="button"
                        key={pill}
                        className={`quick-pill ${
                          pieceUnit === pill ? "is-active" : ""
                        }`}
                        onClick={() => setPieceUnit(pill)}
                      >
                        {pill}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={negotiable}
              onChange={(e) => setNegotiable(e.target.checked)}
            />
            <span>支持买家在线议价</span>
          </label>
        </div>

        {saleMode === "TAKE_ALL" && (
          <div className="quote-editor-section">
            <div className="quote-tier-heading">
              <b>整批包含物品明细</b>
              <small>只需填写物品名称、数量与单位</small>
            </div>
            <div className="merchant-asset-list">
              {bundleAssets.map((row, index) => (
                <div className="merchant-asset-row is-simple" key={index}>
                  <input
                    value={row.name}
                    onChange={(e) =>
                      setBundleAssets((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, name: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="物品名称（如：立式双门冷柜 500L）"
                    aria-label={`资产行${index + 1}名称`}
                  />
                  <input
                    value={row.quantity}
                    inputMode="numeric"
                    onChange={(e) =>
                      setBundleAssets((prev) =>
                        prev.map((item, i) =>
                          i === index
                            ? { ...item, quantity: e.target.value }
                            : item,
                        ),
                      )
                    }
                    placeholder="数量"
                    aria-label={`资产行${index + 1}数量`}
                  />
                  <input
                    value={row.unit}
                    onChange={(e) =>
                      setBundleAssets((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, unit: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="单位"
                    aria-label={`资产行${index + 1}单位`}
                  />
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={bundleAssets.length <= 1}
                    onClick={() =>
                      setBundleAssets((prev) =>
                        prev.filter((_, i) => i !== index),
                      )
                    }
                    aria-label={`删除资产行${index + 1}`}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="quote-add-tier"
              onClick={() =>
                setBundleAssets((prev) => [
                  ...prev,
                  { name: "", quantity: "1", unit: "台" },
                ])
              }
            >
              <Icon name="plus" size={15} />
              添加一项物品
            </button>
          </div>
        )}

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>成色等级与实物照片</b>
            <small>点选成色自动填充说明，可按实况微调</small>
          </div>
          <div className="quick-pill-bar mb-10">
            {CONDITION_OPTIONS.map((opt) => (
              <button
                type="button"
                key={opt.code}
                className={`quick-pill ${
                  condition === opt.code ? "is-active" : ""
                }`}
                onClick={() => {
                  setCondition(opt.code);
                  setDefects(opt.defaultDefects);
                }}
              >
                {opt.pill}
              </button>
            ))}
          </div>
          <label className="supplier-form-field">
            <span>
              成色与瑕疵说明 <em>*</em>
            </span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={defects}
              onChange={(e) => setDefects(e.target.value)}
              aria-label="瑕疵说明"
            />
          </label>

          <div className="merchant-check-group mt-10">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>快递发货</span>
            </label>
            <label
              className={`merchant-check-chip ${
                fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
              }`}
            >
              <input
                type="checkbox"
                disabled={fulfillmentMode === "SUPPLIER_DROPSHIP"}
                checked={
                  fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                  deliveryMethods.has("PICKUP")
                }
                onChange={() => toggleDelivery("PICKUP")}
              />
              <span>到店自提</span>
            </label>
            <label className="supplier-form-field merchant-inline-fee">
              <span>运费（元）</span>
              <input
                value={deliveryFeeYuan}
                inputMode="decimal"
                onChange={(e) => setDeliveryFeeYuan(e.target.value)}
                aria-label="清仓运费"
              />
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={(id) =>
              setImages((prev) => {
                const hit = prev.find((img) => img.id === id);
                if (!hit) return prev;
                return [hit, ...prev.filter((img) => img.id !== id)];
              })
            }
            onRemove={(id) =>
              setImages((prev) => prev.filter((item) => item.id !== id))
            }
          />

          <div className="supplier-form-field mt-10">
            <span>清仓截止有效期</span>
            <div className="quick-pill-bar">
              {EXPIRY_DAY_PILLS.map((days) => (
                <button
                  type="button"
                  key={days}
                  className={`quick-pill ${
                    selectedExpiryDays === days ? "is-active" : ""
                  }`}
                  onClick={() => applyExpiryPreset(days)}
                >
                  {days} 天有效
                </button>
              ))}
            </div>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={(e) => {
                setSelectedExpiryDays(null);
                setExpiresAt(e.target.value);
              }}
              aria-label="批次有效期"
            />
          </div>

          <button
            type="button"
            className="optional-toggle-btn mt-10"
            onClick={() => setShowMoreTerms((prev) => !prev)}
          >
            <span>存放地点与交接售后说明（已填默认条款）</span>
            <Icon name="chevron" size={14} />
          </button>
          {showMoreTerms && (
            <div className="quote-field-grid mt-10">
              <label className="supplier-form-field">
                <span>货源存放地点</span>
                <input
                  value={sourceLocation}
                  onChange={(e) => setSourceLocation(e.target.value)}
                  aria-label="货源与存放地"
                />
              </label>
              <label className="supplier-form-field">
                <span>出厂年份（选填）</span>
                <input
                  value={manufactureYear}
                  inputMode="numeric"
                  onChange={(e) => setManufactureYear(e.target.value)}
                  placeholder="如：2024"
                  aria-label="出厂年份"
                />
              </label>
              <label className="supplier-form-field supplier-field-span-2">
                <span>交接说明</span>
                <input
                  value={handoverTerms}
                  onChange={(e) => setHandoverTerms(e.target.value)}
                  aria-label="交接条款"
                />
              </label>
              <label className="supplier-form-field supplier-field-span-2">
                <span>售后说明</span>
                <input
                  value={warrantyTerms}
                  onChange={(e) => setWarrantyTerms(e.target.value)}
                  aria-label="质保与售后条款"
                />
              </label>
            </div>
          )}

          <label className="merchant-agreement-line">
            <input
              type="checkbox"
              checked={ownershipAgreed}
              onChange={(e) => setOwnershipAgreed(e.target.checked)}
            />
            <span>
              我确认本店对所发布清仓物资享有合法完整处分权，无任何权属争议
            </span>
          </label>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={submitting || uploading}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={!canCreate || uploading || submitting}
          onClick={() => void submit()}
        >
          {submitting ? "提交中…" : "确认发布清仓批次"}
        </button>
      </div>
    </SupplierDrawer>
  );
}

function ClearanceReviseDrawer({
  lot,
  suppliers,
  canEdit,
  canReadInventory,
  onClose,
  onResubmit,
  onRestock,
  onRevised,
}: {
  lot: ClearanceLotRecord;
  suppliers: SupplierItem[];
  canEdit: boolean;
  canReadInventory: boolean;
  onClose: () => void;
  onResubmit: () => Promise<void>;
  onRestock?: (quantity: number, reason: string) => Promise<void>;
  onRevised: (autoSuspended: boolean) => Promise<void>;
}) {
  const initialPriceYuan = (lot.unitOrLotPriceCents / 100).toFixed(2);
  const initialFeeYuan = (lot.deliveryFeeCents / 100).toFixed(2);
  const initialCostYuan =
    lot.supplierCostCents != null
      ? (lot.supplierCostCents / 100).toFixed(2)
      : "";
  const [title, setTitle] = useState(lot.title);
  const [priceYuan, setPriceYuan] = useState(initialPriceYuan);
  const [negotiable, setNegotiable] = useState(lot.negotiable);
  const [condition, setCondition] = useState(lot.disclosure.condition);
  const [defects, setDefects] = useState(lot.disclosure.defects);
  const [sourceLocation, setSourceLocation] = useState(
    lot.disclosure.publicLocation,
  );
  const [warrantyTerms, setWarrantyTerms] = useState(
    lot.disclosure.afterSalesTerms,
  );
  const [handoverTerms, setHandoverTerms] = useState(
    lot.disclosure.handoverTerms,
  );
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>(
    lot.fulfillmentMode,
  );
  const [supplierId, setSupplierId] = useState(
    () =>
      lot.supplierId || suppliers.find((s) => s.state === "ACTIVE")?.id || "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState(lot.supplierSkuCode);
  const [supplierCostYuan, setSupplierCostYuan] = useState(initialCostYuan);
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () =>
      lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? new Set(["SHIP"])
        : new Set(lot.deliveryMethods),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState(initialFeeYuan);
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    null,
  );
  const [expiresAt, setExpiresAt] = useState(() => {
    const parsed = new Date(lot.expiresAt);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()) {
      return formatDateTimeInput(parsed);
    }
    return formatDateTimeInput(new Date(Date.now() + 15 * 86400_000));
  });
  const [images, setImages] = useState<GalleryImageItem[]>(() =>
    lot.disclosure.images.map((id, idx) => ({
      id,
      name: `实拍图 ${idx + 1}`,
      previewUrl: idx === 0 ? lot.imageUrl : undefined,
    })),
  );
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [restockQuantity, setRestockQuantity] = useState("1");
  const [restockReason, setRestockReason] = useState("");
  const showStock = canReadInventory && lot.hasInventory;
  const isPublished = lot.listingState === "PUBLISHED";
  const isSoldTakeAll = showStock && lot.saleMode === "TAKE_ALL" && lot.sold > 0;
  const hasReserved = showStock && lot.reserved > 0;
  const canEditFields = canEdit && !isSoldTakeAll && !hasReserved;
  const notExpired =
    !lot.expiresAt || new Date(lot.expiresAt).getTime() > Date.now();

  const dirty =
    canEditFields &&
    (title !== lot.title ||
      priceYuan !== initialPriceYuan ||
      negotiable !== lot.negotiable ||
      condition !== lot.disclosure.condition ||
      defects !== lot.disclosure.defects ||
      sourceLocation !== lot.disclosure.publicLocation ||
      warrantyTerms !== lot.disclosure.afterSalesTerms ||
      handoverTerms !== lot.disclosure.handoverTerms ||
      fulfillmentMode !== lot.fulfillmentMode ||
      supplierSkuCode !== lot.supplierSkuCode ||
      supplierCostYuan !== initialCostYuan ||
      deliveryFeeYuan !== initialFeeYuan ||
      selectedExpiryDays !== null ||
      images.map((i) => i.id).join(",") !== lot.disclosure.images.join(","));

  const applyExpiryPreset = (days: number) => {
    setSelectedExpiryDays(days);
    setExpiresAt(formatDateTimeInput(new Date(Date.now() + days * 86400_000)));
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多保留 8 张实拍图片");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const added: GalleryImageItem[] = [];
      for (const f of files) {
        const id = api.isLive()
          ? await uploadProductImage(f)
          : `mock_rev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        added.push({
          id,
          name: f.name,
          previewUrl: URL.createObjectURL(f),
        });
      }
      setImages((prev) => [...prev, ...added]);
    } catch (cause) {
      setError(formatMerchantError(cause, "图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const submitRevise = async () => {
    if (!canEditFields) return;
    const priceNum = Number.parseFloat(priceYuan);
    const priceCents = Math.round(priceNum * 100);
    if (!title.trim() || !Number.isFinite(priceNum) || priceCents <= 0) {
      setError("请填写有效标题与大于 0 的价格");
      return;
    }
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError("截止有效期必须晚于当前时间");
      return;
    }
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && !supplierId.trim()) {
      setError("请选择合作代发供应商");
      return;
    }
    const resolvedCostCents =
      fulfillmentMode === "SUPPLIER_DROPSHIP" && supplierCostYuan.trim()
        ? Math.round(Number.parseFloat(supplierCostYuan) * 100)
        : null;
    if (
      resolvedCostCents !== null &&
      (!Number.isFinite(resolvedCostCents) || resolvedCostCents < 0)
    ) {
      setError("请填写有效的代发结算底价");
      return;
    }
    const activeMethods: DeliveryMethod[] =
      fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(deliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少保留一种交付方式");
      return;
    }
    if (images.length === 0) {
      setError("请至少保留 1 张实拍图片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (api.isLive()) {
        if (isPublished) {
          await suspendMerchantListing(lot.listingId, "商家下架调整清仓信息");
        }
        await reviseClearanceLot({
          lotId: lot.lotId,
          expectedVersion: lot.lotVersion,
          title: title.trim(),
          priceCents,
          negotiable,
          disclosure: {
            condition,
            defects: defects.trim(),
            manufactureYear: lot.disclosure.manufactureYear ?? null,
            publicLocation: sourceLocation.trim(),
            images: images.map((img) => img.id),
            handoverTerms: handoverTerms.trim(),
            afterSalesTerms: warrantyTerms.trim(),
            policyVersion: lot.disclosure.policyVersion || "vNext-D-2026",
            ownershipDeclaration:
              lot.disclosure.ownershipDeclaration ??
              STANDARD_OWNERSHIP_DECLARATION,
          },
          deliveryMethods: activeMethods,
          deliveryFeeCents: Math.round(
            (Number.parseFloat(deliveryFeeYuan) || 0) * 100,
          ),
          expiresAt: expiry.toISOString(),
          fulfillmentMode,
          supplierId:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
          supplierSkuCode:
            fulfillmentMode === "SUPPLIER_DROPSHIP"
              ? supplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        });
      }
      await onRevised(isPublished);
    } catch (cause) {
      setError(formatMerchantError(cause, "修订清仓批次失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title="编辑清仓批次"
      subtitle={`${statusLabel(lot.listingState)} · ${
        lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"
      }`}
      dirty={dirty}
      busy={busy || uploading}
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-product-summary">
          <MerchantProductVisual product={lotVisualProduct(lot)} />
          <div>
            <b>{lot.title}</b>
            <span>
              <CopyId id={lot.lotId} />
            </span>
            <small>{formatCategory(lot.category)}</small>
          </div>
        </div>
        <div className="merchant-stat-boxes">
          <div>
            <span>当前可售</span>
            <b className={showStock ? "is-accent" : "is-muted"}>
              {showStock ? Math.max(0, lot.onHand - lot.reserved) : "—"}
            </b>
          </div>
          <div>
            <span>锁定待发</span>
            <b className={showStock ? "" : "is-muted"}>
              {showStock ? lot.reserved : "—"}
            </b>
          </div>
          <div>
            <span>已售出</span>
            <b className={showStock ? "" : "is-muted"}>
              {showStock ? lot.sold : "—"}
            </b>
          </div>
          <div>
            <span>实物总数</span>
            <b className={showStock ? "" : "is-muted"}>
              {showStock ? lot.onHand : "—"}
            </b>
          </div>
        </div>

        {showStock && !!lot.frozenLegacyRestockQuota && <p>待运营逐件核实的旧额度 {lot.frozenLegacyRestockQuota}</p>}
        {showStock && <p>退款可返仓额度 {lot.refundRestockQuota ?? 0}</p>}
        {showStock && onRestock && (lot.refundRestockQuota ?? 0) > 0 && (
          <div className="form-grid">
            <label>核实返仓数量<input type="number" min={1} max={lot.refundRestockQuota}
              value={restockQuantity} onChange={(event) => setRestockQuantity(event.target.value)} /></label>
            <label>返仓原因<input value={restockReason} onChange={(event) => setRestockReason(event.target.value)} /></label>
            <button type="button" disabled={busy || !restockReason.trim() || !Number.isInteger(Number(restockQuantity)) ||
              Number(restockQuantity) < 1 || Number(restockQuantity) > (lot.refundRestockQuota ?? 0)}
              onClick={async () => {
                setBusy(true);
                try { await onRestock(Number(restockQuantity), restockReason.trim()); }
                catch (cause) { setError(formatMerchantError(cause, "返仓登记失败")); }
                finally { setBusy(false); }
              }}>确认实物返仓</button>
          </div>
        )}
        {!canReadInventory && (
          <div className="supplier-readonly-note mb-12">
            <Icon name="shield" size={16} />
            <span>当前岗位无库存查看权限，库存数量不予展示。</span>
          </div>
        )}

        {isPublished && canEditFields && (
          <div className="supplier-readonly-note mb-12">
            <Icon name="shield" size={16} />
            <span>保存修改将自动下架并重新送审</span>
          </div>
        )}
        {(hasReserved || isSoldTakeAll) && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {hasReserved
              ? "当前存在未发完订单锁定库存，暂不可修改批次内容"
              : "整批打包批次已售出，不可修改"}
          </div>
        )}
        {lot.reviewReason && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            审核说明：{lot.reviewReason}
          </div>
        )}

        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
            disabled={!canEditFields}
            onModeChange={(nextMode) => {
              setFulfillmentMode(nextMode);
              if (nextMode === "SUPPLIER_DROPSHIP") {
                setDeliveryMethods(new Set(["SHIP"]));
                if (!supplierId) {
                  const first = suppliers.find((s) => s.state === "ACTIVE");
                  if (first) setSupplierId(first.id);
                }
              }
            }}
            onSupplierIdChange={setSupplierId}
            onSupplierSkuCodeChange={setSupplierSkuCode}
            onSupplierCostYuanChange={setSupplierCostYuan}
          />
        </div>

        <div className="quote-editor-section">
          <h3>包含物品明细</h3>
          <div className="order-line-list">
            {lot.assets.map((asset) => (
              <div key={asset.assetRef}>
                <span>
                  <b>{asset.name}</b>
                </span>
                <b>
                  {asset.quantity} {asset.unit}
                </b>
              </div>
            ))}
          </div>
        </div>

        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>批次标题</span>
            <input
              value={title}
              readOnly={!canEditFields}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="supplier-form-field">
            <span>
              {lot.saleMode === "TAKE_ALL" ? "整批价格（元）" : "单件价格（元）"}
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={priceYuan}
                readOnly={!canEditFields}
                inputMode="decimal"
                onChange={(e) => setPriceYuan(e.target.value)}
              />
            </div>
          </label>
          <label className="supplier-form-field">
            <span>单笔运费（元）</span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={deliveryFeeYuan}
                readOnly={!canEditFields}
                inputMode="decimal"
                onChange={(e) => setDeliveryFeeYuan(e.target.value)}
              />
            </div>
          </label>

          <div className="supplier-form-field supplier-field-span-2">
            <span>成色等级</span>
            <div className="quick-pill-bar">
              {CONDITION_OPTIONS.map((opt) => (
                <button
                  type="button"
                  key={opt.code}
                  disabled={!canEditFields}
                  className={`quick-pill ${
                    condition === opt.code ? "is-active" : ""
                  }`}
                  onClick={() => setCondition(opt.code)}
                >
                  {opt.pill}
                </button>
              ))}
            </div>
          </div>

          <div className="supplier-form-field supplier-field-span-2">
            <span>截止有效期</span>
            {canEditFields && (
              <div className="quick-pill-bar">
                {EXPIRY_DAY_PILLS.map((days) => (
                  <button
                    type="button"
                    key={days}
                    className={`quick-pill ${
                      selectedExpiryDays === days ? "is-active" : ""
                    }`}
                    onClick={() => applyExpiryPreset(days)}
                  >
                    顺延 {days} 天
                  </button>
                ))}
              </div>
            )}
            <input
              type="datetime-local"
              value={expiresAt}
              readOnly={!canEditFields}
              onChange={(e) => {
                setSelectedExpiryDays(null);
                setExpiresAt(e.target.value);
              }}
            />
          </div>

          <label className="supplier-form-field supplier-field-span-2">
            <span>成色与瑕疵说明</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={defects}
              readOnly={!canEditFields}
              onChange={(e) => setDefects(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>货源存放地点</span>
            <input
              value={sourceLocation}
              readOnly={!canEditFields}
              onChange={(e) => setSourceLocation(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>交接说明</span>
            <input
              value={handoverTerms}
              readOnly={!canEditFields}
              onChange={(e) => setHandoverTerms(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>售后说明</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={warrantyTerms}
              readOnly={!canEditFields}
              onChange={(e) => setWarrantyTerms(e.target.value)}
            />
          </label>
        </div>

        <div className="quote-editor-section">
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              disabled={!canEditFields}
              checked={negotiable}
              onChange={(e) => setNegotiable(e.target.checked)}
            />
            <span>支持买家在线议价</span>
          </label>
          <div className="merchant-check-group mt-10">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                disabled={!canEditFields}
                checked={deliveryMethods.has("SHIP")}
                onChange={() =>
                  setDeliveryMethods((prev) => {
                    const next = new Set(prev);
                    if (next.has("SHIP")) next.delete("SHIP");
                    else next.add("SHIP");
                    return next;
                  })
                }
              />
              <span>快递发货</span>
            </label>
            <label
              className={`merchant-check-chip ${
                fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
              }`}
            >
              <input
                type="checkbox"
                disabled={
                  !canEditFields || fulfillmentMode === "SUPPLIER_DROPSHIP"
                }
                checked={
                  fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                  deliveryMethods.has("PICKUP")
                }
                onChange={() =>
                  setDeliveryMethods((prev) => {
                    const next = new Set(prev);
                    if (next.has("PICKUP")) next.delete("PICKUP");
                    else next.add("PICKUP");
                    return next;
                  })
                }
              />
              <span>到店自提</span>
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
            listingId={lot.listingId}
            isPublished={isPublished}
            notExpired={notExpired}
            disabled={!canEditFields}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={(id) =>
              setImages((prev) => {
                const hit = prev.find((img) => img.id === id);
                if (!hit) return prev;
                return [hit, ...prev.filter((img) => img.id !== id)];
              })
            }
            onRemove={(id) =>
              setImages((prev) => prev.filter((img) => img.id !== id))
            }
          />
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busy || uploading}
          onClick={onClose}
        >
          关闭
        </button>
        {(lot.listingState === "SUSPENDED" ||
          lot.listingState === "REJECTED") &&
          canEdit && (
            <button
              type="button"
              className="supplier-outline-button"
              disabled={busy}
              onClick={() => void onResubmit()}
            >
              直接重新提审
            </button>
          )}
        {canEditFields && (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={busy || uploading}
            onClick={() => void submitRevise()}
          >
            {busy
              ? "提交中…"
              : isPublished
                ? "下架并保存修改"
                : "保存修订并重新送审"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
