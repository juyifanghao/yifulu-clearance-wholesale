import type { CategoryOption, MarketScene } from "../../../types";
import type { CategoryPreset } from "../productHelpers";

/** 平台类目字典表单与列表完整状态 */
export interface CategoryDictionaryState {
  items: CategoryOption[];
  loading: boolean;
  code: string;
  name: string;
  parentCode: string;
  scenes: MarketScene[];
  sortOrder: string;
  enabled: boolean;
  saving: boolean;
  error: string;
}

export type CategoryDictionaryAction =
  | { type: "LOAD_START" }
  | { type: "LOAD_SUCCESS"; items: CategoryOption[] }
  | { type: "LOAD_ERROR"; error: string }
  | { type: "SET_CODE"; value: string }
  | { type: "SET_NAME"; value: string }
  | { type: "SET_PARENT_CODE"; value: string }
  | { type: "SET_SORT_ORDER"; value: string }
  | { type: "SET_ENABLED"; value: boolean }
  | { type: "TOGGLE_SCENE"; scene: MarketScene }
  | { type: "APPLY_PRESET"; preset: CategoryPreset }
  | { type: "SELECT_FOR_EDIT"; item: CategoryOption }
  | { type: "RESET_DRAFT" }
  | { type: "SET_ERROR"; error: string }
  | { type: "SAVE_START" }
  | { type: "SAVE_DEMO_SUCCESS"; payload: CategoryOption }
  | { type: "SAVE_LIVE_SUCCESS" }
  | { type: "SAVE_ERROR"; error: string };

/** Demo 模式下默认展示的内置演示类目 */
export const DEMO_INITIAL_CATEGORIES: readonly CategoryOption[] = Object.freeze(
  [
    {
      code: "GENERAL",
      name: "日用百货",
      parentCode: "",
      scenes: ["CLEARANCE", "WHOLESALE"] as MarketScene[],
      sortOrder: 10,
      enabled: true,
    },
    {
      code: "EQUIPMENT",
      name: "商用设备",
      parentCode: "",
      scenes: ["CLEARANCE"] as MarketScene[],
      sortOrder: 20,
      enabled: true,
    },
    {
      code: "PACKAGING",
      name: "包装耗材",
      parentCode: "",
      scenes: ["WHOLESALE"] as MarketScene[],
      sortOrder: 30,
      enabled: true,
    },
  ],
);

/** 创建演示类目的深拷贝列表，避免外部修改污染常量 */
export function cloneDemoInitialCategories(): CategoryOption[] {
  return DEMO_INITIAL_CATEGORIES.map((item) => ({
    ...item,
    scenes: [...(item.scenes ?? [])],
  }));
}

/** 创建类目字典弹窗初始状态 */
export function createInitialCategoryDictionaryState(): CategoryDictionaryState {
  return {
    items: [],
    loading: false,
    code: "",
    name: "",
    parentCode: "",
    scenes: ["CLEARANCE", "WHOLESALE"],
    sortOrder: "20",
    enabled: true,
    saving: false,
    error: "",
  };
}

/** 切换适用交易板块（存在则取消勾选，否则追加） */
export function toggleCategoryScene(
  scenes: readonly MarketScene[],
  scene: MarketScene,
): MarketScene[] {
  return scenes.includes(scene)
    ? scenes.filter((item) => item !== scene)
    : [...scenes, scene];
}

/** 判定类目表单是否存在未提交的脏草稿（用于弹窗防误关保护） */
export function isCategoryDictionaryDirty(
  state: Pick<CategoryDictionaryState, "code" | "name">,
): boolean {
  return Boolean(state.code.trim() || state.name.trim());
}

/** 筛选可选的上级顶级类目（排除自身编码与已有上级的子类目） */
export function selectRootCategories(
  items: readonly CategoryOption[],
  currentCode: string,
): CategoryOption[] {
  const normalizedCode = currentCode.trim().toUpperCase();
  return items.filter(
    (item) => !item.parentCode && item.code !== normalizedCode,
  );
}

/** Demo 模式下按编码覆盖或追加已保存的类目 */
export function upsertDemoCategory(
  items: readonly CategoryOption[],
  payload: CategoryOption,
): CategoryOption[] {
  return [...items.filter((item) => item.code !== payload.code), payload];
}

/** 类目字典表单状态机，收敛原有 10 个分散 useState */
export function categoryDictionaryReducer(
  state: CategoryDictionaryState,
  action: CategoryDictionaryAction,
): CategoryDictionaryState {
  switch (action.type) {
    case "LOAD_START":
      return { ...state, loading: true };
    case "LOAD_SUCCESS":
      return { ...state, items: action.items, loading: false };
    case "LOAD_ERROR":
      return { ...state, loading: false, error: action.error };
    case "SET_CODE":
      return { ...state, code: action.value };
    case "SET_NAME":
      return { ...state, name: action.value };
    case "SET_PARENT_CODE":
      return { ...state, parentCode: action.value };
    case "SET_SORT_ORDER":
      return { ...state, sortOrder: action.value };
    case "SET_ENABLED":
      return { ...state, enabled: action.value };
    case "TOGGLE_SCENE":
      return {
        ...state,
        scenes: toggleCategoryScene(state.scenes, action.scene),
      };
    case "APPLY_PRESET":
      return {
        ...state,
        error: "",
        code: action.preset.code,
        name: action.preset.name,
        parentCode: "",
        scenes: [...action.preset.scenes],
        sortOrder: String(action.preset.sortOrder),
        enabled: true,
      };
    case "SELECT_FOR_EDIT":
      return {
        ...state,
        error: "",
        code: action.item.code,
        name: action.item.name,
        parentCode: action.item.parentCode ?? "",
        scenes:
          action.item.scenes && action.item.scenes.length > 0
            ? [...action.item.scenes]
            : ["CLEARANCE", "WHOLESALE"],
        sortOrder: String(action.item.sortOrder ?? 10),
        enabled: action.item.enabled !== false,
      };
    case "RESET_DRAFT":
      return {
        ...state,
        code: "",
        name: "",
        parentCode: "",
        scenes: ["CLEARANCE", "WHOLESALE"],
        sortOrder: "20",
        enabled: true,
        error: "",
      };
    case "SET_ERROR":
      return { ...state, error: action.error };
    case "SAVE_START":
      return { ...state, saving: true, error: "" };
    case "SAVE_DEMO_SUCCESS":
      return {
        ...state,
        saving: false,
        items: upsertDemoCategory(state.items, action.payload),
        code: "",
        name: "",
        parentCode: "",
      };
    case "SAVE_LIVE_SUCCESS":
      return {
        ...state,
        saving: false,
        code: "",
        name: "",
        parentCode: "",
      };
    case "SAVE_ERROR":
      return { ...state, saving: false, error: action.error };
  }
}
