import type {
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "../storefrontTypes";
import {
  filterCatalogItemsExcludingScene,
  sortCatalogItems,
} from "./storefrontCatalogRules";

export type StorefrontSellerFilter =
  | "ALL"
  | "SELF_OPERATED"
  | "FACTORY"
  | "MERCHANT";

export interface StorefrontFilterState {
  scene: StorefrontScene;
  keywordInput: string;
  appliedKeyword: string;
  selectedCategory: string;
  sellerFilter: StorefrontSellerFilter;
  pickupOnly: boolean;
  sortBy: StorefrontSort;
}

export const INITIAL_STOREFRONT_FILTER_STATE: StorefrontFilterState = {
  scene: "ALL",
  keywordInput: "",
  appliedKeyword: "",
  selectedCategory: "ALL",
  sellerFilter: "ALL",
  pickupOnly: false,
  sortBy: "RECOMMENDED",
};

export type StorefrontFilterAction =
  | { type: "SET_SCENE"; scene: StorefrontScene }
  | { type: "SET_KEYWORD_INPUT"; value: string }
  | { type: "APPLY_KEYWORD"; value: string }
  | { type: "SUBMIT_KEYWORD" }
  | { type: "SET_HOT_KEYWORD"; value: string }
  | { type: "CLEAR_KEYWORD" }
  | { type: "SET_CATEGORY"; category: string }
  | { type: "RESET_TO_CATEGORY"; category: string }
  | { type: "SET_SELLER_FILTER"; sellerFilter: StorefrontSellerFilter }
  | { type: "SET_PICKUP_ONLY"; pickupOnly: boolean }
  | { type: "SET_SORT"; sortBy: StorefrontSort }
  | { type: "RESET_ALL" };

export function storefrontFilterReducer(
  state: StorefrontFilterState,
  action: StorefrontFilterAction,
): StorefrontFilterState {
  switch (action.type) {
    case "SET_SCENE":
      return { ...state, scene: action.scene };
    case "SET_KEYWORD_INPUT":
      return {
        ...state,
        keywordInput: action.value,
        appliedKeyword: action.value === "" ? "" : state.appliedKeyword,
      };
    case "APPLY_KEYWORD":
      return { ...state, appliedKeyword: action.value };
    case "SUBMIT_KEYWORD":
      return { ...state, appliedKeyword: state.keywordInput.trim() };
    case "SET_HOT_KEYWORD":
      return {
        ...state,
        keywordInput: action.value,
        appliedKeyword: action.value.trim(),
      };
    case "CLEAR_KEYWORD":
      return { ...state, keywordInput: "", appliedKeyword: "" };
    case "SET_CATEGORY":
      return { ...state, selectedCategory: action.category };
    case "RESET_TO_CATEGORY":
      return {
        ...INITIAL_STOREFRONT_FILTER_STATE,
        selectedCategory: action.category || "ALL",
      };
    case "SET_SELLER_FILTER":
      return { ...state, sellerFilter: action.sellerFilter };
    case "SET_PICKUP_ONLY":
      return { ...state, pickupOnly: action.pickupOnly };
    case "SET_SORT":
      return { ...state, sortBy: action.sortBy };
    case "RESET_ALL":
      return INITIAL_STOREFRONT_FILTER_STATE;
  }
}

export function filterAndSortCatalogItems(
  allItems: CatalogItem[],
  filters: StorefrontFilterState,
): CatalogItem[] {
  const preScene = filterCatalogItemsExcludingScene(allItems, filters);
  const filtered =
    filters.scene === "ALL"
      ? preScene
      : preScene.filter((item) => item.scene === filters.scene);
  return sortCatalogItems(filtered, filters.sortBy);
}
