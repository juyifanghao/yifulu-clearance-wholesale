import { useEffect, useReducer, useRef, useState } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { SupplierItem } from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import { formatMerchantError } from "../merchantApi";
import {
  reviseClearanceLot,
  type ClearanceLotRecord,
} from "../api/merchantClearanceApi";
import { suspendMerchantListing } from "../api/merchantListingApi";
import { SupplierDrawer } from "../shared";
import { effectiveLotState, statusLabel } from "./clearanceHelpers";
import {
  createClearanceBlobRegistry,
  uploadClearanceGalleryFiles,
  type ClearanceBlobRegistry,
} from "./clearanceBlobGuard";
import {
  clearanceReviseFormReducer,
  createInitialClearanceReviseState,
  deriveReviseInitialInputs,
  isClearanceReviseDirty,
  validateClearanceReviseForm,
} from "./clearanceReviseModel";
import {
  ClearanceReviseFieldsSection,
  ClearanceReviseSummarySection,
} from "./ClearanceReviseSections";

export function ClearanceReviseDrawer({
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
  const initialInputs = deriveReviseInitialInputs(lot);
  const [form, dispatch] = useReducer(
    clearanceReviseFormReducer,
    undefined,
    () => createInitialClearanceReviseState(lot, suppliers, initialInputs),
  );
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const mountedRef = useRef(true);
  const uploadingRef = useRef(false);
  const busyRef = useRef(false);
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

  const showStock = canReadInventory && lot.hasInventory;
  const isPublished = lot.listingState === "PUBLISHED";
  const isSoldTakeAll =
    showStock && lot.saleMode === "TAKE_ALL" && lot.sold > 0;
  const hasReserved = showStock && lot.reserved > 0;
  const canEditFields = canEdit && !isSoldTakeAll && !hasReserved;
  const notExpired =
    !lot.expiresAt || new Date(lot.expiresAt).getTime() > Date.now();

  const dirty = isClearanceReviseDirty(form, lot, canEditFields, initialInputs);

  const addFiles = async (files: File[]) => {
    if (uploadingRef.current || busyRef.current) return;
    if (form.images.length + files.length > 8) {
      setError("最多保留 8 张实拍图片");
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setError("");
    try {
      const added = await uploadClearanceGalleryFiles(files, {
        mockPrefix: "mock_rev",
        isMounted: () => mountedRef.current,
        registry: getBlobRegistry(),
      });
      if (!added || !mountedRef.current) return;
      dispatch({ type: "APPEND_IMAGES", items: added });
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "图片上传失败"));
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

  const runRestock = onRestock
    ? async (quantity: number, reason: string) => {
        if (busyRef.current || uploadingRef.current) return;
        busyRef.current = true;
        setBusy(true);
        try {
          await onRestock(quantity, reason);
        } catch (cause) {
          if (mountedRef.current) {
            setError(formatMerchantError(cause, "返仓登记失败"));
          }
        } finally {
          busyRef.current = false;
          if (mountedRef.current) {
            setBusy(false);
          }
        }
      }
    : undefined;

  const handleResubmit = async () => {
    if (busyRef.current || uploadingRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onResubmit();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "重新提审失败"));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const submitRevise = async () => {
    if (!canEditFields || busyRef.current || uploadingRef.current) return;
    const validated = validateClearanceReviseForm({ form, lot });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }
    busyRef.current = true;
    setError("");
    setBusy(true);
    try {
      if (api.isLive()) {
        if (isPublished) {
          await suspendMerchantListing(lot.listingId, "商家下架调整清仓信息");
          if (!mountedRef.current) return;
        }
        await reviseClearanceLot(validated.payload);
      }
      if (!mountedRef.current) return;
      getBlobRegistry().handoffToCache(form.images);
      await onRevised(isPublished);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "修订清仓批次失败"));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <SupplierDrawer
      title="编辑清仓批次"
      subtitle={`${statusLabel(effectiveLotState(lot))} · ${
        lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"
      }`}
      dirty={dirty}
      busy={busy || uploading}
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
        <ClearanceReviseSummarySection
          lot={lot}
          showStock={showStock}
          canReadInventory={canReadInventory}
          isPublished={isPublished}
          canEditFields={canEditFields}
          hasReserved={hasReserved}
          isSoldTakeAll={isSoldTakeAll}
          busy={busy || uploading}
          onRunRestock={runRestock}
        />

        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={form.fulfillmentMode}
            supplierId={form.supplierId}
            supplierSkuCode={form.supplierSkuCode}
            supplierCostYuan={form.supplierCostYuan}
            suppliers={suppliers}
            disabled={!canEditFields}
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

        <ClearanceReviseFieldsSection
          lot={lot}
          form={form}
          canEditFields={canEditFields}
          isPublished={isPublished}
          notExpired={notExpired}
          uploading={uploading}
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
              disabled={busy || uploading}
              onClick={() => void handleResubmit()}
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
