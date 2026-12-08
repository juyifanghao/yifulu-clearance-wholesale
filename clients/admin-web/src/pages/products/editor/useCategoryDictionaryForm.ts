import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type FormEvent,
} from "react";
import { api } from "../../../services/api";
import type { CategoryOption, MarketScene, ToastMessage } from "../../../types";
import { validateCategoryDraft, type CategoryPreset } from "../productHelpers";
import {
  categoryDictionaryReducer,
  cloneDemoInitialCategories,
  createInitialCategoryDictionaryState,
  isCategoryDictionaryDirty,
  selectRootCategories,
  type CategoryDictionaryState,
} from "./categoryDictionaryModel";

export interface UseCategoryDictionaryFormOptions {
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
  handleSubmit: (event: FormEvent) => Promise<void>;
}

/** 平台类目字典表单状态、列表拉取与保存提交流程 Hook */
export function useCategoryDictionaryForm({
  onNotify,
}: UseCategoryDictionaryFormOptions): UseCategoryDictionaryFormResult {
  const [state, dispatch] = useReducer(
    categoryDictionaryReducer,
    undefined,
    createInitialCategoryDictionaryState,
  );
  // 同步防重复提交锁：拦截连点保存触发重复写命令
  const savingRef = useRef(false);

  const loadCategories = useCallback(async () => {
    if (!api.isLive()) {
      dispatch({ type: "LOAD_SUCCESS", items: cloneDemoInitialCategories() });
      return;
    }
    dispatch({ type: "LOAD_START" });
    try {
      const list = await api.loadAllPlatformCategories();
      dispatch({ type: "LOAD_SUCCESS", items: list });
    } catch (cause) {
      dispatch({
        type: "LOAD_ERROR",
        error: cause instanceof Error ? cause.message : "读取类目列表失败",
      });
    }
  }, []);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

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
    async (event: FormEvent) => {
      event.preventDefault();
      if (savingRef.current) return;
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

      const { payload } = validated;
      savingRef.current = true;
      dispatch({ type: "SAVE_START" });
      try {
        if (api.isLive()) {
          await api.saveCategory(payload);
          await loadCategories();
          dispatch({ type: "SAVE_LIVE_SUCCESS" });
        } else {
          dispatch({ type: "SAVE_DEMO_SUCCESS", payload });
        }
        onNotify?.(`类目「${payload.name}」已保存生效`, "success");
      } catch (cause) {
        dispatch({
          type: "SAVE_ERROR",
          error: cause instanceof Error ? cause.message : "类目保存失败",
        });
      } finally {
        savingRef.current = false;
      }
    },
    [
      loadCategories,
      onNotify,
      state.code,
      state.enabled,
      state.name,
      state.parentCode,
      state.scenes,
      state.sortOrder,
    ],
  );

  return {
    state,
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
