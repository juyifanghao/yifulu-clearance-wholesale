import { useCallback, useReducer } from "react";
import { parseYuanToCents } from "../../../domain/money";
import type {
  CommandResponsesClearanceLot,
  CommandResponsesWholesaleOffer,
} from "../../../generated/contracts";
import {
  platformQueryKeys,
  uploadImageEvidence,
} from "../../../queries/platform/platformDashboardQueries";
import { useCommandMutation } from "../../../queries/useCommandMutation";
import { httpClient } from "../../../services/httpClient";
import type { Product, ProductMode } from "../../../types";
import { validateProductEditorFields } from "../productHelpers";
import {
  buildClearanceCreatePayload,
  buildSavedProduct,
  buildWholesaleCreatePayload,
  createInitialProductEditorState,
  isProductEditorDirty,
  productEditorReducer,
  validateProductEditorLiveSubmission,
  type ProductEditorSaleMode,
  type ProductEditorState,
  type ProductEditorTextField,
} from "./productEditorModel";

export interface UseProductEditorFormOptions {
  mode: ProductMode;
  merchantId?: string;
  liveUserId?: string;
  onSave: (product: Product) => void;
}

export interface UseProductEditorFormResult {
  state: ProductEditorState;
  priceCents: number | null;
  fieldError: string;
  isDirty: boolean;
  nextStep: () => void;
  prevStep: () => void;
  setField: (field: ProductEditorTextField, value: string) => void;
  setSaleMode: (saleMode: ProductEditorSaleMode) => void;
  setImageFile: (file: File | null) => void;
  submit: () => Promise<void>;
}

/** 商品编辑器表单状态与 useCommandMutation 同步防重入提交流程 Hook */
export function useProductEditorForm({
  mode,
  merchantId,
  liveUserId,
  onSave,
}: UseProductEditorFormOptions): UseProductEditorFormResult {
  const [state, dispatch] = useReducer(
    productEditorReducer,
    mode,
    createInitialProductEditorState,
  );

  const priceCents = parseYuanToCents(state.price);
  const fieldError = validateProductEditorFields(
    state.title,
    priceCents,
    state.stock,
  );
  const isDirty = isProductEditorDirty(state) && !state.saved;

  const submitMutation = useCommandMutation<
    {
      merchantId: string;
      priceCents: number;
      imageFile: File;
      snapshot: ProductEditorState;
    },
    Product
  >({
    mutationFn: async (vars) => {
      const evidence = await uploadImageEvidence(vars.imageFile, "platform");
      let created:
        | CommandResponsesClearanceLot
        | CommandResponsesWholesaleOffer;
      if (mode === "clearance") {
        created = await httpClient.command<
          "clearance.create",
          CommandResponsesClearanceLot
        >(
          "clearance.create",
          buildClearanceCreatePayload({
            merchantId: vars.merchantId,
            state: vars.snapshot,
            priceCents: vars.priceCents,
            evidenceId: evidence.id,
          }),
          { surface: "platform" },
        );
      } else {
        created = await httpClient.command<
          "wholesale.create",
          CommandResponsesWholesaleOffer
        >(
          "wholesale.create",
          buildWholesaleCreatePayload({
            merchantId: vars.merchantId,
            state: vars.snapshot,
            priceCents: vars.priceCents,
            evidenceId: evidence.id,
          }),
          { surface: "platform" },
        );
      }
      return buildSavedProduct({
        id: created.id,
        listingId: created.id,
        mode,
        merchantId: vars.merchantId,
        merchantName: "当前商家",
        state: vars.snapshot,
      });
    },
    invalidateKeys: [
      platformQueryKeys.productsPrefix(liveUserId),
      platformQueryKeys.inventoryPrefix(liveUserId),
      platformQueryKeys.dashboardPrefix(liveUserId),
    ],
    onSuccess: (product) => {
      onSave(product);
      dispatch({ type: "SUBMIT_SUCCESS" });
    },
    onError: (cause) => {
      dispatch({
        type: "SUBMIT_ERROR",
        error:
          cause instanceof Error ? cause.message : "提交失败，请检查字段和图片",
      });
    },
  });

  const nextStep = useCallback(() => {
    dispatch({ type: "NEXT_STEP" });
  }, []);

  const prevStep = useCallback(() => {
    dispatch({ type: "PREV_STEP" });
  }, []);

  const setField = useCallback(
    (field: ProductEditorTextField, value: string) => {
      dispatch({ type: "SET_FIELD", field, value });
    },
    [],
  );

  const setSaleMode = useCallback((saleMode: ProductEditorSaleMode) => {
    dispatch({ type: "SET_SALE_MODE", saleMode });
  }, []);

  const setImageFile = useCallback((file: File | null) => {
    dispatch({ type: "SET_IMAGE_FILE", file });
  }, []);

  const submit = useCallback(async () => {
    if (submitMutation.isLocked()) return;
    if (fieldError || priceCents === null) {
      dispatch({ type: "CLEAR_SAVED" });
      return;
    }

    const check = validateProductEditorLiveSubmission({
      mode,
      merchantId,
      state,
      priceCents,
      fieldError,
    });
    if (!check.ok) {
      if (check.kind === "field") {
        dispatch({ type: "CLEAR_SAVED" });
      } else {
        dispatch({ type: "SET_LIVE_ERROR", error: check.error });
      }
      return;
    }

    dispatch({ type: "SUBMIT_START" });
    await submitMutation.submitAsync({
      merchantId: check.merchantId,
      priceCents: check.priceCents,
      imageFile: check.imageFile,
      snapshot: state,
    });
  }, [fieldError, merchantId, mode, priceCents, state, submitMutation]);

  return {
    state: {
      ...state,
      busy: state.busy || submitMutation.isPending,
    },
    priceCents,
    fieldError,
    isDirty,
    nextStep,
    prevStep,
    setField,
    setSaleMode,
    setImageFile,
    submit,
  };
}
