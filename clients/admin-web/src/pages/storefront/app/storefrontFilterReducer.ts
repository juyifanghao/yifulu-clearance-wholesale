import type {
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "../storefrontTypes";
import { lowestUnitPriceCents, supportsPickup } from "../storefrontFormat";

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
  const q = filters.appliedKeyword.trim().toLowerCase();
  const filtered = allItems.filter((item) => {
    if (filters.scene !== "ALL" && item.scene !== filters.scene) return false;
    if (
      filters.selectedCategory !== "ALL" &&
      item.category !== filters.selectedCategory
    ) {
      return false;
    }
    if (
      filters.sellerFilter !== "ALL" &&
      item.sellerType !== filters.sellerFilter
    ) {
      return false;
    }
    if (filters.pickupOnly && !supportsPickup(item)) {
      return false;
    }
    if (q) {
      const hay =
        `${item.title} ${item.merchantName} ${item.description ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filters.sortBy === "PRICE_ASC") {
    return [...filtered].sort(
      (a, b) => lowestUnitPriceCents(a) - lowestUnitPriceCents(b),
    );
  }
  if (filters.sortBy === "PRICE_DESC") {
    return [...filtered].sort(
      (a, b) => lowestUnitPriceCents(b) - lowestUnitPriceCents(a),
    );
  }
  if (filters.sortBy === "MOQ_ASC") {
    return [...filtered].sort(
      (a, b) => (a.minOrderQty ?? 1) - (b.minOrderQty ?? 1),
    );
  }
  return filtered;
}
