import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import type {
  ClearanceLotAssetLine,
  DeliveryMethod,
} from "../../generated/contracts";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { CopyId, EmptyState, Icon, formatCategory } from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  Product,
  ProductStatus,
  ToastMessage,
} from "../../types";
import {
  createClearanceLot,
  formatMerchantError,
  loadMerchantClearanceLots,
  loadMerchantStorefront,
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
    pill: "整店撤场",
    defaultDefects: "整店撤场打包物资，按清单现场清点交接",
  },
];

const CLEARANCE_UNIT_PILLS = ["台", "件", "组", "套", "箱"];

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
  stock: Math.max(0, lot.onHand - lot.reserved),
  sold: lot.sold,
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
        ownershipDeclaration: "商家承诺对处置资产享有合法处分权且无权属争议",
      },
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      lotVersion: item.contentVersion ?? 0,
      listingState: item.status,
      listingVersion: item.listingVersion ?? 0,
      reviewReason: item.reason ?? "",
      publishedAt: null,
      onHand: item.stock,
      reserved: 0,
      sold: item.sold ?? 0,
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
    api.isLive() ? [] : fallbackMockLots(products, effectiveMerchantId),
  );
  const [loading, setLoading] = useState(() => api.isLive());
  const [tab, setTab] = useState<LotTab>("all");
  const [query, setQuery] = useState("");
  const [saleModeFilter, setSaleModeFilter] = useState("ALL");
  const [creating, setCreating] = useState(false);
  const [editingLot, setEditingLot] = useState<ClearanceLotRecord | null>(null);
  const [busyLotId, setBusyLotId] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  const [approvedCategories, setApprovedCategories] = useState<string[]>([]);

  const reload = useCallback(async () => {
    if (!api.isLive()) return;
    setLoading((prev) => prev);
    try {
      const data = await loadMerchantClearanceLots(
        effectiveMerchantId,
        canReadInventory,
      );
      setLots(data);
    } catch (error) {
      onNotify(formatMerchantError(error, "加载清仓批次列表失败"), "warning");
    } finally {
      setLoading(false);
    }
  }, [effectiveMerchantId, canReadInventory, onNotify]);

  useEffect(() => {
    if (!api.isLive()) {
      setLots(fallbackMockLots(products, effectiveMerchantId));
    }
  }, [products, effectiveMerchantId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadSceneCategories("CLEARANCE").catch(() => [] as CategoryOption[]),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId).catch(() => null)
        : Promise.resolve(null),
    ]).then(([cats, shop]) => {
      if (cancelled) return;
      setCategoryOptions(cats);
      if (shop?.categories?.length) {
        setApprovedCategories(shop.categories);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveMerchantId]);

  const categoryNameMap = useMemo(
    () => new Map(categoryOptions.map((c) => [c.code, c.name])),
    [categoryOptions],
  );

  const counts = {
    all: lots.length,
    published: lots.filter((l) => l.listingState === "PUBLISHED").length,
    pending: lots.filter((l) => l.listingState === "PENDING_REVIEW").length,
    suspended: lots.filter((l) => l.listingState === "SUSPENDED").length,
    rejected: lots.filter((l) => l.listingState === "REJECTED").length,
  };
  const totalAvailableUnits = lots.reduce(
    (sum, item) => sum + Math.max(0, item.onHand - item.reserved),
    0,
  );

  const filtered = lots.filter((lot) => {
    if (tab === "published" && lot.listingState !== "PUBLISHED") return false;
    if (tab === "pending" && lot.listingState !== "PENDING_REVIEW") return false;
    if (tab === "suspended" && lot.listingState !== "SUSPENDED") return false;
    if (tab === "rejected" && lot.listingState !== "REJECTED") return false;
    if (saleModeFilter !== "ALL" && lot.saleMode !== saleModeFilter)
      return false;
    if (query) {
      const hay = `${lot.title}${lot.lotId}${lot.category}${
        categoryNameMap.get(lot.category) ?? ""
      }${lot.assets.map((a) => `${a.assetRef}${a.name}`).join("")}`;
      if (!hay.toLowerCase().includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const handleSuspend = async (lot: ClearanceLotRecord) => {
    if (!canEdit) {
      onNotify("当前岗位无清仓批次下架权限", "warning");
      return;
    }
    setBusyLotId(lot.lotId);
    try {
      if (api.isLive()) {
        await suspendMerchantListing(lot.listingId, "商家主动下架维护");
      }
      setLots((prev) =>
        prev.map((item) =>
          item.lotId === lot.lotId
            ? {
                ...item,
                listingState: "SUSPENDED",
                listingVersion: item.listingVersion + 1,
                reviewReason: "商家主动下架维护",
              }
            : item,
        ),
      );
      await onRefreshProducts?.();
      onNotify("清仓批次已下架，现在可执行内容或价格修订", "success");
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
    <div
      className={`supplier-list-page clearance-lots-page ${
        creating || editingLot ? "has-supplier-drawer" : ""
      }`}
    >
      <SupplierPageHeading
        title="清仓批次管理"
        action={
          <>
            <button
              className="supplier-outline-button"
              onClick={() => void reload()}
            >
              <Icon name="refresh" size={15} />
              刷新
            </button>
            <button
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
            value: counts.all,
            onClick: () => setTab("all"),
          },
          {
            label: "在售中",
            value: counts.published,
            dot: "green",
            onClick: () => setTab("published"),
          },
          {
            label: "待平台审核",
            value: counts.pending,
            dot: "orange",
            onClick: () => setTab("pending"),
          },
          {
            label: "已下架 / 已驳回",
            value: counts.suspended + counts.rejected,
            dot: "red",
            onClick: () =>
              setTab(counts.rejected > 0 ? "rejected" : "suspended"),
          },
          {
            label: "当前可售库存",
            value: totalAvailableUnits,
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
            placeholder="搜索清仓商品标题 / 物品名称"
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
        <span className="supplier-filter-spacer" />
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
        {loading ? (
          <SupplierTableSkeleton rows={6} />
        ) : (
          <div className="supplier-table clearance-lots-table">
            <div className="supplier-table-head">
              <span>清仓商品与明细</span>
              <span>售卖方式</span>
              <span>价格</span>
              <span>可售库存 / 锁定待发</span>
              <span>成色与截止时间</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {filtered.map((lot) => {
              const available = Math.max(0, lot.onHand - lot.reserved);
              const busy = busyLotId === lot.lotId;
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
                      <small>
                        {categoryNameMap.get(lot.category) ??
                          formatCategory(lot.category)}{" "}
                        ·{" "}
                        {lot.saleMode === "TAKE_ALL"
                          ? `含 ${lot.assets.length} 项打包物品`
                          : `单品按${lot.assets[0]?.unit ?? "件"}售卖`}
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
                    <b>可售 {available}</b>
                    <small>
                      锁定待发 {lot.reserved} · 已售 {lot.sold}
                    </small>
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
                      onClick={() => {
                        setCreating(false);
                        setEditingLot(lot);
                      }}
                    >
                      {lot.listingState === "PUBLISHED" ? "查看详情" : "编辑批次"}
                    </button>
                    {lot.listingState === "PUBLISHED" && (
                      <button
                        className="is-danger"
                        disabled={!canEdit || busy}
                        onClick={() => void handleSuspend(lot)}
                      >
                        {busy ? "处理中…" : "下架"}
                      </button>
                    )}
                    {(lot.listingState === "SUSPENDED" ||
                      lot.listingState === "REJECTED") && (
                      <button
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
                desc="点击右上角「发布清仓批次」可创建按件清仓或整批买断批次"
              />
            )}
          </div>
        )}
      </section>

      {creating && (
        <ClearanceCreateDrawer
          merchantId={effectiveMerchantId}
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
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
          canEdit={canEdit}
          onClose={() => setEditingLot(null)}
          onSuspendFirst={async () => {
            await handleSuspend(editingLot);
            setEditingLot((prev) =>
              prev ? { ...prev, listingState: "SUSPENDED" } : null,
            );
          }}
          onResubmit={async () => {
            await handleResubmit(editingLot);
            setEditingLot(null);
          }}
          onRevised={async () => {
            setEditingLot(null);
            await reload();
            await onRefreshProducts?.();
            onNotify("清仓批次已修订并重新提交平台审核", "success");
          }}
        />
      )}
    </div>
  );
}

interface UploadedImage {
  id: string;
  name: string;
  previewUrl?: string;
}

function ClearanceCreateDrawer({
  merchantId,
  categoryOptions,
  approvedCategories,
  canCreate,
  onClose,
  onCreated,
}: {
  merchantId: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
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
  const [ownershipDeclaration, setOwnershipDeclaration] = useState(
    "商家承诺对处置物品享有合法完整处分权，无权属争议",
  );
  const [showMoreTerms, setShowMoreTerms] = useState(false);
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => new Set(["SHIP", "PICKUP"]),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState("0");
  const [expiresAt, setExpiresAt] = useState(() =>
    formatDateTimeInput(new Date(Date.now() + 30 * 86400_000)),
  );
  const [images, setImages] = useState<UploadedImage[]>([]);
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

  useEffect(() => {
    return () => {
      images.forEach((img) => {
        if (img.previewUrl) URL.revokeObjectURL(img.previewUrl);
      });
    };
  }, [images]);

  const onSelectFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    event.target.value = "";
    if (images.length + files.length > 12) {
      setError("最多可上传 12 张清仓实拍凭证图");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const next: UploadedImage[] = [];
      for (const file of files) {
        const id = api.isLive()
          ? await uploadProductImage(file)
          : `mock_lot_img_${Date.now()}`;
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

  const toggleDelivery = (method: "SHIP" | "PICKUP") => {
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
    if (!category || /[\u4e00-\u9fa5]/.test(category)) {
      setError("请选择合法的清仓类目编码");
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
    if (deliveryMethods.size === 0) {
      setError("请至少选择一种交付方式（物流发货 / 到店自提）");
      return;
    }
    const expiryDate = new Date(expiresAt);
    if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= Date.now()) {
      setError("批次截止有效期必须晚于当前时间");
      return;
    }
    if (!defects.trim() || !sourceLocation.trim() || !warrantyTerms.trim() || !handoverTerms.trim()) {
      setError("请完整填写瑕疵说明、货源所在地、质保条款与交接说明");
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
      setError("请至少上传 1 张清仓实物图片（PNG/JPEG）");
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
            ownershipDeclaration: ownershipDeclaration.trim() || null,
          },
          deliveryMethods: Array.from(deliveryMethods),
          deliveryFeeCents: Math.round(feeNum * 100),
          expiresAt: expiryDate.toISOString(),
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
      subtitle="极速填写物品与实拍图，默认 30 天有效，审核通过后公开售卖"
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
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
              <span>按件销售（同款物品逐件购买）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={saleMode === "TAKE_ALL"}
                onChange={() => setSaleMode("TAKE_ALL")}
              />
              <i />
              <span>整批打包（多件物品一单打包买断）</span>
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
                {saleMode === "TAKE_ALL" ? "整批打包总价（元）" : "单件清仓价（元）"}{" "}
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
            <b>成色与实物照片</b>
            <small>点选成色自动填充说明，也可按实际微调</small>
          </div>
          <div className="quick-pill-bar mb-10">
            {CONDITION_OPTIONS.slice(0, 4).map((opt) => (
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

          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>快递发货</span>
            </label>
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("PICKUP")}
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

          <div className="merchant-upload-box">
            <label className="merchant-upload-trigger">
              <input
                type="file"
                accept="image/png,image/jpeg"
                multiple
                disabled={uploading || images.length >= 12}
                onChange={(e) => void onSelectFiles(e)}
                aria-label="上传清仓实拍图"
              />
              <Icon name="plus" size={16} />
              <span>
                {uploading
                  ? "正在上传实拍图…"
                  : `上传实物照片（已传 ${images.length}/12 张）`}
              </span>
            </label>
            {images.length > 0 && (
              <div className="merchant-upload-grid">
                {images.map((img) => (
                  <div className="merchant-upload-thumb" key={img.id}>
                    {img.previewUrl && <img src={img.previewUrl} alt={img.name} />}
                    <span>{img.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setImages((prev) =>
                          prev.filter((item) => item.id !== img.id),
                        )
                      }
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className="optional-toggle-btn"
            onClick={() => setShowMoreTerms((prev) => !prev)}
          >
            <span>更多交接与有效期设置（默认 30 天有效）</span>
            <Icon name="chevron" size={14} />
          </button>
          {showMoreTerms && (
            <div className="quote-field-grid mt-10">
              <label className="supplier-form-field">
                <span>截止有效期</span>
                <input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  aria-label="批次有效期"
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
                <span>货源存放地点</span>
                <input
                  value={sourceLocation}
                  onChange={(e) => setSourceLocation(e.target.value)}
                  aria-label="货源与存放地"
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
              <label className="supplier-form-field supplier-field-span-2">
                <span>权属承诺</span>
                <input
                  value={ownershipDeclaration}
                  onChange={(e) => setOwnershipDeclaration(e.target.value)}
                  aria-label="权属声明"
                />
              </label>
            </div>
          )}
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button className="supplier-outline-button" onClick={onClose}>
          取消
        </button>
        <button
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
  canEdit,
  onClose,
  onSuspendFirst,
  onResubmit,
  onRevised,
}: {
  lot: ClearanceLotRecord;
  canEdit: boolean;
  onClose: () => void;
  onSuspendFirst: () => Promise<void>;
  onResubmit: () => Promise<void>;
  onRevised: () => Promise<void>;
}) {
  const [title, setTitle] = useState(lot.title);
  const [priceYuan, setPriceYuan] = useState(
    (lot.unitOrLotPriceCents / 100).toFixed(2),
  );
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
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => new Set(lot.deliveryMethods),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState(
    (lot.deliveryFeeCents / 100).toFixed(2),
  );
  const [expiresAt, setExpiresAt] = useState(() => {
    const parsed = new Date(lot.expiresAt);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()) {
      return formatDateTimeInput(parsed);
    }
    return formatDateTimeInput(new Date(Date.now() + 14 * 86400_000));
  });
  const [imageIds, setImageIds] = useState<string[]>(lot.disclosure.images);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isPublished = lot.listingState === "PUBLISHED";
  const isSoldTakeAll = lot.saleMode === "TAKE_ALL" && lot.sold > 0;
  const hasReserved = lot.reserved > 0;
  const canReviseNow =
    canEdit && !isPublished && !isSoldTakeAll && !hasReserved;

  const onUploadMore = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (!files.length) return;
    if (imageIds.length + files.length > 12) {
      setError("最多保留 12 张披露图片");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const added: string[] = [];
      for (const f of files) {
        const id = api.isLive()
          ? await uploadProductImage(f)
          : `mock_rev_${Date.now()}`;
        added.push(id);
      }
      setImageIds((prev) => [...prev, ...added]);
    } catch (cause) {
      setError(formatMerchantError(cause, "图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const submitRevise = async () => {
    if (!canReviseNow) return;
    const priceNum = Number.parseFloat(priceYuan);
    const priceCents = Math.round(priceNum * 100);
    if (!title.trim() || !Number.isFinite(priceNum) || priceCents <= 0) {
      setError("请填写有效标题与正数价格");
      return;
    }
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError("截止有效期必须晚于当前时间");
      return;
    }
    if (deliveryMethods.size === 0) {
      setError("请至少保留一种交付方式");
      return;
    }
    if (imageIds.length === 0) {
      setError("至少保留 1 张实拍凭证图片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (api.isLive()) {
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
            images: imageIds,
            handoverTerms: handoverTerms.trim(),
            afterSalesTerms: warrantyTerms.trim(),
            policyVersion: lot.disclosure.policyVersion || "vNext-D-2026",
            ownershipDeclaration: lot.disclosure.ownershipDeclaration ?? null,
          },
          deliveryMethods: Array.from(deliveryMethods),
          deliveryFeeCents: Math.round(
            (Number.parseFloat(deliveryFeeYuan) || 0) * 100,
          ),
          expiresAt: expiry.toISOString(),
        });
      }
      await onRevised();
    } catch (cause) {
      setError(formatMerchantError(cause, "修订清仓批次失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title={isPublished ? "清仓批次详情" : "编辑清仓批次"}
      subtitle={`${statusLabel(lot.listingState)} · ${
        lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"
      }`}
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
            <b className="is-accent">{Math.max(0, lot.onHand - lot.reserved)}</b>
          </div>
          <div>
            <span>锁定待发</span>
            <b>{lot.reserved}</b>
          </div>
          <div>
            <span>已售出</span>
            <b>{lot.sold}</b>
          </div>
          <div>
            <span>实物总数</span>
            <b>{lot.onHand}</b>
          </div>
        </div>

        {isPublished && (
          <div className="supplier-readonly-note">
            <Icon name="alert" size={16} />
            <span>
              在售商品不可直接修改价格与说明。如需调整，请先点击下方「先下架此批次」，修改后重新提审。
            </span>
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
              readOnly={!canReviseNow}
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
                readOnly={!canReviseNow}
                inputMode="decimal"
                onChange={(e) => setPriceYuan(e.target.value)}
              />
            </div>
          </label>
          <label className="supplier-form-field">
            <span>截止有效期</span>
            <input
              type="datetime-local"
              value={expiresAt}
              readOnly={!canReviseNow}
              onChange={(e) => setExpiresAt(e.target.value)}
            />
          </label>
          <label className="supplier-form-field">
            <span>成色等级</span>
            <select
              value={condition}
              disabled={!canReviseNow}
              onChange={(e) => setCondition(e.target.value)}
            >
              {CONDITION_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="supplier-form-field">
            <span>固定运费（元）</span>
            <input
              value={deliveryFeeYuan}
              readOnly={!canReviseNow}
              onChange={(e) => setDeliveryFeeYuan(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>货源与存放地</span>
            <input
              value={sourceLocation}
              readOnly={!canReviseNow}
              onChange={(e) => setSourceLocation(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>瑕疵说明</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={defects}
              readOnly={!canReviseNow}
              onChange={(e) => setDefects(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>质保与售后说明</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={warrantyTerms}
              readOnly={!canReviseNow}
              onChange={(e) => setWarrantyTerms(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>交接说明</span>
            <input
              value={handoverTerms}
              readOnly={!canReviseNow}
              onChange={(e) => setHandoverTerms(e.target.value)}
            />
          </label>
        </div>

        <div className="quote-editor-section">
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              disabled={!canReviseNow}
              checked={negotiable}
              onChange={(e) => setNegotiable(e.target.checked)}
            />
            <span>支持买方议价</span>
          </label>
          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                disabled={!canReviseNow}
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
              <span>物流发货</span>
            </label>
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                disabled={!canReviseNow}
                checked={deliveryMethods.has("PICKUP")}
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
          <div className="merchant-chip-row">
            {imageIds.map((id, idx) => (
              <span className="merchant-evidence-chip" key={id}>
                已传实拍图 {idx + 1}
                {canReviseNow && imageIds.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setImageIds((prev) => prev.filter((item) => item !== id))
                    }
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          {canReviseNow && imageIds.length < 12 && (
            <label className="merchant-upload-trigger compact">
              <input
                type="file"
                accept="image/png,image/jpeg"
                multiple
                disabled={uploading}
                onChange={(e) => void onUploadMore(e)}
              />
              <Icon name="plus" size={14} />
              <span>{uploading ? "上传中…" : "补充上传实拍图"}</span>
            </label>
          )}
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button className="supplier-outline-button" onClick={onClose}>
          关闭
        </button>
        {isPublished && canEdit && (
          <button
            className="supplier-outline-button"
            disabled={busy}
            onClick={() => void onSuspendFirst()}
          >
            先下架此批次
          </button>
        )}
        {(lot.listingState === "SUSPENDED" ||
          lot.listingState === "REJECTED") &&
          canEdit && (
            <button
              className="supplier-outline-button"
              disabled={busy}
              onClick={() => void onResubmit()}
            >
              直接重新提审
            </button>
          )}
        {canReviseNow && (
          <button
            className="supplier-primary-button"
            disabled={busy || uploading}
            onClick={() => void submitRevise()}
          >
            {busy ? "提交中…" : "保存修订并重新送审"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
