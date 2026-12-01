import { centsToYuan, parseYuanToCents, parseOptionalYuanToCents } from "../../../domain/money";
import { useEffect, useMemo, useState } from "react";
import { Icon, formatCategory, shortCode } from "../../../components/ui";
import { api } from "../../../services/api";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
} from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import { ProductGalleryUploader, type GalleryImageItem } from "../ProductGalleryUploader";
import {
  createWholesaleOffer,
  createWholesaleOfferWithKey,
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  uploadProductImage,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../merchantApi";
import { SupplierDrawer } from "../shared";
import {
  type PublishMode,
  type WholesaleCloneSeed,
  type BatchSkuRow,
  type WholesaleSavedDraft,
  WHOLESALE_UNIT_PILLS,
  makeIdempotencyKey,
  readSavedWholesaleDraft,
  writeSavedWholesaleDraft,
  clearSavedWholesaleDraft,
  formatDiscountTag,
  formatMixedPolicySummary,
  makeBatchRow,
} from "./offerHelpers";

export function WholesaleCreateDrawer({
  merchantId,
  merchantName,
  categoryOptions,
  approvedCategories,
  suppliers,
  mixedPolicies,
  seed,
  initialMode = "SINGLE",
  defaultMixedGroupId = "",
  canCreate,
  onOpenMixedSettings,
  onClose,
  onBatchItemCreated,
  onCompleted,
}: {
  merchantId: string;
  merchantName: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  mixedPolicies: MerchantMixedPolicy[];
  seed?: WholesaleCloneSeed;
  initialMode?: PublishMode;
  defaultMixedGroupId?: string;
  canCreate: boolean;
  onOpenMixedSettings: () => void;
  onClose: () => void;
  onBatchItemCreated: (
    product: Product,
    detail: MerchantWholesaleDetail,
  ) => void;
  onCompleted: (
    publishedCount: number,
    usedBatchMode: boolean,
  ) => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const baseCodeSeed = useMemo(
    () => Date.now().toString(36).toUpperCase(),
    [],
  );

  const [publishMode, setPublishMode] = useState<PublishMode>(initialMode);
  const [appendSpecToTitle, setAppendSpecToTitle] = useState(true);
  const [category, setCategory] = useState(
    () => seed?.category || selectableCategories[0]?.code || "GENERAL",
  );
  const [title, setTitle] = useState(() => seed?.title ?? "");
  const [spuId, setSpuId] = useState(
    () => seed?.spuId || `SPU-${baseCodeSeed}`,
  );
  const [skuCode, setSkuCode] = useState(() => `SKU-${baseCodeSeed}`);
  const [showCustomCodes, setShowCustomCodes] = useState(() => Boolean(seed));
  const [mixedGroupId, setMixedGroupId] = useState(
    () => seed?.mixedGroupId || defaultMixedGroupId || "",
  );
  const [unit, setUnit] = useState(() => {
    const preselectedPolicy = mixedPolicies.find(
      (p) => p.id === (seed?.mixedGroupId || defaultMixedGroupId),
    );
    if (
      preselectedPolicy?.thresholdType === "QUANTITY" &&
      preselectedPolicy.quantityUnit
    ) {
      return preselectedPolicy.quantityUnit;
    }
    return seed?.unit ?? "箱";
  });
  const [minOrderQty, setMinOrderQty] = useState(() =>
    String(seed?.minOrderQty ?? 10),
  );
  const [purchaseStep, setPurchaseStep] = useState(() =>
    String(seed?.purchaseStep ?? 5),
  );
  const [tiers, setTiers] = useState<
    Array<{ threshold: string; unitPrice: string }>
  >(() =>
    seed?.tiers?.length
      ? seed.tiers.map((t, idx) => ({
          threshold: idx === 0 ? "1" : String(t.threshold),
          unitPrice: String(t.unitPrice),
        }))
      : [
          { threshold: "1", unitPrice: "32.00" },
          { threshold: "50", unitPrice: "28.50" },
        ],
  );
  const [specs, setSpecs] = useState<Array<{ key: string; value: string }>>(() =>
    seed?.specKeys && seed.specKeys.length > 0
      ? seed.specKeys.map((key) => ({ key, value: "" }))
      : [{ key: seed ? "规格" : "", value: "" }],
  );

  // Batch Variant Matrix state
  const [batchSpecKeys, setBatchSpecKeys] = useState<string[]>(() =>
    seed?.specKeys && seed.specKeys.length > 0 ? seed.specKeys : ["规格"],
  );
  const [newSpecDimInput, setNewSpecDimInput] = useState("");
  const [batchRows, setBatchRows] = useState<BatchSkuRow[]>(() => {
    const keys =
      seed?.specKeys && seed.specKeys.length > 0 ? seed.specKeys : ["规格"];
    const prefix = `SKU-${baseCodeSeed}`;
    return [
      makeBatchRow(prefix, 0, keys),
      makeBatchRow(prefix, 1, keys),
    ];
  });

  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>(
    () => seed?.fulfillmentMode ?? "COMPANY_WAREHOUSE",
  );
  const [supplierId, setSupplierId] = useState(
    () =>
      seed?.supplierId ||
      suppliers.find((s) => s.state === "ACTIVE")?.id ||
      "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState(
    () => seed?.supplierSkuCode ?? "",
  );
  const [supplierCostYuan, setSupplierCostYuan] = useState(
    () => seed?.supplierCostYuan ?? "",
  );
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => {
      if (seed?.fulfillmentMode === "SUPPLIER_DROPSHIP") {
        return new Set(["SHIP"]);
      }
      return new Set(seed?.deliveryMethods ?? ["SHIP", "PICKUP"]);
    },
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState(
    () => seed?.deliveryFeeYuan ?? "15",
  );
  const [initialStock, setInitialStock] = useState("200");
  const [description, setDescription] = useState(() => seed?.description ?? "");
  const [images, setImages] = useState<GalleryImageItem[]>(
    () => seed?.images ?? [],
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // localStorage Draft Auto-Save & Restore Banner
  const [recoverableDraft, setRecoverableDraft] =
    useState<WholesaleSavedDraft | null>(() =>
      seed ? null : readSavedWholesaleDraft(merchantId),
    );
  const [userEdited, setUserEdited] = useState(false);

  useEffect(() => {
    if (
      !seed &&
      selectableCategories.length > 0 &&
      !selectableCategories.some((item) => item.code === category)
    ) {
      setCategory(selectableCategories[0].code);
    }
  }, [selectableCategories, category, seed]);

  // Keep unit synced when a QUANTITY MixedBatchPolicy is selected
  const selectedMixedPolicy = useMemo(
    () => mixedPolicies.find((p) => p.id === mixedGroupId) ?? null,
    [mixedPolicies, mixedGroupId],
  );

  useEffect(() => {
    if (
      selectedMixedPolicy?.thresholdType === "QUANTITY" &&
      selectedMixedPolicy.quantityUnit
    ) {
      setUnit(selectedMixedPolicy.quantityUnit);
    }
  }, [selectedMixedPolicy]);

  // Auto-save draft to localStorage whenever user edits fields
  useEffect(() => {
    if (!userEdited || !merchantId) return;
    const timer = window.setTimeout(() => {
      writeSavedWholesaleDraft(merchantId, {
        savedAt: new Date().toISOString(),
        publishMode,
        category,
        title,
        appendSpecToTitle,
        spuId,
        skuCode,
        unit,
        minOrderQty,
        purchaseStep,
        tiers,
        specs,
        batchSpecKeys,
        batchRows: batchRows
          .filter((r) => r.status !== "SUCCESS")
          .map((r) => ({
            specValues: r.specValues,
            skuCode: r.skuCode,
            overrideBasePriceYuan: r.overrideBasePriceYuan,
            stock: r.stock,
            supplierSkuCode: r.supplierSkuCode,
          })),
        mixedGroupId,
        fulfillmentMode,
        supplierId,
        supplierSkuCode,
        supplierCostYuan,
        deliveryMethods: Array.from(deliveryMethods),
        deliveryFeeYuan,
        initialStock,
        description,
        images: images.map((img) => ({ id: img.id, name: img.name ?? "" })),
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    userEdited,
    merchantId,
    publishMode,
    category,
    title,
    appendSpecToTitle,
    spuId,
    skuCode,
    unit,
    minOrderQty,
    purchaseStep,
    tiers,
    specs,
    batchSpecKeys,
    batchRows,
    mixedGroupId,
    fulfillmentMode,
    supplierId,
    supplierSkuCode,
    supplierCostYuan,
    deliveryMethods,
    deliveryFeeYuan,
    initialStock,
    description,
    images,
  ]);

  const handleRestoreDraft = async () => {
    if (!recoverableDraft) return;
    const d = recoverableDraft;
    setPublishMode(d.publishMode || "SINGLE");
    if (d.category) setCategory(d.category);
    setTitle(d.title ?? "");
    setAppendSpecToTitle(d.appendSpecToTitle !== false);
    if (d.spuId) setSpuId(d.spuId);
    if (d.skuCode) setSkuCode(d.skuCode);
    if (d.unit) setUnit(d.unit);
    if (d.minOrderQty) setMinOrderQty(d.minOrderQty);
    if (d.purchaseStep) setPurchaseStep(d.purchaseStep);
    if (d.tiers?.length) setTiers(d.tiers);
    if (d.specs?.length) setSpecs(d.specs);
    if (d.batchSpecKeys?.length) setBatchSpecKeys(d.batchSpecKeys);
    if (d.batchRows?.length) {
      const keys = d.batchSpecKeys?.length ? d.batchSpecKeys : ["规格"];
      setBatchRows(
        d.batchRows.map((row, idx) => ({
          ...makeBatchRow(`SKU-${baseCodeSeed}`, idx, keys, row),
          skuCode: row.skuCode || `SKU-${baseCodeSeed}-0${idx + 1}`,
        })),
      );
    }
    setMixedGroupId(d.mixedGroupId ?? "");
    setFulfillmentMode(d.fulfillmentMode ?? "COMPANY_WAREHOUSE");
    setSupplierId(d.supplierId ?? "");
    setSupplierSkuCode(d.supplierSkuCode ?? "");
    setSupplierCostYuan(d.supplierCostYuan ?? "");
    setDeliveryMethods(
      new Set(d.deliveryMethods?.length ? d.deliveryMethods : ["SHIP"]),
    );
    setDeliveryFeeYuan(d.deliveryFeeYuan ?? "15");
    setInitialStock(d.initialStock ?? "200");
    setDescription(d.description ?? "");
    if (d.images?.length) {
      const hydrated: GalleryImageItem[] = await Promise.all(
        d.images.map(async (item) => {
          const url = api.isLive()
            ? await fetchAuthorizedEvidenceUrl(item.id)
            : null;
          return {
            id: item.id,
            name: item.name,
            previewUrl: url ?? undefined,
          };
        }),
      );
      setImages(hydrated);
    }
    setRecoverableDraft(null);
    setUserEdited(true);
  };

  const handleDiscardDraft = () => {
    clearSavedWholesaleDraft(merchantId);
    setRecoverableDraft(null);
  };

  const markEdited = () => {
    if (!userEdited) setUserEdited(true);
  };

  const dirty = Boolean(
    userEdited ||
      (!seed && title.trim()) ||
      (!seed && images.length > 0) ||
      batchRows.some((r) => r.status === "SUCCESS" || r.status === "FAILED"),
  );

  const handleFulfillmentModeChange = (nextMode: FulfillmentMode) => {
    markEdited();
    setFulfillmentMode(nextMode);
    if (nextMode === "SUPPLIER_DROPSHIP") {
      setDeliveryMethods(new Set(["SHIP"]));
      if (!supplierId) {
        const firstActive = suppliers.find((s) => s.state === "ACTIVE");
        if (firstActive) setSupplierId(firstActive.id);
      }
    }
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张商品实拍图");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const uploaded: GalleryImageItem[] = [];
      for (const file of files) {
        const evidenceId = api.isLive()
          ? await uploadProductImage(file)
          : `mock_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        uploaded.push({
          id: evidenceId,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      markEdited();
      setImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      setError(formatMerchantError(cause, "商品图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const setPrimaryImage = (id: string) => {
    markEdited();
    setImages((prev) => {
      const hit = prev.find((img) => img.id === id);
      if (!hit) return prev;
      return [hit, ...prev.filter((img) => img.id !== id)];
    });
  };

  const removeImage = (id: string) => {
    markEdited();
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  const toggleDelivery = (method: DeliveryMethod) => {
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && method === "PICKUP") return;
    markEdited();
    setDeliveryMethods((prev) => {
      const next = new Set(prev);
      if (next.has(method)) next.delete(method);
      else next.add(method);
      return next;
    });
  };

  const addTier = () => {
    markEdited();
    setTiers((prev) => {
      const last = prev[prev.length - 1];
      const nextThreshold = Math.max(10, (Number(last?.threshold) || 1) * 2);
      const nextPrice = Math.max(
        0.01,
        Number(((Number(last?.unitPrice) || 10) * 0.95).toFixed(2)),
      );
      return [
        ...prev,
        { threshold: String(nextThreshold), unitPrice: nextPrice.toFixed(2) },
      ];
    });
  };

  // Batch Matrix Row Helpers
  const addBatchSpecDimension = () => {
    const trimmed = newSpecDimInput.trim();
    if (!trimmed) return;
    if (batchSpecKeys.includes(trimmed)) {
      setError(`规格维度「${trimmed}」已存在`);
      return;
    }
    if (batchSpecKeys.length >= 4) {
      setError("批量矩阵最多设置 4 个规格维度");
      return;
    }
    markEdited();
    setError("");
    const nextKeys = [...batchSpecKeys, trimmed];
    setBatchSpecKeys(nextKeys);
    setBatchRows((prev) =>
      prev.map((row) =>
        row.status === "SUCCESS"
          ? row
          : {
              ...row,
              idempotencyKey: makeIdempotencyKey(),
              specValues: { ...row.specValues, [trimmed]: "" },
            },
      ),
    );
    setNewSpecDimInput("");
  };

  const removeBatchSpecDimension = (dimKey: string) => {
    if (batchSpecKeys.length <= 1) return;
    if (batchRows.some((r) => r.status === "SUCCESS")) return;
    markEdited();
    const nextKeys = batchSpecKeys.filter((k) => k !== dimKey);
    setBatchSpecKeys(nextKeys);
    setBatchRows((prev) =>
      prev.map((row) => {
        const copy = { ...row.specValues };
        delete copy[dimKey];
        return {
          ...row,
          idempotencyKey: makeIdempotencyKey(),
          specValues: copy,
        };
      }),
    );
  };

  const updateBatchRow = (
    rowId: string,
    updater: (row: BatchSkuRow) => Partial<BatchSkuRow>,
  ) => {
    markEdited();
    setBatchRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId || row.status === "SUCCESS") return row;
        return {
          ...row,
          ...updater(row),
          idempotencyKey: makeIdempotencyKey(),
          status: "IDLE",
          errorMsg: "",
        };
      }),
    );
  };

  const handleAddEmptyBatchRow = () => {
    markEdited();
    setBatchRows((prev) => [
      ...prev,
      makeBatchRow(`SKU-${baseCodeSeed}`, prev.length, batchSpecKeys),
    ]);
  };

  const handleCopyPreviousBatchRow = (sourceIndex?: number) => {
    markEdited();
    setBatchRows((prev) => {
      const idx =
        typeof sourceIndex === "number" ? sourceIndex : prev.length - 1;
      const source = prev[idx];
      if (!source) {
        return [
          ...prev,
          makeBatchRow(`SKU-${baseCodeSeed}`, prev.length, batchSpecKeys),
        ];
      }
      return [
        ...prev,
        makeBatchRow(`SKU-${baseCodeSeed}`, prev.length, batchSpecKeys, {
          specValues: { ...source.specValues },
          overrideBasePriceYuan: source.overrideBasePriceYuan,
          stock: source.stock,
          supplierSkuCode: source.supplierSkuCode,
        }),
      ];
    });
  };

  const handleRemoveBatchRow = (rowId: string) => {
    markEdited();
    setBatchRows((prev) =>
      prev.length <= 1 ? prev : prev.filter((row) => row.rowId !== rowId),
    );
  };

  const basePriceNum = Number.parseFloat(tiers[0]?.unitPrice ?? "0");

  const validateSharedFields = (): {
    moq: number;
    step: number;
    feeCents: number;
    resolvedCostCents: number | null;
    activeMethods: DeliveryMethod[];
    parsedTiers: Array<{
      threshold: number;
      unitPriceCents: number;
      unitPrice: number;
    }>;
  } | null => {
    if (!canCreate) {
      setError("当前账号无权发布批发商品或商家未处于营业状态");
      return null;
    }
    if (!category || /[\u4e00-\u9fa5]/.test(category)) {
      setError("请选择有效的商品分类");
      return null;
    }
    if (!title.trim()) {
      setError("请填写批发商品标题");
      return null;
    }
    if (!spuId.trim()) {
      setError("请填写同款款号");
      return null;
    }
    if (!unit.trim()) {
      setError("请填写计价单位（如：件、箱、包）");
      return null;
    }
    if (
      selectedMixedPolicy?.thresholdType === "QUANTITY" &&
      selectedMixedPolicy.quantityUnit &&
      unit.trim() !== selectedMixedPolicy.quantityUnit
    ) {
      setError(
        `所选混批规则要求计价单位统一为「${selectedMixedPolicy.quantityUnit}」`,
      );
      return null;
    }
    const moq = Number(minOrderQty);
    const step = Number(purchaseStep);
    const feeCents = parseOptionalYuanToCents(deliveryFeeYuan);
    if (!Number.isInteger(moq) || moq < 1) {
      setError("最小起批量必须为大于等于 1 的整数");
      return null;
    }
    if (!Number.isInteger(step) || step < 1) {
      setError("加购步长必须为大于等于 1 的整数");
      return null;
    }
    if (feeCents === null || Number(deliveryFeeYuan) < 0) {
      setError("运费金额不能为负数");
      return null;
    }
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && !supplierId.trim()) {
      setError("请选择合作代发供应商");
      return null;
    }
    const hasCost = fulfillmentMode === "SUPPLIER_DROPSHIP" && supplierCostYuan.trim();
    const resolvedCostCents = hasCost ? parseYuanToCents(supplierCostYuan) : null;
    if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
      setError("请填写有效的代发结算底价");
      return null;
    }
    const activeMethods: DeliveryMethod[] =
      fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(deliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少选择一种交付方式（快递发货 / 到店自提）");
      return null;
    }
    if (images.length === 0) {
      setError("请至少上传 1 张商品实拍图");
      return null;
    }

    const parsedTiers: Array<{
      threshold: number;
      unitPriceCents: number;
      unitPrice: number;
    }> = [];
    for (let i = 0; i < tiers.length; i += 1) {
      const th = i === 0 ? 1 : Number(tiers[i].threshold);
      const cents = parseYuanToCents(tiers[i].unitPrice);
      if (!Number.isInteger(th) || th < 1) {
        setError(`第 ${i + 1} 档起订数量必须为正整数`);
        return null;
      }
      if (cents === null || cents <= 0) {
        setError(`第 ${i + 1} 档单价必须大于 0`);
        return null;
      }
      if (i > 0 && th <= parsedTiers[i - 1].threshold) {
        setError("阶梯起订数量必须严格递增");
        return null;
      }
      if (i > 0 && cents > parsedTiers[i - 1].unitPriceCents) {
        setError("阶梯单价不能高于前一档");
        return null;
      }
      parsedTiers.push({
        threshold: th,
        unitPriceCents: cents,
        unitPrice: centsToYuan(cents),
      });
    }

    return {
      moq,
      step,
      feeCents,
      resolvedCostCents,
      activeMethods,
      parsedTiers,
    };
  };

  const buildCreatedPair = (params: {
    createdId: string;
    effectiveSpuId: string;
    effectiveSkuCode: string;
    effectiveTitle: string;
    effectiveDesc: string;
    specsRecord: Record<string, string>;
    rowTiers: Array<{
      threshold: number;
      unitPriceCents: number;
      unitPrice: number;
    }>;
    moq: number;
    step: number;
    stock: number;
    feeCents: number;
    activeMethods: DeliveryMethod[];
    effectiveSupplierSku: string;
    resolvedCostCents: number | null;
  }): { product: Product; detail: MerchantWholesaleDetail } => {
    const specsText = Object.entries(params.specsRecord)
      .map(([k, v]) => `${k}：${v}`)
      .join(" · ");
    const detail: MerchantWholesaleDetail = {
      id: params.createdId,
      version: 0,
      merchantId,
      spuId: params.effectiveSpuId,
      skuCode: params.effectiveSkuCode,
      title: params.effectiveTitle,
      category,
      unit: unit.trim(),
      minOrderQty: params.moq,
      purchaseStep: params.step,
      tiers: params.rowTiers.map((t) => ({
        threshold: t.threshold,
        unitPriceCents: t.unitPriceCents,
      })),
      mixedGroupId: mixedGroupId.trim(),
      deliveryMethods: params.activeMethods,
      deliveryFeeCents: params.feeCents,
      description: params.effectiveDesc,
      images: images.map((img) => img.id),
      specs: params.specsRecord,
      fulfillmentMode,
      supplierId:
        fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
      supplierSkuCode:
        fulfillmentMode === "SUPPLIER_DROPSHIP"
          ? params.effectiveSupplierSku
          : "",
      supplierCostCents: params.resolvedCostCents,
    };
    const product: Product = {
      id: params.createdId,
      listingId: params.createdId,
      stockId: params.createdId,
      offerId: params.createdId,
      offerVersion: 0,
      listingVersion: 0,
      contentVersion: 0,
      inventoryVersion: 0,
      title: params.effectiveTitle,
      mode: "wholesale",
      status: "PENDING_REVIEW",
      merchantId,
      merchantName,
      category,
      price:
        params.rowTiers[params.rowTiers.length - 1]?.unitPrice ??
        params.rowTiers[0].unitPrice,
      stock: params.stock,
      sold: 0,
      updatedAt: "刚刚",
      cover: params.effectiveTitle.slice(0, 1) || "品",
      accent: "mint",
      minOrderQty: params.moq,
      purchaseStep: params.step,
      skuCount: 1,
      skuCode: params.effectiveSkuCode,
      specs: specsText,
      unit: unit.trim(),
      tiers: params.rowTiers.map((t) => ({
        threshold: t.threshold,
        unitPrice: t.unitPrice,
      })),
      quoteStatus: "PENDING",
      stockSource:
        fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
      evidenceId: images[0]?.id,
      imageUrl: images[0]?.previewUrl,
    };
    return { product, detail };
  };

  const submitSingle = async () => {
    const shared = validateSharedFields();
    if (!shared) return;
    if (!skuCode.trim()) {
      setError("请填写唯一的规格货号");
      return;
    }
    const stock = Number(initialStock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) {
      setError("初始库存必须为 0 - 1,000,000 之间的整数");
      return;
    }
    const specsRecord: Record<string, string> = {};
    for (const pair of specs) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (!k && !v) continue;
      if (!k || !v) {
        setError("商品规格项需同时填写规格名与规格值，或清空整行");
        return;
      }
      specsRecord[k] = v;
    }

    const effectiveSpuId = spuId.trim();
    const effectiveSkuCode = skuCode.trim();
    const effectiveTitle = title.trim();
    const effectiveDesc =
      description.trim() ||
      `${effectiveTitle}，${shared.moq}${unit.trim()}起批，品质直供`;

    setError("");
    setSubmitting(true);
    try {
      let createdId = `off_${Date.now()}`;
      if (api.isLive()) {
        const res = await createWholesaleOffer({
          merchantId,
          spuId: effectiveSpuId,
          skuCode: effectiveSkuCode,
          title: effectiveTitle,
          category,
          unit: unit.trim(),
          minOrderQty: shared.moq,
          purchaseStep: shared.step,
          tiers: shared.parsedTiers.map((t) => ({
            threshold: t.threshold,
            unitPriceCents: t.unitPriceCents,
          })),
          mixedGroupId: mixedGroupId.trim(),
          specs: specsRecord,
          deliveryMethods: shared.activeMethods,
          deliveryFeeCents: shared.feeCents,
          stock,
          description: effectiveDesc,
          images: images.map((img) => img.id),
          fulfillmentMode,
          supplierId:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
          supplierSkuCode:
            fulfillmentMode === "SUPPLIER_DROPSHIP"
              ? supplierSkuCode.trim()
              : "",
          supplierCostCents: shared.resolvedCostCents,
        });
        if (res && typeof (res as { id?: string }).id === "string") {
          createdId = (res as { id: string }).id;
        }
      }

      const pair = buildCreatedPair({
        createdId,
        effectiveSpuId,
        effectiveSkuCode,
        effectiveTitle,
        effectiveDesc,
        specsRecord,
        rowTiers: shared.parsedTiers,
        moq: shared.moq,
        step: shared.step,
        stock,
        feeCents: shared.feeCents,
        activeMethods: shared.activeMethods,
        effectiveSupplierSku: supplierSkuCode.trim(),
        resolvedCostCents: shared.resolvedCostCents,
      });
      onBatchItemCreated(pair.product, pair.detail);
      clearSavedWholesaleDraft(merchantId);
      await onCompleted(1, false);
    } catch (cause) {
      setError(formatMerchantError(cause, "发布批发商品失败"));
    } finally {
      setSubmitting(false);
    }
  };

  const submitBatch = async () => {
    const shared = validateSharedFields();
    if (!shared) return;

    const pendingRows = batchRows.filter((row) => row.status !== "SUCCESS");
    if (pendingRows.length === 0) {
      clearSavedWholesaleDraft(merchantId);
      await onCompleted(batchRows.length, true);
      return;
    }

    // Pre-validate every pending row before firing network calls
    const overridePrices = new Map<string, number>();
    const seenSkuCodes = new Set<string>(
      batchRows
        .filter((r) => r.status === "SUCCESS")
        .map((r) => r.skuCode.trim().toUpperCase()),
    );
    for (let idx = 0; idx < batchRows.length; idx += 1) {
      const row = batchRows[idx];
      if (row.status === "SUCCESS") continue;
      const rowLabel = `第 ${idx + 1} 行规格`;
      const code = row.skuCode.trim();
      if (!code) {
        setError(`${rowLabel}：请填写店内规格货号`);
        return;
      }
      if (seenSkuCodes.has(code.toUpperCase())) {
        setError(`${rowLabel}：规格货号「${code}」与同批其他行重复`);
        return;
      }
      seenSkuCodes.add(code.toUpperCase());

      const hasAnySpec = batchSpecKeys.some(
        (k) => (row.specValues[k] ?? "").trim().length > 0,
      );
      if (!hasAnySpec) {
        setError(`${rowLabel}：请至少填写一项规格属性值`);
        return;
      }
      const stockNum = Number(row.stock);
      if (!Number.isInteger(stockNum) || stockNum < 0 || stockNum > 1_000_000) {
        setError(`${rowLabel}：初始库存必须为 0 - 1,000,000 的整数`);
        return;
      }
      if (row.overrideBasePriceYuan.trim()) {
        const overCents = parseYuanToCents(row.overrideBasePriceYuan);
        if (overCents === null || overCents <= 0) {
          setError(`${rowLabel}：独立首档价必须大于 0 元`);
          return;
        }
        overridePrices.set(row.rowId, overCents);
      }
    }

    setError("");
    setSubmitting(true);
    const effectiveSpuId = spuId.trim();
    let newlySucceeded = 0;
    let failedCount = 0;

    try {
      for (const row of batchRows) {
        if (row.status === "SUCCESS") continue;

        setBatchRows((prev) =>
          prev.map((item) =>
            item.rowId === row.rowId
              ? { ...item, status: "SUBMITTING", errorMsg: "" }
              : item,
          ),
        );

        const specsRecord: Record<string, string> = {};
        const specParts: string[] = [];
        for (const dimKey of batchSpecKeys) {
          const val = (row.specValues[dimKey] ?? "").trim();
          if (dimKey.trim() && val) {
            specsRecord[dimKey.trim()] = val;
            specParts.push(val);
          }
        }

        const effectiveTitle =
          appendSpecToTitle && specParts.length > 0
            ? `${title.trim()} ${specParts.join(" ")}`
            : title.trim();
        const effectiveDesc =
          description.trim() ||
          `${effectiveTitle}，${shared.moq}${unit.trim()}起批，品质直供`;
        const effectiveSkuCode = row.skuCode.trim();
        const stockNum = Number(row.stock);

        let rowTiers = shared.parsedTiers;
        const overCents = overridePrices.get(row.rowId);
        if (overCents !== undefined) {
          rowTiers = shared.parsedTiers.map((t, tIdx) => {
            const nextCents =
              tIdx === 0 ? overCents : Math.min(t.unitPriceCents, overCents);
            return {
              threshold: t.threshold,
              unitPriceCents: nextCents,
              unitPrice: centsToYuan(nextCents),
            };
          });
        }

        const rowSupplierSku =
          row.supplierSkuCode.trim() || supplierSkuCode.trim();

        try {
          let createdId = `off_${Date.now()}_${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          if (api.isLive()) {
            const res = await createWholesaleOfferWithKey(
              {
                merchantId,
                spuId: effectiveSpuId,
                skuCode: effectiveSkuCode,
                title: effectiveTitle,
                category,
                unit: unit.trim(),
                minOrderQty: shared.moq,
                purchaseStep: shared.step,
                tiers: rowTiers.map((t) => ({
                  threshold: t.threshold,
                  unitPriceCents: t.unitPriceCents,
                })),
                mixedGroupId: mixedGroupId.trim(),
                specs: specsRecord,
                deliveryMethods: shared.activeMethods,
                deliveryFeeCents: shared.feeCents,
                stock: stockNum,
                description: effectiveDesc,
                images: images.map((img) => img.id),
                fulfillmentMode,
                supplierId:
                  fulfillmentMode === "SUPPLIER_DROPSHIP"
                    ? supplierId.trim()
                    : "",
                supplierSkuCode:
                  fulfillmentMode === "SUPPLIER_DROPSHIP" ? rowSupplierSku : "",
                supplierCostCents: shared.resolvedCostCents,
              },
              row.idempotencyKey,
            );
            if (res && typeof (res as { id?: string }).id === "string") {
              createdId = (res as { id: string }).id;
            }
          }

          const pair = buildCreatedPair({
            createdId,
            effectiveSpuId,
            effectiveSkuCode,
            effectiveTitle,
            effectiveDesc,
            specsRecord,
            rowTiers,
            moq: shared.moq,
            step: shared.step,
            stock: stockNum,
            feeCents: shared.feeCents,
            activeMethods: shared.activeMethods,
            effectiveSupplierSku: rowSupplierSku,
            resolvedCostCents: shared.resolvedCostCents,
          });
          onBatchItemCreated(pair.product, pair.detail);
          newlySucceeded += 1;
          setBatchRows((prev) =>
            prev.map((item) =>
              item.rowId === row.rowId
                ? {
                    ...item,
                    status: "SUCCESS",
                    errorMsg: "",
                    createdOfferId: createdId,
                  }
                : item,
            ),
          );
        } catch (rowCause) {
          failedCount += 1;
          const msg = formatMerchantError(rowCause, "该规格提交未成功");
          setBatchRows((prev) =>
            prev.map((item) =>
              item.rowId === row.rowId
                ? { ...item, status: "FAILED", errorMsg: msg }
                : item,
            ),
          );
        }
      }

      if (failedCount === 0) {
        const totalPublished =
          batchRows.filter((r) => r.status === "SUCCESS").length +
          newlySucceeded;
        clearSavedWholesaleDraft(merchantId);
        await onCompleted(totalPublished, true);
      } else {
        setError(
          `已发布 ${
            batchRows.filter((r) => r.status === "SUCCESS").length +
            newlySucceeded
          } 个规格，仍有 ${failedCount} 个未通过。修正红框项后可点击底部按钮重试。`,
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const succeededBatchCount = batchRows.filter(
    (r) => r.status === "SUCCESS",
  ).length;
  const failedBatchCount = batchRows.filter(
    (r) => r.status === "FAILED",
  ).length;
  const pendingBatchCount = batchRows.length - succeededBatchCount;

  return (
    <SupplierDrawer
      title={seed ? "发布同款新规格" : "发布批发商品"}
      subtitle={seed ? `款号 ${spuId}` : undefined}
      dirty={dirty}
      busy={submitting || uploading}
      onClose={onClose}
      className="quote-editor-drawer wholesale-create-drawer"
    >
      <div className="quote-editor-scroll">
        {recoverableDraft && (
          <div className="wholesale-draft-banner" role="region" aria-label="未提交草稿提示">
            <div>
              <Icon name="clock" size={16} />
              <span>
                检测到未提交的批发商品草稿
                {recoverableDraft.title
                  ? `「${recoverableDraft.title}」`
                  : ""}
              </span>
            </div>
            <div className="wholesale-draft-actions">
              <button
                type="button"
                className="supplier-outline-button supplier-btn-xs"
                onClick={handleDiscardDraft}
              >
                清空草稿
              </button>
              <button
                type="button"
                className="supplier-primary-button supplier-btn-xs"
                onClick={() => void handleRestoreDraft()}
              >
                恢复未提交草稿
              </button>
            </div>
          </div>
        )}

        <div className="wholesale-mode-switch" role="tablist" aria-label="发布模式切换">
          <button
            type="button"
            role="tab"
            aria-selected={publishMode === "SINGLE"}
            disabled={submitting || succeededBatchCount > 0}
            className={publishMode === "SINGLE" ? "is-active" : ""}
            onClick={() => {
              markEdited();
              setError("");
              setPublishMode("SINGLE");
            }}
          >
            单规格发布
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={publishMode === "BATCH"}
            disabled={submitting}
            className={publishMode === "BATCH" ? "is-active" : ""}
            onClick={() => {
              markEdited();
              setError("");
              setPublishMode("BATCH");
            }}
          >
            多规格批量发布（同款矩阵）
          </button>
        </div>

        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
            onModeChange={handleFulfillmentModeChange}
            onSupplierIdChange={(val) => {
              markEdited();
              setSupplierId(val);
            }}
            onSupplierSkuCodeChange={(val) => {
              markEdited();
              setSupplierSkuCode(val);
            }}
            onSupplierCostYuanChange={(val) => {
              markEdited();
              setSupplierCostYuan(val);
            }}
          />
        </div>

        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              {publishMode === "BATCH" ? "同款商品标题前缀" : "商品标题"}{" "}
              <em>*</em>
            </span>
            <input
              value={title}
              onChange={(e) => {
                markEdited();
                setTitle(e.target.value);
              }}
              placeholder="例如：加厚五层瓦楞快递打包纸箱"
              aria-label="批发商品标题"
            />
          </label>
          {publishMode === "BATCH" && (
            <label className="merchant-check-chip supplier-field-span-2">
              <input
                type="checkbox"
                checked={appendSpecToTitle}
                onChange={(e) => {
                  markEdited();
                  setAppendSpecToTitle(e.target.checked);
                }}
              />
              <span>自动在标题后拼接各行规格值（便于采购商检索区分）</span>
            </label>
          )}
          <label className="supplier-form-field">
            <span>
              商品分类 <em>*</em>
            </span>
            <select
              value={category}
              onChange={(e) => {
                markEdited();
                setCategory(e.target.value);
              }}
              aria-label="批发商品分类"
            >
              {selectableCategories.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name || formatCategory(item.code)}
                </option>
              ))}
            </select>
          </label>
          <div className="supplier-form-field">
            <span>
              计价单位 <em>*</em>
            </span>
            <input
              value={unit}
              readOnly={
                selectedMixedPolicy?.thresholdType === "QUANTITY" &&
                Boolean(selectedMixedPolicy.quantityUnit)
              }
              onChange={(e) => {
                markEdited();
                setUnit(e.target.value);
              }}
              placeholder="如：箱、件、包"
              aria-label="计价单位"
            />
            <div className="quick-pill-bar">
              {WHOLESALE_UNIT_PILLS.map((pill) => (
                <button
                  type="button"
                  key={pill}
                  disabled={
                    selectedMixedPolicy?.thresholdType === "QUANTITY" &&
                    Boolean(selectedMixedPolicy.quantityUnit) &&
                    selectedMixedPolicy.quantityUnit !== pill
                  }
                  className={`quick-pill ${unit === pill ? "is-active" : ""}`}
                  onClick={() => {
                    markEdited();
                    setUnit(pill);
                  }}
                >
                  {pill}
                </button>
              ))}
            </div>
          </div>
          <label className="supplier-form-field">
            <span>
              最小起批量 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={minOrderQty}
                inputMode="numeric"
                onChange={(e) => {
                  markEdited();
                  setMinOrderQty(e.target.value);
                }}
                aria-label="最小起订量"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          <label className="supplier-form-field">
            <span>
              加购步长 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={purchaseStep}
                inputMode="numeric"
                onChange={(e) => {
                  markEdited();
                  setPurchaseStep(e.target.value);
                }}
                aria-label="加购步长"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          {publishMode === "SINGLE" && (
            <label className="supplier-form-field">
              <span>
                初始可售库存 <em>*</em>
              </span>
              <div className="supplier-suffix-input">
                <input
                  value={initialStock}
                  inputMode="numeric"
                  onChange={(e) => {
                    markEdited();
                    setInitialStock(e.target.value);
                  }}
                  aria-label="初始库存"
                />
                <i>{unit || "件"}</i>
              </div>
            </label>
          )}
          <label className="supplier-form-field">
            <span>
              单笔运费（元） <em>*</em>
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={deliveryFeeYuan}
                inputMode="decimal"
                onChange={(e) => {
                  markEdited();
                  setDeliveryFeeYuan(e.target.value);
                }}
                aria-label="单笔运费"
              />
            </div>
          </label>

          <div className="supplier-form-field supplier-field-span-2">
            <div className="mixed-select-label-row">
              <span>同店混批规则组（选填）</span>
              <button
                type="button"
                className="link-action-btn"
                onClick={onOpenMixedSettings}
              >
                管理混批规则
              </button>
            </div>
            <select
              value={mixedGroupId}
              onChange={(e) => {
                markEdited();
                setMixedGroupId(e.target.value);
              }}
              aria-label="同店混批规则组"
            >
              <option value="">不参与混批（按单款最小起批量独立校验）</option>
              {mixedPolicies
                .filter((p) => p.enabled)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatMixedPolicySummary(p)}
                  </option>
                ))}
            </select>
          </div>

          <div className="supplier-field-span-2">
            <button
              type="button"
              className="optional-toggle-btn"
              onClick={() => setShowCustomCodes((prev) => !prev)}
            >
              <span>
                {publishMode === "BATCH"
                  ? `同款共用款号（${spuId}）`
                  : `款号与店内货号（自动生成 ${skuCode}）`}
              </span>
              <Icon name="chevron" size={14} />
            </button>
            {showCustomCodes && (
              <div className="quote-field-grid mt-10">
                <label className="supplier-form-field">
                  <span>同款款号</span>
                  <input
                    value={spuId}
                    readOnly={succeededBatchCount > 0}
                    onChange={(e) => {
                      markEdited();
                      setSpuId(e.target.value);
                    }}
                    placeholder="同款多规格共用款号"
                    aria-label="SPU编码"
                  />
                </label>
                {publishMode === "SINGLE" && (
                  <label className="supplier-form-field">
                    <span>店内规格货号</span>
                    <input
                      value={skuCode}
                      onChange={(e) => {
                        markEdited();
                        setSkuCode(e.target.value);
                      }}
                      placeholder="店内唯一的规格货号"
                      aria-label="SKU编码"
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>
              {publishMode === "BATCH" ? "默认阶梯批发价设置" : "阶梯批发价设置"}
            </b>
            <small>
              {publishMode === "BATCH"
                ? "各规格默认继承此阶梯价，也可在下表中单独覆盖首档价"
                : "设置多档批发折扣，鼓励采购商整箱大批量拿货"}
            </small>
          </div>
          <div className="quote-tier-editor">
            <div className="quote-tier-row is-head">
              <span>起批档位（{unit || "件"}）</span>
              <span>含税单价（元/{unit || "件"}）</span>
              <span />
            </div>
            {tiers.map((tier, index) => {
              const disc =
                index > 0
                  ? formatDiscountTag(
                      basePriceNum,
                      Number.parseFloat(tier.unitPrice),
                    )
                  : "";
              return (
                <div className="quote-tier-row" key={index}>
                  {index === 0 ? (
                    <span className="quote-tier-base-badge">基准批发价</span>
                  ) : (
                    <label className="quote-tier-input">
                      <small>满</small>
                      <input
                        value={tier.threshold}
                        inputMode="numeric"
                        aria-label={`新建第${index + 1}档数量`}
                        onChange={(e) => {
                          markEdited();
                          setTiers((prev) =>
                            prev.map((row, idx) =>
                              idx === index
                                ? { ...row, threshold: e.target.value }
                                : row,
                            ),
                          );
                        }}
                      />
                    </label>
                  )}
                  <label className="quote-tier-input">
                    <small>¥</small>
                    <input
                      value={tier.unitPrice}
                      inputMode="decimal"
                      aria-label={`新建第${index + 1}档单价`}
                      onChange={(e) => {
                        markEdited();
                        setTiers((prev) =>
                          prev.map((row, idx) =>
                            idx === index
                              ? { ...row, unitPrice: e.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                    {disc && <em className="tier-discount-tag">{disc}</em>}
                  </label>
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={index === 0}
                    aria-label={`移除第${index + 1}档`}
                    onClick={() => {
                      markEdited();
                      setTiers((prev) => prev.filter((_, idx) => idx !== index));
                    }}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="quote-add-tier"
            disabled={tiers.length >= 30}
            onClick={addTier}
          >
            <Icon name="plus" size={15} />
            添加阶梯价档位
          </button>
        </div>

        {publishMode === "SINGLE" ? (
          <div className="quote-editor-section">
            <div className="quote-tier-heading">
              <b>规格参数（选填，最多 10 项）</b>
              <small>同款不同规格在买家端详情页自动聚合展示</small>
            </div>
            <div className="merchant-kv-list">
              {specs.map((pair, idx) => (
                <div className="merchant-kv-row" key={idx}>
                  <input
                    value={pair.key}
                    onChange={(e) => {
                      markEdited();
                      setSpecs((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, key: e.target.value } : item,
                        ),
                      );
                    }}
                    placeholder="规格名（如：容量 / 尺码）"
                    aria-label={`规格名${idx + 1}`}
                  />
                  <input
                    value={pair.value}
                    onChange={(e) => {
                      markEdited();
                      setSpecs((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, value: e.target.value } : item,
                        ),
                      );
                    }}
                    placeholder="规格值（如：500ml / 特硬五层）"
                    aria-label={`规格值${idx + 1}`}
                  />
                  <button
                    type="button"
                    className="quote-tier-delete"
                    onClick={() => {
                      markEdited();
                      setSpecs((prev) =>
                        prev.length === 1
                          ? [{ key: "", value: "" }]
                          : prev.filter((_, i) => i !== idx),
                      );
                    }}
                    aria-label={`删除规格${idx + 1}`}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ))}
            </div>
            {specs.length < 10 && (
              <button
                type="button"
                className="quote-add-tier"
                onClick={() => {
                  markEdited();
                  setSpecs((prev) => [...prev, { key: "", value: "" }]);
                }}
              >
                <Icon name="plus" size={15} />
                添加规格属性
              </button>
            )}
          </div>
        ) : (
          <div className="quote-editor-section">
            <div className="quote-tier-heading">
              <b>批量添加规格（{batchRows.length} 个）</b>
              {failedBatchCount > 0 && (
                <small>修正标红行后可单独重试</small>
              )}
            </div>

            <div className="batch-dim-bar">
              <div className="member-tag-list">
                {batchSpecKeys.map((dim) => (
                  <span className="member-tag-chip" key={dim}>
                    <b>{dim}</b>
                    {batchSpecKeys.length > 1 && succeededBatchCount === 0 && (
                      <button
                        type="button"
                        onClick={() => removeBatchSpecDimension(dim)}
                        aria-label={`移除维度${dim}`}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {batchSpecKeys.length < 4 && succeededBatchCount === 0 && (
                <div className="batch-dim-add">
                  <input
                    value={newSpecDimInput}
                    onChange={(e) => setNewSpecDimInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addBatchSpecDimension();
                      }
                    }}
                    placeholder="新增规格维度（如：层数 / 颜色）"
                    aria-label="新增规格维度名称"
                  />
                  <button
                    type="button"
                    className="supplier-outline-button supplier-btn-xs"
                    onClick={addBatchSpecDimension}
                  >
                    + 添加维度
                  </button>
                </div>
              )}
            </div>

            <div className="batch-sku-matrix">
              {batchRows.map((row, rowIdx) => {
                const locked =
                  row.status === "SUCCESS" || row.status === "SUBMITTING";
                return (
                  <div
                    className={`batch-sku-row is-${row.status.toLowerCase()}`}
                    key={row.rowId}
                  >
                    <div className="batch-sku-row-head">
                      <span className="batch-sku-index">
                        规格 #{rowIdx + 1}
                      </span>
                      <span className="batch-sku-status">
                        {row.status === "SUCCESS" && (
                          <i className="supplier-status-pill tone-green">
                            <Icon name="check" size={12} /> 已发布{" "}
                            {row.createdOfferId
                              ? `#${shortCode(row.createdOfferId, 6)}`
                              : ""}
                          </i>
                        )}
                        {row.status === "SUBMITTING" && (
                          <i className="supplier-status-pill tone-blue">
                            提交中…
                          </i>
                        )}
                        {row.status === "FAILED" && (
                          <i className="supplier-status-pill tone-red">
                            <Icon name="alert" size={12} />{" "}
                            {row.errorMsg || "提交失败"}
                          </i>
                        )}
                        {row.status === "IDLE" && (
                          <i className="supplier-status-pill tone-gray">
                            待提交
                          </i>
                        )}
                      </span>
                      <div className="batch-sku-row-tools">
                        <button
                          type="button"
                          className="link-action-btn"
                          disabled={submitting}
                          onClick={() => handleCopyPreviousBatchRow(rowIdx)}
                        >
                          复制本行
                        </button>
                        <button
                          type="button"
                          className="quote-tier-delete"
                          disabled={locked || batchRows.length <= 1 || submitting}
                          onClick={() => handleRemoveBatchRow(row.rowId)}
                          aria-label={`删除第${rowIdx + 1}行规格`}
                        >
                          <Icon name="close" size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="batch-sku-fields">
                      {batchSpecKeys.map((dimKey) => (
                        <label className="supplier-form-field" key={dimKey}>
                          <span>
                            {dimKey} <em>*</em>
                          </span>
                          <input
                            value={row.specValues[dimKey] ?? ""}
                            readOnly={locked}
                            onChange={(e) =>
                              updateBatchRow(row.rowId, (curr) => ({
                                specValues: {
                                  ...curr.specValues,
                                  [dimKey]: e.target.value,
                                },
                              }))
                            }
                            placeholder={`填写${dimKey}`}
                          />
                        </label>
                      ))}
                      <label className="supplier-form-field">
                        <span>
                          SKU 货号 <em>*</em>
                        </span>
                        <input
                          value={row.skuCode}
                          readOnly={locked}
                          onChange={(e) =>
                            updateBatchRow(row.rowId, () => ({
                              skuCode: e.target.value,
                            }))
                          }
                          placeholder="店内唯一货号"
                        />
                      </label>
                      <label className="supplier-form-field">
                        <span>独立首档价（选填）</span>
                        <div className="supplier-prefix-input">
                          <i>¥</i>
                          <input
                            value={row.overrideBasePriceYuan}
                            readOnly={locked}
                            inputMode="decimal"
                            onChange={(e) =>
                              updateBatchRow(row.rowId, () => ({
                                overrideBasePriceYuan: e.target.value,
                              }))
                            }
                            placeholder={`默认 ${tiers[0]?.unitPrice || "—"}`}
                          />
                        </div>
                      </label>
                      <label className="supplier-form-field">
                        <span>
                          初始库存（{unit || "件"}） <em>*</em>
                        </span>
                        <input
                          value={row.stock}
                          readOnly={locked}
                          inputMode="numeric"
                          onChange={(e) =>
                            updateBatchRow(row.rowId, () => ({
                              stock: e.target.value,
                            }))
                          }
                        />
                      </label>
                      {fulfillmentMode === "SUPPLIER_DROPSHIP" && (
                        <label className="supplier-form-field">
                          <span>厂家货号（选填）</span>
                          <input
                            value={row.supplierSkuCode}
                            readOnly={locked}
                            onChange={(e) =>
                              updateBatchRow(row.rowId, () => ({
                                supplierSkuCode: e.target.value,
                              }))
                            }
                            placeholder={supplierSkuCode || "对应厂家SKU"}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="batch-matrix-actions">
              <button
                type="button"
                className="quote-add-tier"
                disabled={submitting || batchRows.length >= 30}
                onClick={handleAddEmptyBatchRow}
              >
                <Icon name="plus" size={15} />
                新增空白规格行
              </button>
              <button
                type="button"
                className="supplier-outline-button"
                disabled={submitting || batchRows.length >= 30}
                onClick={() => handleCopyPreviousBatchRow()}
              >
                复制上一行
              </button>
            </div>
          </div>
        )}

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>配送方式与商品图</b>
          </div>
          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>快递物流发货</span>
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
              <span>支持到店自提</span>
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={setPrimaryImage}
            onRemove={removeImage}
          />

          <label className="supplier-form-field">
            <span>采购说明（选填）</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={description}
              onChange={(e) => {
                markEdited();
                setDescription(e.target.value);
              }}
              placeholder="如整箱装箱数、发货截单时效与开票说明"
              aria-label="商品详情描述"
            />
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
          {succeededBatchCount > 0 ? "完成并关闭" : "取消"}
        </button>
        {publishMode === "SINGLE" ? (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canCreate || uploading || submitting}
            onClick={() => void submitSingle()}
          >
            {submitting ? "提交中…" : "确认发布并送审"}
          </button>
        ) : (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={
              !canCreate ||
              uploading ||
              submitting ||
              pendingBatchCount === 0
            }
            onClick={() => void submitBatch()}
          >
            {submitting
              ? "提交中…"
              : failedBatchCount > 0
                ? `重试失败项 (${pendingBatchCount})`
                : `批量发布 ${pendingBatchCount} 个规格并送审`}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
