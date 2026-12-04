import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { CategoryOption, SupplierItem } from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import { formatMerchantError } from "../merchantApi";
import { createClearanceLot } from "../api/merchantClearanceApi";
import { SupplierDrawer } from "../shared";
import {
  createClearanceBlobRegistry,
  uploadClearanceGalleryFiles,
  type ClearanceBlobRegistry,
} from "./clearanceBlobGuard";
import {
  clearanceCreateFormReducer,
  createInitialClearanceCreateState,
  isClearanceCreateDirty,
  validateClearanceCreateForm,
} from "./clearanceCreateModel";
import { ClearanceCreateDisclosureSection } from "./ClearanceCreateDisclosureSection";
import { ClearanceCreateSaleSection } from "./ClearanceCreateSaleSection";

export function ClearanceCreateDrawer({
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
  const [form, dispatch] = useReducer(
    clearanceCreateFormReducer,
    undefined,
    () =>
      createInitialClearanceCreateState(
        selectableCategories[0]?.code ?? "EQUIPMENT",
        suppliers,
      ),
  );
  const [showMoreTerms, setShowMoreTerms] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const mountedRef = useRef(true);
  const uploadingRef = useRef(false);
  const submittingRef = useRef(false);
  const blobRegistryRef = useRef<ClearanceBlobRegistry | null>(null);

  const getBlobRegistry = (): ClearanceBlobRegistry => {
    if (!blobRegistryRef.current) {
      blobRegistryRef.current = createClearanceBlobRegistry();
    }
    return blobRegistryRef.current;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      blobRegistryRef.current?.revokeAll();
    };
  }, []);

  useEffect(() => {
    if (
      selectableCategories.length > 0 &&
      !selectableCategories.some((c) => c.code === form.category)
    ) {
      dispatch({
        type: "SET_FIELD",
        patch: { category: selectableCategories[0].code },
      });
    }
  }, [selectableCategories, form.category]);

  const dirty = isClearanceCreateDirty(form);

  const addFiles = async (files: File[]) => {
    if (uploadingRef.current || submittingRef.current) return;
    if (form.images.length + files.length > 8) {
      setError("最多可上传 8 张清仓实拍图片");
      return;
    }
    uploadingRef.current = true;
    setError("");
    setUploading(true);
    try {
      const next = await uploadClearanceGalleryFiles(files, {
        mockPrefix: "mock_lot_img",
        isMounted: () => mountedRef.current,
        registry: getBlobRegistry(),
      });
      if (!next || !mountedRef.current) return;
      dispatch({ type: "APPEND_IMAGES", items: next });
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "实拍图片上传失败"));
      }
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) {
        setUploading(false);
      }
    }
  };

  const removeImage = (id: string) => {
    const target = form.images.find((item) => item.id === id);
    getBlobRegistry().revoke(target?.previewUrl);
    dispatch({ type: "REMOVE_IMAGE", id });
  };

  const submit = async () => {
    if (submittingRef.current || uploadingRef.current) return;
    const validated = validateClearanceCreateForm({
      form,
      merchantId,
      seedSuffix,
      canCreate,
    });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    submittingRef.current = true;
    setError("");
    setSubmitting(true);
    try {
      if (api.isLive()) {
        await createClearanceLot(validated.payload);
      }
      if (!mountedRef.current) return;
      getBlobRegistry().handoffToCache(form.images);
      await onCreated();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "发布清仓批次失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
      }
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
            mode={form.fulfillmentMode}
            supplierId={form.supplierId}
            supplierSkuCode={form.supplierSkuCode}
            supplierCostYuan={form.supplierCostYuan}
            suppliers={suppliers}
            onModeChange={(nextMode) =>
              dispatch({
                type: "SET_FULFILLMENT_MODE",
                mode: nextMode,
                suppliers,
              })
            }
            onSupplierIdChange={(supplierId) =>
              dispatch({ type: "SET_FIELD", patch: { supplierId } })
            }
            onSupplierSkuCodeChange={(supplierSkuCode) =>
              dispatch({ type: "SET_FIELD", patch: { supplierSkuCode } })
            }
            onSupplierCostYuanChange={(supplierCostYuan) =>
              dispatch({ type: "SET_FIELD", patch: { supplierCostYuan } })
            }
          />
        </div>

        <ClearanceCreateSaleSection
          form={form}
          selectableCategories={selectableCategories}
          dispatch={dispatch}
        />

        <ClearanceCreateDisclosureSection
          form={form}
          showMoreTerms={showMoreTerms}
          uploading={uploading}
          onToggleMoreTerms={() => setShowMoreTerms((prev) => !prev)}
          onAddFiles={addFiles}
          onRemoveImage={removeImage}
          dispatch={dispatch}
        />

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
