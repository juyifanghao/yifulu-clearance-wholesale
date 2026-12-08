import { useCallback, useReducer, useRef } from "react";
import type {
  CommandResponsesClearanceLot,
  CommandResponsesWholesaleOffer,
} from "../../../generated/contracts";
import { parseYuanToCents } from "../../../domain/money";
import { api } from "../../../services/api";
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
  onSave: (product: Product) => void;
}

export interface UseProductEditorFormResult {
  state: ProductEditorState;
  priceCents: number | null;
  fieldError: string;
  isDirty: boolean;
  isLive: boolean;
  nextStep: () => void;
  prevStep: () => void;
  setField: (field: ProductEditorTextField, value: string) => void;
  setSaleMode: (saleMode: ProductEditorSaleMode) => void;
  setImageFile: (file: File | null) => void;
  submit: () => Promise<void>;
}

/** 商品编辑器表单状态与 Live/Demo 提交流程 Hook（内置同步防重入提交锁） */
export function useProductEditorForm({
  mode,
  merchantId,
  onSave,
}: UseProductEditorFormOptions): UseProductEditorFormResult {
  const [state, dispatch] = useReducer(
    productEditorReducer,
    mode,
    createInitialProductEditorState,
  );
  // 同步提交锁：在 React 提交 busy=true 渲染前立即拦截双击重复提审
  const submittingRef = useRef(false);

  const priceCents = parseYuanToCents(state.price);
  const fieldError = validateProductEditorFields(
    state.title,
    priceCents,
    state.stock,
  );
  const isDirty = isProductEditorDirty(state) && !state.saved;
  const isLive = api.isLive();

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
    if (submittingRef.current) return;
    if (fieldError || priceCents === null) {
      dispatch({ type: "CLEAR_SAVED" });
      return;
    }

    if (api.isLive()) {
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

      submittingRef.current = true;
      dispatch({ type: "SUBMIT_START" });
      try {
        const evidence = await api.uploadEvidence(check.imageFile);
        let created: CommandResponsesClearanceLot | CommandResponsesWholesaleOffer;
        if (mode === "clearance") {
          created = await api.createClearance(
            buildClearanceCreatePayload({
              merchantId: check.merchantId,
              state,
              priceCents: check.priceCents,
              evidenceId: evidence.id,
            }),
          );
        } else {
          created = await api.createWholesale(
            buildWholesaleCreatePayload({
              merchantId: check.merchantId,
              state,
              priceCents: check.priceCents,
              evidenceId: evidence.id,
            }),
          );
        }
        const product = buildSavedProduct({
          id: created.id,
          listingId: created.id,
          mode,
          merchantId: check.merchantId,
          merchantName: "当前商家",
          state,
        });
        onSave(product);
        dispatch({ type: "SUBMIT_SUCCESS" });
      } catch (cause) {
        dispatch({
          type: "SUBMIT_ERROR",
          error:
            cause instanceof Error ? cause.message : "提交失败，请检查字段和图片",
        });
      } finally {
        submittingRef.current = false;
      }
      return;
    }

    submittingRef.current = true;
    try {
      const product = buildSavedProduct({
        id: `p-${Date.now()}`,
        mode,
        merchantId: "m-001",
        merchantName: "华东商用设备仓",
        state,
      });
      onSave(product);
    } finally {
      submittingRef.current = false;
    }
  }, [fieldError, merchantId, mode, onSave, priceCents, state]);

  return {
    state,
    priceCents,
    fieldError,
    isDirty,
    isLive,
    nextStep,
    prevStep,
    setField,
    setSaleMode,
    setImageFile,
    submit,
  };
}
