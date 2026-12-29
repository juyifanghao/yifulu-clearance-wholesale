import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  fetchAuthorizedMerchantEvidenceUrl,
  formatMerchantClientError,
  uploadMerchantProductEvidence,
} from "../../../queries/merchantQueries";
import { api } from "../../../services/api";
import type { FulfillmentMode } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import {
  clearSavedWholesaleDraft,
  readSavedWholesaleDraft,
  writeSavedWholesaleDraft,
  type BatchSkuRow,
  type PublishMode,
  type WholesaleCloneSeed,
  type WholesaleSavedDraft,
} from "./offerHelpers";
import {
  buildRestoredWholesaleFormState,
  type WholesaleCreateFormState,
} from "./wholesaleCreateFormReducer";
import {
  buildWholesaleDraftSnapshot,
  type TierDraftInput,
} from "./wholesaleCreateModel";
import {
  createOwnedBlobUrlRegistry,
  hydrateWholesaleDraftImages,
  uploadWholesaleGalleryFiles,
} from "./wholesaleCreateSubmit";

export interface UseWholesaleDraftAndGalleryOptions {
  liveUserId?: string;
  merchantId: string;
  seed?: WholesaleCloneSeed;
  baseSkuPrefix: string;
  images: GalleryImageItem[];
  userEdited: boolean;
  draftRevision: number;
  batchSpecKeys: string[];
  batchRows: BatchSkuRow[];
  watchedPublishMode: PublishMode;
  watchedCategory: string;
  watchedMixedGroupId: string;
  watchedUnit: string;
  watchedTiers: TierDraftInput[];
  watchedFulfillmentMode: FulfillmentMode;
  submittingRef: { readonly current: boolean };
  setImages: Dispatch<SetStateAction<GalleryImageItem[]>>;
  setUserEdited: Dispatch<SetStateAction<boolean>>;
  setDraftRevision: Dispatch<SetStateAction<number>>;
  setBatchSpecKeys: Dispatch<SetStateAction<string[]>>;
  setBatchRows: Dispatch<SetStateAction<BatchSkuRow[]>>;
  setError: Dispatch<SetStateAction<string>>;
  assembleFormState: () => WholesaleCreateFormState;
  applyRestoredFormFields: (restored: WholesaleCreateFormState) => void;
}

export function useWholesaleDraftAndGallery({
  liveUserId,
  merchantId,
  seed,
  baseSkuPrefix,
  images,
  userEdited,
  draftRevision,
  batchSpecKeys,
  batchRows,
  watchedPublishMode,
  watchedCategory,
  watchedMixedGroupId,
  watchedUnit,
  watchedTiers,
  watchedFulfillmentMode,
  submittingRef,
  setImages,
  setUserEdited,
  setDraftRevision,
  setBatchSpecKeys,
  setBatchRows,
  setError,
  assembleFormState,
  applyRestoredFormFields,
}: UseWholesaleDraftAndGalleryOptions) {
  const [uploading, setUploading] = useState(false);
  const [recoverableDraft, setRecoverableDraft] =
    useState<WholesaleSavedDraft | null>(() =>
      seed ? null : readSavedWholesaleDraft(merchantId, liveUserId),
    );

  const mountedRef = useRef(true);
  const blobUrlsRef = useRef(createOwnedBlobUrlRegistry());
  const restoreEpochRef = useRef(0);
  const uploadingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    const registry = blobUrlsRef.current;
    return () => {
      mountedRef.current = false;
      restoreEpochRef.current += 1;
      registry.revokeAll();
    };
  }, []);

  useEffect(() => {
    if (seed) {
      setRecoverableDraft(null);
      return;
    }
    setRecoverableDraft(readSavedWholesaleDraft(merchantId, liveUserId));
  }, [merchantId, liveUserId, seed]);

  useEffect(() => {
    if (!userEdited || !merchantId || !liveUserId) return;
    const timer = window.setTimeout(() => {
      const current = assembleFormState();
      writeSavedWholesaleDraft(
        merchantId,
        buildWholesaleDraftSnapshot({
          savedAt: new Date().toISOString(),
          ...current,
        }),
        liveUserId,
      );
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    userEdited,
    draftRevision,
    merchantId,
    liveUserId,
    images,
    batchSpecKeys,
    batchRows,
    watchedPublishMode,
    watchedCategory,
    watchedMixedGroupId,
    watchedUnit,
    watchedTiers,
    watchedFulfillmentMode,
  ]);

  const handleRestoreDraft = async () => {
    if (!recoverableDraft) return;
    const restoreEpoch = ++restoreEpochRef.current;
    const d = recoverableDraft;
    let hydrated: GalleryImageItem[] = [];
    if (d.images?.length) {
      hydrated = await hydrateWholesaleDraftImages(
        d.images,
        fetchAuthorizedMerchantEvidenceUrl,
      );
      if (!mountedRef.current || restoreEpochRef.current !== restoreEpoch) {
        return;
      }
    }
    const restored = buildRestoredWholesaleFormState(
      assembleFormState(),
      d,
      baseSkuPrefix,
      hydrated,
    );
    applyRestoredFormFields(restored);
    setBatchSpecKeys(restored.batchSpecKeys);
    setBatchRows(restored.batchRows);
    setImages(restored.images);
    setUserEdited(true);
    setRecoverableDraft(null);
  };

  const handleDiscardDraft = () => {
    restoreEpochRef.current += 1;
    clearSavedWholesaleDraft(merchantId, liveUserId);
    setRecoverableDraft(null);
  };

  const addFiles = async (files: File[]) => {
    if (uploadingRef.current || submittingRef.current) return;
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张商品实拍图");
      return;
    }
    restoreEpochRef.current += 1;
    uploadingRef.current = true;
    setError("");
    setUploading(true);
    try {
      const { uploaded, localUrls } = await uploadWholesaleGalleryFiles(files, {
        uploadProductImage: uploadMerchantProductEvidence,
        getCachedEvidenceUrl: (id) => api.getCachedEvidenceUrl(id),
        isMounted: () => mountedRef.current,
      });
      if (!mountedRef.current) {
        for (const url of localUrls.values()) URL.revokeObjectURL(url);
        return;
      }
      blobUrlsRef.current.trackAll(localUrls);
      setUserEdited(true);
      setDraftRevision((prev) => prev + 1);
      setImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "商品图片上传失败"));
      }
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) setUploading(false);
    }
  };

  const handleRemoveImage = (id: string) => {
    restoreEpochRef.current += 1;
    blobUrlsRef.current.revoke(id);
    setUserEdited(true);
    setDraftRevision((prev) => prev + 1);
    setError("");
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleSetPrimaryImage = (id: string) => {
    setUserEdited(true);
    setDraftRevision((prev) => prev + 1);
    setError("");
    setImages((prev) => {
      const hit = prev.find((img) => img.id === id);
      if (!hit) return prev;
      return [hit, ...prev.filter((img) => img.id !== id)];
    });
  };

  const handoffEvidenceUrls = () => {
    blobUrlsRef.current.handoff(images, (id, url) =>
      api.cacheEvidenceUrl(id, url),
    );
  };

  return {
    uploading,
    recoverableDraft,
    mountedRef,
    uploadingRef,
    handleRestoreDraft,
    handleDiscardDraft,
    addFiles,
    handleRemoveImage,
    handleSetPrimaryImage,
    handoffEvidenceUrls,
  };
}
