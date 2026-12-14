import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrderBucket,
  CatalogItem,
  StorefrontPageView,
} from "../storefrontTypes";
import {
  parseStorefrontHash,
  type ParsedStorefrontRoute,
} from "../storefrontRouting";

export interface StorefrontRouteState {
  pageView: StorefrontPageView;
  productReturnView: "market" | "shop" | "buyer-center";
  activeShopId: string;
  buyerTab: BuyerCenterTab;
  buyerOrderBucket: BuyerOrderBucket;
  buyerInquirySubTab: BuyerInquirySubTab;
  highlightOrderId: string;
  detailItem: CatalogItem | null;
  coldProductId: string;
  coldProductLoading: boolean;
  coldProductError: string;
  coldProductRetrySeq: number;
  detailInitialAction: "bid" | undefined;
}

export function createInitialStorefrontRouteState(): StorefrontRouteState {
  const raw = typeof window !== "undefined" ? window.location.hash : "#market";
  const bootRoute: ParsedStorefrontRoute = parseStorefrontHash(raw) ?? {
    view: "market",
  };
  return {
    pageView: bootRoute.view,
    productReturnView: "market",
    activeShopId: bootRoute.view === "shop" ? bootRoute.merchantId : "",
    buyerTab: bootRoute.view === "buyer-center" ? bootRoute.buyerTab : "orders",
    buyerOrderBucket: "ALL",
    buyerInquirySubTab: "quotes",
    highlightOrderId:
      bootRoute.view === "buyer-center"
        ? (bootRoute.highlightOrderId?.trim() ?? "")
        : "",
    detailItem: null,
    coldProductId: bootRoute.view === "product" ? bootRoute.listingId : "",
    coldProductLoading: bootRoute.view === "product",
    coldProductError: "",
    coldProductRetrySeq: 0,
    detailInitialAction: undefined,
  };
}

export type StorefrontRouteAction =
  | { type: "APPLY_PARSED_ROUTE"; parsed: ParsedStorefrontRoute }
  | { type: "NAVIGATE_MARKET" }
  | { type: "OPEN_SHOP"; merchantId: string }
  | {
      type: "OPEN_PRODUCT_DETAIL";
      item: CatalogItem;
      initialAction?: "bid";
    }
  | { type: "UPDATE_ACTIVE_LISTING"; item: CatalogItem }
  | { type: "SET_PAGE_VIEW"; pageView: StorefrontPageView }
  | {
      type: "OPEN_BUYER_CENTER";
      tab: BuyerCenterTab;
      orderBucket?: BuyerOrderBucket;
      inquirySub?: BuyerInquirySubTab;
    }
  | { type: "SET_BUYER_TAB"; tab: BuyerCenterTab }
  | { type: "VIEW_ORDER_IN_CENTER"; orderId: string }
  | { type: "COLD_PRODUCT_START" }
  | { type: "COLD_PRODUCT_LOADED"; item?: CatalogItem }
  | { type: "COLD_PRODUCT_ERROR"; error: string }
  | { type: "COLD_PRODUCT_RETRY" }
  | { type: "COLD_PRODUCT_FAILED" };

export function storefrontRouteReducer(
  state: StorefrontRouteState,
  action: StorefrontRouteAction,
): StorefrontRouteState {
  switch (action.type) {
    case "APPLY_PARSED_ROUTE": {
      const { parsed } = action;
      if (parsed.view === "market") {
        return {
          ...state,
          pageView: "market",
          activeShopId: "",
          highlightOrderId: "",
          coldProductId: "",
          coldProductLoading: false,
          coldProductError: "",
        };
      }
      if (parsed.view === "product") {
        return {
          ...state,
          pageView: "product",
          detailInitialAction: undefined,
          detailItem:
            state.detailItem && state.detailItem.id === parsed.listingId
              ? state.detailItem
              : null,
          coldProductId: parsed.listingId,
          coldProductError: "",
        };
      }
      if (parsed.view === "shop") {
        return {
          ...state,
          activeShopId: parsed.merchantId,
          highlightOrderId: "",
          pageView: "shop",
          coldProductId: "",
          coldProductLoading: false,
          coldProductError: "",
        };
      }
      const nextHighlightOrderId = parsed.highlightOrderId?.trim() ?? "";
      return {
        ...state,
        buyerTab: parsed.buyerTab,
        buyerOrderBucket: nextHighlightOrderId ? "ALL" : state.buyerOrderBucket,
        highlightOrderId: nextHighlightOrderId,
        pageView: "buyer-center",
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
      };
    }
    case "NAVIGATE_MARKET":
      return {
        ...state,
        pageView: "market",
        activeShopId: "",
        highlightOrderId: "",
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
      };
    case "OPEN_SHOP":
      return {
        ...state,
        activeShopId: action.merchantId,
        pageView: "shop",
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
      };
    case "OPEN_PRODUCT_DETAIL":
      return {
        ...state,
        productReturnView:
          state.pageView !== "product"
            ? state.pageView
            : state.productReturnView,
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
        detailItem: action.item,
        detailInitialAction: action.initialAction,
        pageView: "product",
      };
    case "UPDATE_ACTIVE_LISTING":
      return { ...state, detailItem: action.item };
    case "SET_PAGE_VIEW":
      return {
        ...state,
        pageView: action.pageView,
        coldProductId:
          action.pageView === "product" ? state.coldProductId : "",
        coldProductLoading:
          action.pageView === "product" ? state.coldProductLoading : false,
        coldProductError:
          action.pageView === "product" ? state.coldProductError : "",
      };
    case "OPEN_BUYER_CENTER":
      return {
        ...state,
        buyerTab: action.tab,
        buyerOrderBucket: action.orderBucket ?? state.buyerOrderBucket,
        buyerInquirySubTab: action.inquirySub ?? state.buyerInquirySubTab,
        highlightOrderId: "",
        pageView: "buyer-center",
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
      };
    case "SET_BUYER_TAB":
      return { ...state, buyerTab: action.tab, highlightOrderId: "" };
    case "VIEW_ORDER_IN_CENTER": {
      const cleanOrderId = action.orderId.trim();
      return {
        ...state,
        highlightOrderId: cleanOrderId,
        buyerTab: "orders",
        buyerOrderBucket: "ALL",
        pageView: "buyer-center",
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
      };
    }
    case "COLD_PRODUCT_START":
      return { ...state, coldProductLoading: true, coldProductError: "" };
    case "COLD_PRODUCT_LOADED":
      return {
        ...state,
        detailItem: action.item ?? state.detailItem,
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
      };
    case "COLD_PRODUCT_ERROR":
      return {
        ...state,
        coldProductLoading: false,
        coldProductError: action.error,
      };
    case "COLD_PRODUCT_RETRY":
      return {
        ...state,
        coldProductError: "",
        coldProductRetrySeq: state.coldProductRetrySeq + 1,
      };
    case "COLD_PRODUCT_FAILED":
      return {
        ...state,
        coldProductId: "",
        coldProductLoading: false,
        coldProductError: "",
        detailItem: null,
        pageView: "market",
      };
  }
}
