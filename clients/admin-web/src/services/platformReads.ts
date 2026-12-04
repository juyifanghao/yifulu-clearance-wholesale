import type {
  AfterSalesItem,
  CategoryOption,
  DashboardSummary,
  Merchant,
  Order,
  Product,
  Quote,
  SellerType,
  ShopInfo,
} from "../types";
import type {
  CommandResponsesCategory,
  CommandResponsesClearanceLot,
  CommandResponsesInventoryItem,
  CommandResponsesWholesaleOffer,
  EnrichedAFTER_SALESStaff,
  EnrichedLISTINGSStaff,
  EnrichedMERCHANTSStaff,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
} from "../generated/contracts";
import {
  type Page,
  type QueryOptions,
  liveMode,
  request,
} from "./apiCore";
import {
  buildMerchantNameMap,
  firstChar,
  mapAfterSales,
  mapMerchant,
  mapOrder,
  mapQuote,
  normalizeSellerType,
  text,
} from "./apiMappers";
import { mapProduct } from "./apiProductMapper";

interface PlatformReadSelf {
  query: <T = unknown>(
    view: string,
    scope?: "platform" | "merchant" | "supplier" | "buyer",
    merchantId?: string,
    state?: string,
    supplierId?: string,
    options?: QueryOptions,
  ) => Promise<Page<T>>;
  resource: <T = unknown>(kind: string, id: string) => Promise<T>;
  loadShop: (merchantId: string) => Promise<ShopInfo | null>;
  loadMerchantsPage: (
    scope?: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ) => Promise<Page<Merchant>>;
  loadProductsPage: (
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    canReadInventory?: boolean,
    options?: { cursor?: string },
  ) => Promise<Page<Product>>;
  loadOrdersPage: (
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    options?: { cursor?: string; state?: string },
  ) => Promise<Page<Order>>;
  loadQuotesPage: (
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ) => Promise<Page<Quote>>;
  loadAfterSalesPage: (
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ) => Promise<Page<AfterSalesItem>>;
}

export const platformReadMethods = {
  async loadDashboard(
    scope: "platform" | "merchant",
    merchantId?: string,
    window = "7d",
  ): Promise<DashboardSummary> {
    const params = new URLSearchParams({ scope, window });
    if (merchantId) params.set("merchantId", merchantId);
    return request<DashboardSummary>(`/api/dashboard?${params.toString()}`);
  },
  async loadShop(merchantId: string): Promise<ShopInfo | null> {
    return request<ShopInfo | null>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
    ).catch(() => null);
  },
  async loadCategories(scene?: string): Promise<CategoryOption[]> {
    const query = scene ? `?scene=${encodeURIComponent(scene)}` : "";
    return request<
      Array<CommandResponsesCategory & Pick<CategoryOption, "scenes">>
    >(`/api/categories${query}`);
  },
  async loadMerchantsPage(
    this: PlatformReadSelf,
    scope: "platform" | "merchant" = "platform",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<Merchant>> {
    const page = await this.query<EnrichedMERCHANTSStaff>(
      "merchants",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const items = page.items.map(mapMerchant);
    const needsFallbackShop =
      liveMode &&
      scope === "platform" &&
      page.items.some((raw) => !("_shopName" in raw) && !("_storefront" in raw));
    if (needsFallbackShop) {
      await Promise.all(
        items.map(async (m) => {
          if (m.status !== "ACTIVE") return;
          const shop = await this.loadShop(m.id);
          if (!shop) return;
          if (shop.shopName) {
            m.name = shop.shopName;
            m.logo = firstChar(shop.shopName);
          }
          if (shop.servicePhone) m.servicePhone = shop.servicePhone;
          const pts = (shop as ShopInfo & { pickupPoints?: unknown[] })
            .pickupPoints;
          if (Array.isArray(pts)) m.pickupPointCount = pts.length;
        }),
      );
    }
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadMerchants(
    this: PlatformReadSelf,
    scope: "platform" | "merchant" = "platform",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Merchant[]> {
    const page = await this.loadMerchantsPage(scope, merchantId, options);
    return page.items;
  },
  async loadProductsPage(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    canReadInventory = true,
    options?: { cursor?: string },
  ): Promise<Page<Product>> {
    const page = await this.query<EnrichedLISTINGSStaff>(
      "listings",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const names = new Map(merchants.map((m) => [m.id, m.name]));
    const activeFlags = new Map(
      merchants.map((m) => [m.id, m.status === "ACTIVE"]),
    );
    const sellerTypes = new Map<string, SellerType | undefined>(
      merchants.map((m) => [m.id, m.sellerType]),
    );
    const missingMerchantIds = Array.from(
      new Set(
        page.items
          .filter(
            (item) => !("_merchantName" in item) || !text(item._merchantName),
          )
          .map((item) => text(item.merchantId))
          .filter((id) => id && !names.has(id)),
      ),
    );
    if (liveMode && missingMerchantIds.length > 0) {
      await Promise.all(
        missingMerchantIds.map(async (id) => {
          const shop = await this.loadShop(id);
          if (shop) {
            if (shop.shopName) names.set(id, shop.shopName);
            activeFlags.set(id, true);
            if (shop.sellerType) {
              sellerTypes.set(id, normalizeSellerType(shop.sellerType));
            }
          }
        }),
      );
    }
    const mapped = await Promise.all(
      page.items.map(async (listing, index) => {
        const mId = text(listing.merchantId);
        if ("_detail" in listing) {
          const detail = listing._detail;
          if (!detail) return null;
          const inventory = canReadInventory ? listing._inventory : null;
          const stockRestricted =
            !canReadInventory || listing._inventory == null;
          const resolvedName =
            text(listing._merchantName).trim() ||
            names.get(mId) ||
            "入驻商家";
          const resolvedSellerType =
            normalizeSellerType(listing._sellerType) ?? sellerTypes.get(mId);
          const resolvedActive =
            typeof listing._merchantActive === "boolean"
              ? listing._merchantActive
              : (activeFlags.get(mId) ?? true);
          return mapProduct(
            listing,
            detail,
            inventory,
            resolvedName,
            index,
            resolvedSellerType,
            resolvedActive,
            stockRestricted,
          );
        }
        const kind = text(listing.scene) === "WHOLESALE" ? "offers" : "lots";
        const targetId = text(listing.targetId);
        const stockId = text(listing.stockId, targetId);
        const [detail, inventory] = await Promise.all([
          this.resource<
            CommandResponsesClearanceLot | CommandResponsesWholesaleOffer
          >(kind, targetId).catch(() => undefined),
          canReadInventory
            ? this.resource<CommandResponsesInventoryItem>(
                "inventory",
                stockId,
              ).catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
        if (!detail) return null;
        return mapProduct(
          listing,
          detail,
          inventory,
          names.get(mId) ?? "入驻商家",
          index,
          sellerTypes.get(mId),
          activeFlags.get(mId) ?? true,
          !canReadInventory || inventory == null,
        );
      }),
    );
    return {
      items: mapped.filter((item): item is Product => item !== null),
      nextCursor: page.nextCursor ?? null,
    };
  },
  async loadProducts(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    canReadInventory = true,
    options?: { cursor?: string },
  ): Promise<Product[]> {
    const page = await this.loadProductsPage(
      scope,
      merchantId,
      merchants,
      canReadInventory,
      options,
    );
    return page.items;
  },
  async loadOrdersPage(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    options?: { cursor?: string; state?: string },
  ): Promise<Page<Order>> {
    const page = await this.query<FinanceOrderResponseDTO>(
      "orders",
      scope,
      merchantId,
      options?.state,
      undefined,
      { cursor: options?.cursor },
    );
    const nameMap = new Map(merchants.map((m) => [m.id, m.name]));
    const missingIds = Array.from(
      new Set(
        page.items
          .map((row) => text(row.merchantId))
          .filter((id) => id && !nameMap.has(id)),
      ),
    );
    if (liveMode && missingIds.length > 0) {
      await Promise.all(
        missingIds.map(async (id) => {
          const shop = await this.loadShop(id);
          if (shop?.shopName) nameMap.set(id, shop.shopName);
        }),
      );
    }
    const items = page.items.map((row) => mapOrder(row, nameMap));
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadOrders(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    options?: { cursor?: string; state?: string },
  ): Promise<Order[]> {
    const page = await this.loadOrdersPage(scope, merchantId, merchants, options);
    return page.items;
  },
  async loadOrder(
    this: PlatformReadSelf,
    orderId: string,
    contextItems?: Array<Merchant | Product>,
  ): Promise<Order> {
    const raw = await this.resource<FinanceOrderResponseDTO>("orders", orderId);
    const nameMap = buildMerchantNameMap(contextItems);
    const mId = text(raw?.merchantId);
    if (liveMode && mId && !nameMap.has(mId)) {
      const shop = await this.loadShop(mId);
      if (shop?.shopName) nameMap.set(mId, shop.shopName);
    }
    return mapOrder(raw, nameMap);
  },
  async loadQuotesPage(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<Quote>> {
    const page = await this.query<EnrichedQUOTESStaff>(
      "quotes",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const items = await Promise.all(
      page.items.map(async (row) => {
        if ("_lot" in row || "_lotTitle" in row) {
          return mapQuote(row, row._lot);
        }
        const lot = await this.resource<CommandResponsesClearanceLot>(
          "lots",
          text(row.lotId),
        ).catch(() => undefined);
        return mapQuote(row, lot);
      }),
    );
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadQuotes(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Quote[]> {
    const page = await this.loadQuotesPage(scope, merchantId, options);
    return page.items;
  },
  async loadAfterSalesPage(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<AfterSalesItem>> {
    const page = await this.query<EnrichedAFTER_SALESStaff>(
      "aftersales",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const items = await Promise.all(
      page.items.map(async (row) => {
        if ("_order" in row) {
          return mapAfterSales(row, row._order);
        }
        const order = await this.resource<FinanceOrderResponseDTO>(
          "orders",
          text(row.orderId),
        ).catch(() => undefined);
        return mapAfterSales(row, order);
      }),
    );
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadAfterSales(
    this: PlatformReadSelf,
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<AfterSalesItem[]> {
    const page = await this.loadAfterSalesPage(scope, merchantId, options);
    return page.items;
  },
};
