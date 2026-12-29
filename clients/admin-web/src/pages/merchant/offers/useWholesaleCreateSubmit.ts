import type { Dispatch, SetStateAction } from "react";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import {
  formatMerchantClientError,
  merchantQueryKeys,
  useCreateWholesaleOfferMutation,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../../../queries/merchantQueries";
import { httpClient } from "../../../services/httpClient";
import type { Product } from "../../../types";
import { clearSavedWholesaleDraft, type BatchSkuRow } from "./offerHelpers";
import type { WholesaleCreateFormState } from "./wholesaleCreateFormReducer";
import {
  markBatchRowFailed,
  markBatchRowSubmitting,
  markBatchRowSucceeded,
  validateSharedWholesaleFields,
  type ValidatedSharedWholesaleFields,
} from "./wholesaleCreateModel";
import {
  submitBatchWholesaleOffers,
  submitSingleWholesaleOffer,
} from "./wholesaleCreateSubmit";

export interface UseWholesaleCreateSubmitOptions {
  liveUserId?: string;
  merchantId: string;
  merchantName: string;
  canCreate: boolean;
  isSelfOperated: boolean;
  selectedMixedPolicy: MerchantMixedPolicy | null;
  mountedRef: { readonly current: boolean };
  uploadingRef: { readonly current: boolean };
  submittingRef: { current: boolean };
  setSubmitting: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  setBatchRows: Dispatch<SetStateAction<BatchSkuRow[]>>;
  assembleFormState: () => WholesaleCreateFormState;
  onItemCreated: (product: Product, detail: MerchantWholesaleDetail) => void;
  onCompleted: (
    publishedCount: number,
    usedBatchMode: boolean,
  ) => Promise<void> | void;
}

export function useWholesaleCreateSubmit({
  liveUserId,
  merchantId,
  merchantName,
  canCreate,
  isSelfOperated,
  selectedMixedPolicy,
  mountedRef,
  uploadingRef,
  submittingRef,
  setSubmitting,
  setError,
  setBatchRows,
  assembleFormState,
  onItemCreated,
  onCompleted,
}: UseWholesaleCreateSubmitOptions) {
  const queryClient = useAppQueryClient();
  const createOfferMutation = useCreateWholesaleOfferMutation(
    liveUserId,
    merchantId,
  );

  const runGuardedSubmit = async (
    task: (
      currentState: WholesaleCreateFormState,
      shared: ValidatedSharedWholesaleFields,
    ) => Promise<void>,
  ) => {
    if (submittingRef.current || uploadingRef.current) return;
    const currentState = assembleFormState();
    const result = validateSharedWholesaleFields({
      canCreate,
      selectedMixedPolicy,
      imageCount: currentState.images.length,
      ...currentState,
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    submittingRef.current = true;
    try {
      await task(currentState, result.value);
    } finally {
      submittingRef.current = false;
    }
  };

  const submitSingle = () =>
    runGuardedSubmit((currentState, shared) =>
      submitSingleWholesaleOffer({
        form: currentState,
        merchantId,
        merchantName,
        shared,
        publishImmediately: isSelfOperated,
        isMounted: () => mountedRef.current,
        formatError: formatMerchantClientError,
        clearDraft: (mid) => clearSavedWholesaleDraft(mid, liveUserId),
        setSubmitting: (busy) => mountedRef.current && setSubmitting(busy),
        setError: (msg) => mountedRef.current && setError(msg),
        onItemCreated,
        onCompleted,
        createOffer: async (payload) => {
          const outcome = await createOfferMutation.submitAsync({ payload });
          if (!outcome.executed) {
            throw new Error("请求正在提交中，请勿重复点击");
          }
          return outcome.data;
        },
      }),
    );

  const submitBatch = () =>
    runGuardedSubmit(async (currentState, shared) => {
      await submitBatchWholesaleOffers({
        form: currentState,
        merchantId,
        merchantName,
        shared,
        publishImmediately: isSelfOperated,
        isMounted: () => mountedRef.current,
        formatError: formatMerchantClientError,
        clearDraft: (mid) => clearSavedWholesaleDraft(mid, liveUserId),
        setSubmitting: (busy) => mountedRef.current && setSubmitting(busy),
        setError: (msg) => mountedRef.current && setError(msg),
        onItemCreated,
        onCompleted,
        createOfferWithKey: (payload, idempotencyKey) =>
          httpClient.command("wholesale.create", payload, {
            surface: "merchant",
            idempotencyKey,
          }),
        onRowSubmitting: (rowId) =>
          setBatchRows((prev) => markBatchRowSubmitting(prev, rowId)),
        onRowSucceeded: (rowId, createdOfferId) =>
          setBatchRows((prev) =>
            markBatchRowSucceeded(prev, rowId, createdOfferId),
          ),
        onRowFailed: (rowId, errorMsg) =>
          setBatchRows((prev) => markBatchRowFailed(prev, rowId, errorMsg)),
      });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: merchantQueryKeys.wholesaleCatalogPrefix(
            liveUserId,
            merchantId,
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: merchantQueryKeys.dashboardPrefix(liveUserId, merchantId),
        }),
      ]);
    });

  return {
    createOfferPending: createOfferMutation.isPending,
    submitSingle,
    submitBatch,
  };
}
