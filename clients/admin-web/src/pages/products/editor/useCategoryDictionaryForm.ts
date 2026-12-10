import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  type FormEvent,
} from "react";
import {
  usePlatformCategoriesQuery,
  useSaveCategoryMutation,
} from "../../../queries/platform/platformCatalogQueries";
import type { CategoryOption, MarketScene, ToastMessage } from "../../../types";
import { validateCategoryDraft, type CategoryPreset } from "../productHelpers";
import {
  categoryDictionaryReducer,
  createInitialCategoryDictionaryState,
  isCategoryDictionaryDirty,
  selectRootCategories,
  type CategoryDictionaryState,
} from "./categoryDictionaryModel";

export interface UseCategoryDictionaryFormOptions {
  liveUserId?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

export interface UseCategoryDictionaryFormResult {
  state: CategoryDictionaryState;
  isDirty: boolean;
  rootCategories: CategoryOption[];
  categoryNameByCode: Map<string, string>;
  loadCategories: () => Promise<void>;
  setCode: (value: string) => void;
  setName: (value: string) => void;
  setParentCode: (value: string) => void;
  setSortOrder: (value: string) => void;
  setEnabled: (value: boolean) => void;
  toggleScene: (scene: MarketScene) => void;
  applyPreset: (preset: CategoryPreset) => void;
  selectForEdit: (item: CategoryOption) => void;
  resetDraft: () => void;
  handleSubmit: (event: FormEvent) => void;
}

/** 平台类目字典表单状态、TanStack Query 列表拉取与 useCommandMutation 保存流程 Hook */
export function useCategoryDictionaryForm({
  liveUserId,
  onNotify,
}: UseCategoryDictionaryFormOptions): UseCategoryDictionaryFormResult {
  const [state, dispatch] = useReducer(
    categoryDictionaryReducer,
    undefined,
    createInitialCategoryDictionaryState,
  );

  const categoriesQuery = usePlatformCategoriesQuery(liveUserId, true);

  useEffect(() => {
    if (categoriesQuery.isPending) {
      dispatch({ type: "LOAD_START" });
    } else if (categoriesQuery.data) {
      dispatch({ type: "LOAD_SUCCESS", items: categoriesQuery.data });
    } else if (categoriesQuery.error) {
      dispatch({
        type: "LOAD_ERROR",
        error:
          categoriesQuery.error instanceof Error
            ? categoriesQuery.error.message
            : "读取类目列表失败",
      });
    }
  }, [
    categoriesQuery.isPending,
    categoriesQuery.data,
    categoriesQuery.error,
  ]);

  const saveCategoryMutation = useSaveCategoryMutation(liveUserId, {
    onSuccess: (_saved, payload) => {
      dispatch({ type: "SAVE_LIVE_SUCCESS" });
      onNotify?.(`类目「${payload.name}」已保存生效`, "success");
    },
    onError: (cause) => {
      dispatch({
        type: "SAVE_ERROR",
        error: cause instanceof Error ? cause.message : "类目保存失败",
      });
    },
  });

  const loadCategories = useCallback(async () => {
    dispatch({ type: "LOAD_START" });
    await categoriesQuery.refetch();
  }, [categoriesQuery]);

  const isDirty = isCategoryDictionaryDirty(state);

  const rootCategories = useMemo(
    () => selectRootCategories(state.items, state.code),
    [state.items, state.code],
  );

  const categoryNameByCode = useMemo(
    () => new Map(state.items.map((item) => [item.code, item.name])),
    [state.items],
  );

  const setCode = useCallback((value: string) => {
    dispatch({ type: "SET_CODE", value });
  }, []);

  const setName = useCallback((value: string) => {
    dispatch({ type: "SET_NAME", value });
  }, []);

  const setParentCode = useCallback((value: string) => {
    dispatch({ type: "SET_PARENT_CODE", value });
  }, []);

  const setSortOrder = useCallback((value: string) => {
    dispatch({ type: "SET_SORT_ORDER", value });
  }, []);

  const setEnabled = useCallback((value: boolean) => {
    dispatch({ type: "SET_ENABLED", value });
  }, []);

  const toggleScene = useCallback((scene: MarketScene) => {
    dispatch({ type: "TOGGLE_SCENE", scene });
  }, []);

  const applyPreset = useCallback((preset: CategoryPreset) => {
    dispatch({ type: "APPLY_PRESET", preset });
  }, []);

  const selectForEdit = useCallback((item: CategoryOption) => {
    dispatch({ type: "SELECT_FOR_EDIT", item });
  }, []);

  const resetDraft = useCallback(() => {
    dispatch({ type: "RESET_DRAFT" });
  }, []);

  const handleSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      const validated = validateCategoryDraft({
        code: state.code,
        name: state.name,
        parentCode: state.parentCode,
        scenes: state.scenes,
        sortOrder: state.sortOrder,
        enabled: state.enabled,
      });
      if (!validated.ok) {
        dispatch({ type: "SET_ERROR", error: validated.error });
        return;
      }
      if (saveCategoryMutation.isLocked()) return;
      dispatch({ type: "SAVE_START" });
      saveCategoryMutation.submit(validated.payload);
    },
    [
      saveCategoryMutation,
      state.code,
      state.enabled,
      state.name,
      state.parentCode,
      state.scenes,
      state.sortOrder,
    ],
  );

  return {
    state: {
      ...state,
      saving: state.saving || saveCategoryMutation.isPending,
    },
    isDirty,
    rootCategories,
    categoryNameByCode,
    loadCategories,
    setCode,
    setName,
    setParentCode,
    setSortOrder,
    setEnabled,
    toggleScene,
    applyPreset,
    selectForEdit,
    resetDraft,
    handleSubmit,
  };
}
