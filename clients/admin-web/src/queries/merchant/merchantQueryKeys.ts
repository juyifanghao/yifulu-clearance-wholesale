import { merchantOpsQueryKeys } from "../merchantOpsQueries";
import { queryKeys } from "../queryKeys";

/* ==========================================================================
   Multi-Tenant Isolated Query Keys: ["merchant", userId, merchantId, resource, filters]
   ========================================================================== */

export const merchantQueryKeys = {
  all: () => queryKeys.merchant.all(),
  scope: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.scope(userId, merchantId),
  dashboardPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
  dashboard: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    windowValue: "7d" | "30d",
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "dashboard", {
      window: windowValue,
    }),
  ordersPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
  orders: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "orders"),
  quotesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "quotes"),
  quotes: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "quotes"),
  afterSalesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "afterSales"),
  afterSales: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "afterSales"),
  invoicesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "invoices"),
  invoices: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "invoices"),
  wholesaleCatalogPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "wholesaleCatalog"),
  wholesaleCatalog: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    canReadInventory = true,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "wholesaleCatalog", {
      canReadInventory,
    }),
  wholesaleDetailPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "wholesaleDetail"),
  wholesaleDetail: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    offerId: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "wholesaleDetail", {
      offerId,
    }),
  mixedPoliciesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "mixedPolicies"),
  mixedPolicies: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "mixedPolicies"),
  clearanceLotsPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "clearanceLots"),
  clearanceLots: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    canReadInventory = true,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "clearanceLots", {
      canReadInventory,
    }),
  clearanceDetailPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "clearanceDetail"),
  clearanceDetail: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    lotId: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "clearanceDetail", {
      lotId,
    }),
  inventoryPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "inventoryItem"),
  inventoryCatalogPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "inventory"),
  inventoryItem: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    stockId: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "inventoryItem", {
      stockId,
    }),
  storefrontPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "storefront"),
  storefront: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    merchantState?: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "storefront", {
      merchantState: merchantState ?? "ACTIVE",
    }),
  pickupPointsPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "pickupPoints"),
  pickupPoints: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "pickupPoints"),
  qualificationPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "qualification"),
  qualification: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "qualification"),
  suppliers: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "suppliers"),
  sceneCategories: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    scene: "WHOLESALE" | "CLEARANCE",
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "sceneCategories", {
      scene,
    }),
  allCategories: (userId?: string | null) =>
    queryKeys.merchant.resource(userId, "global", "allCategories"),
  ...merchantOpsQueryKeys,
} as const;
