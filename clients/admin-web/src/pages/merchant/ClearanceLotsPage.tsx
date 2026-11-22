import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import type { ClearanceLotAssetLine } from "../../generated/contracts";
import { EmptyState, Icon } from "../../components/ui";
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

const CONDITION_OPTIONS: Array<{ code: string; label: string }> = [
  { code: "NEW_OVERSTOCK", label: "全新尾货 / 积压库存" },
  { code: "DISPLAY_SAMPLE", label: "门店样品 / 陈列撤柜" },
  { code: "USED_EQUIPMENT", label: "二手闲置商用设备" },
  { code: "MIXED_ASSETS", label: "整店撤场混合物资" },
  { code: "OTHER", label: "其他合规处置资产" },
];

const conditionLabel = (code: string) =>
  CONDITION_OPTIONS.find((item) => item.code === code)?.label ?? code;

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
        description="支持按件同质清仓（PIECE）与整批多资产打包买断（TAKE_ALL），如实披露成色瑕疵并实时追踪库存预占与售出状态。"
        action={
          <>
            <button
              className="supplier-outline-button"
              onClick={() => void reload()}
            >
              <Icon name="refresh" size={15} />
              刷新列表
            </button>
            <button
              className="supplier-primary-button"
              disabled={!canCreate || !isMerchantActive}
              title={
                !canCreate
                  ? "当前岗位无发布清仓批次权限"
                  : !isMerchantActive
                    ? `商家当前状态为 ${merchantState}，需激活后方可发布`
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
            label: "当前可售总单位",
            value: totalAvailableUnits,
            dot: "blue",
            helper: "在库(onHand) - 预占(reserved)",
          },
        ]}
      />
      <div className="supplier-filter-row">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索批次标题 / 批次ID / 资产编号"
            aria-label="搜索清仓批次"
          />
        </label>
        <select
          value={saleModeFilter}
          onChange={(e) => setSaleModeFilter(e.target.value)}
          aria-label="售卖模式筛选"
        >
          <option value="ALL">全部售卖模式</option>
          <option value="PIECE">按件清仓（PIECE）</option>
          <option value="TAKE_ALL">整批买断（TAKE_ALL）</option>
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
              <span>清仓批次 / 资产明细</span>
              <span>售卖模式</span>
              <span>批次价格</span>
              <span>库存（在库 / 预占 / 已售）</span>
              <span>成色与有效期</span>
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
                  <span className="clearance-lot-main">
                    <b>{lot.title}</b>
                    <small>
                      {categoryNameMap.get(lot.category)
                        ? `${categoryNameMap.get(lot.category)} (${lot.category})`
                        : lot.category}{" "}
                      ·{" "}
                      {lot.saleMode === "TAKE_ALL"
                        ? `含 ${lot.assets.length} 项打包资产`
                        : `${lot.assets[0]?.assetRef ?? ""}（${lot.assets[0]?.unit ?? "件"}）`}
                    </small>
                  </span>
                  <span>
                    <i
                      className={`supplier-source-tag ${
                        lot.saleMode === "TAKE_ALL" ? "is-blue" : ""
                      }`}
                    >
                      {lot.saleMode === "TAKE_ALL"
                        ? "整批买断 TAKE_ALL"
                        : "按件清仓 PIECE"}
                    </i>
                    <small>{lot.negotiable ? "支持买方议价" : "一口价"}</small>
                  </span>
                  <span>
                    <b>{price(lot.unitOrLotPriceCents / 100)}</b>
                    <small>
                      {lot.saleMode === "TAKE_ALL"
                        ? "整批打包价"
                        : `每${lot.assets[0]?.unit ?? "件"}单价`}
                    </small>
                  </span>
                  <span>
                    <b>
                      在库 {lot.onHand} / 预占 {lot.reserved} / 已售 {lot.sold}
                    </b>
                    <small>当前可售：{available}</small>
                  </span>
                  <span>
                    <b>{conditionLabel(lot.disclosure.condition)}</b>
                    <small>
                      截止：{lot.expiresAt.replace("T", " ").slice(0, 16)}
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
                      {lot.listingState === "PUBLISHED"
                        ? "查看详情"
                        : "修订批次"}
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
  const [pieceAssetRef, setPieceAssetRef] = useState(`AST-P-${seedSuffix}`);
  const [pieceName, setPieceName] = useState("");
  const [pieceUnit, setPieceUnit] = useState("台");
  const [initialStock, setInitialStock] = useState("10");
  const [bundleAssets, setBundleAssets] = useState<
    Array<{ assetRef: string; name: string; quantity: string; unit: string }>
  >([
    {
      assetRef: `AST-B1-${seedSuffix}`,
      name: "",
      quantity: "4",
      unit: "台",
    },
    {
      assetRef: `AST-B2-${seedSuffix}`,
      name: "",
      quantity: "6",
      unit: "组",
    },
  ]);

  const [condition, setCondition] = useState("USED_EQUIPMENT");
  const [defects, setDefects] = useState("成色良好，正常商业使用痕迹，无结构性损坏");
  const [sourceLocation, setSourceLocation] = useState("深圳市直营仓现场存放");
  const [warrantyTerms, setWarrantyTerms] = useState(
    "按实拍披露现状交接，提货/签收当场核对资产编号与数量，无额外整机延保",
  );
  const [handoverTerms, setHandoverTerms] = useState(
    "支持预约现场看货自提或德邦/顺丰大件物流直发",
  );
  const [manufactureYear, setManufactureYear] = useState("2024");
  const [ownershipDeclaration, setOwnershipDeclaration] = useState(
    "商家承诺对处置资产享有合法完整处分权，无抵押查封及权属争议",
  );
  const [deliveryMethods, setDeliveryMethods] = useState<Set<string>>(
    () => new Set(["SHIP", "PICKUP"]),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState("0");
  const [expiresAt, setExpiresAt] = useState(() =>
    formatDateTimeInput(new Date(Date.now() + 14 * 86400_000)),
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
        setError("按件清仓（PIECE）初始库存件数必须为大于等于 1 的整数");
        return;
      }
      if (!pieceAssetRef.trim()) {
        setError("请填写同质资产编号（assetRef）");
        return;
      }
      assetsPayload = [
        {
          assetRef: pieceAssetRef.trim(),
          name: (pieceName.trim() || title.trim()),
          quantity: stockQty,
          unit: pieceUnit.trim() || "件",
        },
      ];
    } else {
      if (bundleAssets.length === 0) {
        setError("整批买断（TAKE_ALL）请至少填写 1 行资产清单");
        return;
      }
      const seenRefs = new Set<string>();
      for (let i = 0; i < bundleAssets.length; i += 1) {
        const row = bundleAssets[i];
        const ref = row.assetRef.trim();
        const nm = row.name.trim();
        const qty = Number(row.quantity);
        const u = row.unit.trim();
        if (!ref || !nm || !u) {
          setError(`请完整填写第 ${i + 1} 行资产的编号、名称与单位`);
          return;
        }
        if (!Number.isInteger(qty) || qty < 1) {
          setError(`第 ${i + 1} 行资产数量必须为正整数`);
          return;
        }
        const upper = ref.toUpperCase();
        if (seenRefs.has(upper)) {
          setError(`资产编号 "${ref}" 重复，请保持每行资产编号唯一`);
          return;
        }
        seenRefs.add(upper);
        assetsPayload.push({
          assetRef: ref,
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
      subtitle="提交后进入平台清仓审核，成交时自动冻结资产清单与瑕疵披露快照"
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section">
          <h3>售卖模式选择</h3>
          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={saleMode === "PIECE"}
                onChange={() => setSaleMode("PIECE")}
              />
              <i />
              <span>按件清仓（PIECE · 同质单品逐件售卖）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={saleMode === "TAKE_ALL"}
                onChange={() => setSaleMode("TAKE_ALL")}
              />
              <i />
              <span>整批买断（TAKE_ALL · 多资产固定打包一口买断）</span>
            </label>
          </div>

          <div className="quote-field-grid">
            <label className="supplier-form-field">
              <span>
                清仓类目（分类编码） <em>*</em>
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="清仓批次分类"
              >
                {selectableCategories.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="supplier-form-field">
              <span>
                初始可售库存 <em>*</em>
              </span>
              <div className="supplier-suffix-input">
                <input
                  value={saleMode === "TAKE_ALL" ? "1" : initialStock}
                  readOnly={saleMode === "TAKE_ALL"}
                  inputMode="numeric"
                  aria-label="清仓初始库存"
                  onChange={(e) => setInitialStock(e.target.value)}
                />
                <i>{saleMode === "TAKE_ALL" ? "批" : pieceUnit || "件"}</i>
              </div>
              <small>
                {saleMode === "TAKE_ALL"
                  ? "整批买断固定为 1 批（不可拆买）"
                  : "按件清仓初始可售数量（≥ 1）"}
              </small>
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                清仓批次标题 <em>*</em>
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
            <label className="supplier-form-field">
              <span>
                批次截止有效期 <em>*</em>
              </span>
              <input
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                aria-label="批次有效期"
              />
            </label>
          </div>
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={negotiable}
              onChange={(e) => setNegotiable(e.target.checked)}
            />
            <span>支持买方在线询价议价（negotiable）</span>
          </label>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>
              {saleMode === "TAKE_ALL"
                ? "整批打包实物资产清单（AssetLine）"
                : "同质实物资产信息"}
            </b>
            <small>资产编号（assetRef）在商家内防重登记，禁止一物多卖</small>
          </div>
          {saleMode === "PIECE" ? (
            <div className="quote-field-grid">
              <label className="supplier-form-field">
                <span>
                  资产批次编号（assetRef） <em>*</em>
                </span>
                <input
                  value={pieceAssetRef}
                  onChange={(e) => setPieceAssetRef(e.target.value)}
                  aria-label="按件资产编号"
                />
              </label>
              <label className="supplier-form-field">
                <span>
                  计价单位 <em>*</em>
                </span>
                <input
                  value={pieceUnit}
                  onChange={(e) => setPieceUnit(e.target.value)}
                  placeholder="台 / 件 / 组"
                  aria-label="按件资产单位"
                />
              </label>
              <label className="supplier-form-field supplier-field-span-2">
                <span>资产名称（留空默认同标题）</span>
                <input
                  value={pieceName}
                  onChange={(e) => setPieceName(e.target.value)}
                  placeholder="可填写具体品牌型号名称"
                  aria-label="按件资产名称"
                />
              </label>
            </div>
          ) : (
            <>
              <div className="merchant-asset-list">
                {bundleAssets.map((row, index) => (
                  <div className="merchant-asset-row" key={index}>
                    <input
                      value={row.assetRef}
                      onChange={(e) =>
                        setBundleAssets((prev) =>
                          prev.map((item, i) =>
                            i === index
                              ? { ...item, assetRef: e.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="资产编号 assetRef"
                      aria-label={`资产行${index + 1}编号`}
                    />
                    <input
                      value={row.name}
                      onChange={(e) =>
                        setBundleAssets((prev) =>
                          prev.map((item, i) =>
                            i === index
                              ? { ...item, name: e.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="资产名称与型号"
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
                            i === index
                              ? { ...item, unit: e.target.value }
                              : item,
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
                    {
                      assetRef: `AST-B${prev.length + 1}-${seedSuffix}`,
                      name: "",
                      quantity: "1",
                      unit: "台",
                    },
                  ])
                }
              >
                <Icon name="plus" size={15} />
                添加打包资产行
              </button>
            </>
          )}
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>清仓成色、货源与质保披露（Disclosure）</b>
            <small>所有披露项在买方下单时固化为不可篡改的合同证据</small>
          </div>
          <div className="quote-field-grid">
            <label className="supplier-form-field">
              <span>
                成色等级（condition） <em>*</em>
              </span>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                aria-label="成色等级"
              >
                {CONDITION_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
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
              <span>
                货源与存放所在地（source / publicLocation） <em>*</em>
              </span>
              <input
                value={sourceLocation}
                onChange={(e) => setSourceLocation(e.target.value)}
                placeholder="例如：直营三店撤柜物资 · 深圳龙岗仓存放"
                aria-label="货源与存放地"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                瑕疵与现状说明（defects） <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={2}
                value={defects}
                onChange={(e) => setDefects(e.target.value)}
                aria-label="瑕疵说明"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                质保与售后边界（warranty / afterSalesTerms） <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={2}
                value={warrantyTerms}
                onChange={(e) => setWarrantyTerms(e.target.value)}
                aria-label="质保与售后条款"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                验货与交接条款（handoverTerms） <em>*</em>
              </span>
              <input
                value={handoverTerms}
                onChange={(e) => setHandoverTerms(e.target.value)}
                aria-label="交接条款"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>权属声明</span>
              <input
                value={ownershipDeclaration}
                onChange={(e) => setOwnershipDeclaration(e.target.value)}
                aria-label="权属声明"
              />
            </label>
          </div>

          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>物流发货（SHIP）</span>
            </label>
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("PICKUP")}
                onChange={() => toggleDelivery("PICKUP")}
              />
              <span>到店/到仓自提（PICKUP）</span>
            </label>
            <label className="supplier-form-field merchant-inline-fee">
              <span>固定运费（元）</span>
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
                  ? "正在上传清仓实拍图…"
                  : `上传实物与铭牌照片（已传 ${images.length}/12 张，PNG/JPEG）`}
              </span>
            </label>
            {images.length > 0 && (
              <div className="merchant-upload-grid">
                {images.map((img) => (
                  <div className="merchant-upload-thumb" key={img.id}>
                    {img.previewUrl && <img src={img.previewUrl} alt={img.name} />}
                    <span title={img.id}>{img.name}</span>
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
  const [deliveryMethods, setDeliveryMethods] = useState<Set<string>>(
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
      title={isPublished ? "清仓批次详情" : "修订清仓批次"}
      subtitle={`${lot.lotId} · 版本 v${lot.lotVersion} · ${statusLabel(
        lot.listingState,
      )}`}
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="merchant-stat-boxes">
          <div>
            <span>实物在库（onHand）</span>
            <b>{lot.onHand}</b>
          </div>
          <div>
            <span>买方预占（reserved）</span>
            <b>{lot.reserved}</b>
          </div>
          <div>
            <span>当前可售</span>
            <b className="is-accent">{Math.max(0, lot.onHand - lot.reserved)}</b>
          </div>
          <div>
            <span>已售（sold）</span>
            <b>{lot.sold}</b>
          </div>
        </div>

        {isPublished && (
          <div className="supplier-readonly-note">
            <Icon name="alert" size={16} />
            <span>
              在售（PUBLISHED）状态下不可直接篡改披露与价格。如需修订，请先点击下方「先下架此批次」，下架后即可修改并重新提审。
            </span>
          </div>
        )}
        {(hasReserved || isSoldTakeAll) && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {hasReserved
              ? "当前存在买方未完结预占库存，禁止修改批次内容"
              : "整批买断批次已售出，不可修改"}
          </div>
        )}
        {lot.reviewReason && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            审核说明：{lot.reviewReason}
          </div>
        )}

        <div className="quote-editor-section">
          <h3>物理资产组成（创建后锁定防窜换）</h3>
          <div className="order-line-list">
            {lot.assets.map((asset) => (
              <div key={asset.assetRef}>
                <span>
                  <b>{asset.name}</b>
                  <small>资产编号：{asset.assetRef}</small>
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
              <span>物流发货（SHIP）</span>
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
              <span>到店自提（PICKUP）</span>
            </label>
          </div>
          <div className="merchant-chip-row">
            {imageIds.map((id) => (
              <span className="merchant-evidence-chip" key={id}>
                图片凭证：{id.slice(0, 14)}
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
